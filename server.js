'use strict';
// Cedar Remote Browser: an authenticated, private-use Chromium screenshot relay.
// No iframes, reverse HTML proxy, or browser extensions are used on the server.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { URL } = require('node:url');
const { WebSocketServer, WebSocket } = require('ws');
const { chromium } = require('playwright');

const PORT = Number(process.env.PORT || 10000);
const PASSWORD = process.env.BROWSER_PASSWORD || '';
const MAX_SESSIONS = Math.max(1, Math.min(3, Number(process.env.MAX_SESSIONS || 1)));
const FRAME_MS = Math.max(250, Number(process.env.FRAME_MS || 350));
const MAX_DOWNLOAD = 35 * 1024 * 1024;
const MAX_UPLOAD = 5 * 1024 * 1024;
const HOME = 'https://example.com/';
const INDEX_PATH = path.join(__dirname, 'index.html');

if (PASSWORD.length < 10) {
  console.error('Set BROWSER_PASSWORD to a private password at least 10 characters long.');
  process.exit(1);
}

const sessions = new Set();
const downloads = new Map();
let browser;
let startingBrowser;

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}
function fail(session, message) { send(session.ws, { type: 'error', message }); }
function safeCompare(a, b) {
  const aa = crypto.createHash('sha256').update(String(a)).digest();
  const bb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(aa, bb);
}
function blockedHost(host) {
  host = host.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host.endsWith('.internal') || host === 'metadata.google.internal') return true;
  const family = net.isIP(host);
  if (family === 4) {
    const p = host.split('.').map(Number);
    return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 ||
      (p[0] === 169 && p[1] === 254) || (p[0] === 192 && p[1] === 168) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
      (p[0] === 198 && (p[1] === 18 || p[1] === 19));
  }
  if (family === 6) {
    return host === '::1' || host === '::' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) ||
      host.startsWith('::ffff:127.') || host.startsWith('::ffff:10.');
  }
  return false;
}
function normalizeAddress(raw) {
  const value = String(raw || '').trim();
  if (!value || value.length > 2048) throw new Error('Enter an address or search terms.');
  let target;
  if (/^https?:\/\//i.test(value)) target = value;
  else if (/^[a-z][a-z0-9+.-]*:/i.test(value)) throw new Error('Only http:// and https:// addresses are supported.');
  else if (!/\s/.test(value) && (/^localhost/i.test(value) || value.includes('.'))) target = 'https://' + value;
  else target = 'https://www.google.com/search?q=' + encodeURIComponent(value);
  const url = new URL(target);
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || blockedHost(url.hostname)) {
    throw new Error('That address is not permitted.');
  }
  if (url.username || url.password) throw new Error('Credentials inside addresses are not supported.');
  return url.href;
}
async function getBrowser() {
  if (browser && browser.isConnected()) return browser;
  if (startingBrowser) return startingBrowser;
  startingBrowser = chromium.launch({
    headless: true,
    args: ['--disable-extensions', '--disable-dev-shm-usage', '--no-sandbox', '--disable-setuid-sandbox']
  }).then(instance => {
    browser = instance;
    instance.on('disconnected', () => {
      browser = undefined;
      for (const s of sessions) fail(s, 'Remote Chromium stopped. Reconnect to restart it.');
    });
    return instance;
  }).finally(() => { startingBrowser = undefined; });
  return startingBrowser;
}
function getActive(session) { return session.pages.get(session.activeId); }
function emitState(session) {
  if (session.closed) return;
  const tabs = Array.from(session.pages, ([id, page]) => ({
    id, title: (page.titleCache || page.url() || 'New tab').slice(0, 90),
    url: page.url() === 'about:blank' ? '' : page.url()
  }));
  const page = getActive(session);
  send(session.ws, { type: 'state', tabs, activeId: session.activeId,
    address: page && page.url() !== 'about:blank' ? page.url() : '',
    canGoBack: true, canGoForward: true,
    viewport: session.viewport });
}
async function refreshTitle(session, page) {
  if (page.isClosed()) return;
  try { page.titleCache = await page.title() || page.url(); } catch { /* navigation in progress */ }
  emitState(session);
}
function registerPage(session, page) {
  if (Array.from(session.pages.values()).includes(page)) return;
  const id = String(session.nextTabId++);
  session.pages.set(id, page);
  session.activeId = id;
  page.titleCache = 'Loading…';
  page.on('domcontentloaded', () => { void refreshTitle(session, page); });
  page.on('load', () => { void refreshTitle(session, page); });
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) {
      emitState(session);
      void refreshTitle(session, page);
    }
  });
  page.on('close', () => {
    session.pages.delete(id);
    if (session.activeId === id) session.activeId = session.pages.keys().next().value || null;
    emitState(session);
  });
  page.on('dialog', dialog => {
    const requestId = crypto.randomUUID();
    const timer = setTimeout(async () => {
      session.dialogs.delete(requestId);
      try { await dialog.dismiss(); } catch {}
    }, 25000);
    session.dialogs.set(requestId, { dialog, timer });
    send(session.ws, { type: 'dialog', id: requestId, kind: dialog.type(), message: dialog.message(), defaultValue: dialog.defaultValue() });
  });
  page.on('filechooser', chooser => {
    const requestId = crypto.randomUUID();
    session.uploads.set(requestId, chooser);
    send(session.ws, { type: 'upload', id: requestId });
  });
  page.on('download', download => { void handleDownload(session, download); });
  emitState(session);
}
async function createTab(session, address = HOME) {
  if (session.pages.size >= 8) throw new Error('Maximum 8 tabs per session.');
  const page = await session.context.newPage();
  registerPage(session, page); // also catches timing differences in context.on('page')
  emitState(session);
  try { await page.goto(normalizeAddress(address), { waitUntil: 'domcontentloaded', timeout: 30000 }); }
  catch (e) { fail(session, `Navigation problem: ${e.message.slice(0, 180)}`); }
  emitState(session);
}
async function handleDownload(session, download) {
  const token = crypto.randomBytes(28).toString('hex');
  const filename = (download.suggestedFilename() || 'download').replace(/[\\/\x00-\x1f]/g, '_').slice(0, 120);
  const target = path.join(os.tmpdir(), 'cedar-' + token);
  try {
    await download.saveAs(target);
    const stat = await fs.promises.stat(target);
    if (stat.size > MAX_DOWNLOAD) {
      await fs.promises.unlink(target).catch(() => {});
      throw new Error('Downloads are limited to 35 MB in this version.');
    }
    downloads.set(token, { filename, target, expires: Date.now() + 5 * 60000 });
    send(session.ws, { type: 'download', filename, href: '/download/' + token, size: stat.size });
  } catch (e) { fail(session, 'Download failed: ' + e.message); }
}
function getCoords(session, input) {
  const x = Math.max(0, Math.min(session.viewport.width - 1, Number(input.x) || 0));
  const y = Math.max(0, Math.min(session.viewport.height - 1, Number(input.y) || 0));
  return { x, y };
}
async function action(session, input) {
  if (!session.context || session.closed) return;
  const cmd = input.type;
  let page = getActive(session);
  try {
    if (cmd === 'newTab') return await createTab(session, input.url || HOME);
    if (cmd === 'switchTab') {
      if (session.pages.has(String(input.id))) session.activeId = String(input.id);
      return emitState(session);
    }
    if (cmd === 'closeTab') {
      const selected = session.pages.get(String(input.id)) || page;
      if (selected) await selected.close();
      if (!session.pages.size) await createTab(session, HOME);
      return emitState(session);
    }
    if (!page || page.isClosed()) return;
    if (cmd === 'navigate') {
      const url = normalizeAddress(input.url);
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    } else if (cmd === 'home') {
      await page.goto(HOME, { waitUntil: 'domcontentloaded', timeout: 30000 });
    } else if (cmd === 'back') {
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: 20000 });
    } else if (cmd === 'forward') {
      await page.goForward({ waitUntil: 'domcontentloaded', timeout: 20000 });
    } else if (cmd === 'reload') {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    } else if (cmd === 'click') {
      await page.mouse.click(getCoords(session, input).x, getCoords(session, input).y,
        { button: input.button === 'right' ? 'right' : 'left', clickCount: input.double ? 2 : 1 });
    } else if (cmd === 'pointer') {
      const { x, y } = getCoords(session, input);
      await page.mouse.move(x, y);
      if (input.phase === 'down') await page.mouse.down({ button: input.button === 'right' ? 'right' : 'left' });
      else if (input.phase === 'up') await page.mouse.up({ button: input.button === 'right' ? 'right' : 'left' });
    } else if (cmd === 'scroll') {
      await page.mouse.wheel(Math.max(-1200, Math.min(1200, Number(input.dx) || 0)),
        Math.max(-1200, Math.min(1200, Number(input.dy) || 0)));
    } else if (cmd === 'text') {
      if (typeof input.value === 'string' && input.value.length <= 2000) await page.keyboard.insertText(input.value);
    } else if (cmd === 'key') {
      const valid = /^[a-zA-Z0-9]$/.test(input.key) ||
        ['Enter','Backspace','Tab','Escape','Delete','Space','ArrowLeft','ArrowRight','ArrowUp','ArrowDown',
        'Home','End','PageUp','PageDown','F5','Shift','Control','Alt'].includes(input.key);
      if (valid) await page.keyboard.press(input.key);
    } else if (cmd === 'dialogReply') {
      const item = session.dialogs.get(String(input.id));
      if (item) {
        session.dialogs.delete(String(input.id)); clearTimeout(item.timer);
        if (input.accept) await item.dialog.accept(String(input.value || ''));
        else await item.dialog.dismiss();
      }
    } else if (cmd === 'fileReply') {
      const chooser = session.uploads.get(String(input.id));
      session.uploads.delete(String(input.id));
      if (chooser && typeof input.data === 'string') {
        const fileBuffer = Buffer.from(input.data, 'base64');
        if (fileBuffer.length > MAX_UPLOAD) throw new Error('Upload exceeds the 5 MB limit.');
        await chooser.setFiles({ name: String(input.name || 'upload.bin').replace(/[\\/]/g, '_').slice(0, 120),
          mimeType: String(input.mime || 'application/octet-stream'), buffer: fileBuffer });
      }
    } else if (cmd === 'resize') {
      const width = Math.max(900, Math.min(1600, Math.round(Number(input.width) || 1280)));
      const height = Math.max(500, Math.min(1000, Math.round(Number(input.height) || 720)));
      session.viewport = { width, height };
      for (const other of session.pages.values()) await other.setViewportSize(session.viewport);
    }
  } catch (e) { fail(session, String(e.message || e).slice(0, 280)); }
  emitState(session);
}
async function drawLoop(session) {
  if (session.closed || session.capturing || session.ws.readyState !== WebSocket.OPEN) return;
  const page = getActive(session);
  if (!page || page.isClosed() || session.ws.bufferedAmount > 1000000) return;
  const id = session.activeId;
  session.capturing = true;
  try {
    const jpg = await page.screenshot({ type: 'jpeg', quality: 52, timeout: 6500, animations: 'disabled' });
    if (!session.closed && session.activeId === id && session.ws.readyState === WebSocket.OPEN &&
        session.ws.bufferedAmount < 1000000) session.ws.send(jpg, { binary: true });
  } catch { /* page may be navigating, retry next frame */ }
  finally { session.capturing = false; }
}
async function startSession(ws) {
  if (sessions.size >= MAX_SESSIONS) {
    send(ws, { type: 'error', message: 'This browser is already in use. Try again after the other session disconnects.' });
    ws.close(4409, 'Too many sessions'); return;
  }
  const session = { ws, context: null, closed: false, pages: new Map(),
    activeId: null, nextTabId: 1, dialogs: new Map(), uploads: new Map(),
    viewport: { width: 1280, height: 720 }, capturing: false, queue: Promise.resolve(), timer: null };
  sessions.add(session);
  ws.session = session;
  try {
    const b = await getBrowser();
    if (session.closed) return;
    session.context = await b.newContext({ viewport: session.viewport, deviceScaleFactor: 1,
      acceptDownloads: true, permissions: [], serviceWorkers: 'allow' });
    session.context.on('page', page => registerPage(session, page));
    // This app intentionally does not load browser extensions.
    send(ws, { type: 'ready', message: 'Connected to remote Chromium' });
    await createTab(session, HOME);
    session.timer = setInterval(() => { void drawLoop(session); }, FRAME_MS);
  } catch (e) {
    fail(session, 'Remote Chromium failed to start: ' + (e.message || String(e)).slice(0, 200));
    ws.close(1011, 'Browser startup failed');
  }
}
async function endSession(session) {
  if (session.closed) return;
  session.closed = true;
  sessions.delete(session);
  if (session.timer) clearInterval(session.timer);
  for (const entry of session.dialogs.values()) {
    clearTimeout(entry.timer);
    await entry.dialog.dismiss().catch(() => {});
  }
  try { if (session.context) await session.context.close(); } catch {}
}
function serveDownload(req, res, token) {
  const data = downloads.get(token);
  if (!data || data.expires < Date.now()) { res.writeHead(404); res.end('Download expired or missing'); return; }
  downloads.delete(token);
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(data.filename)}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  const stream = fs.createReadStream(data.target);
  stream.on('error', () => res.destroy());
  stream.on('close', () => fs.promises.unlink(data.target).catch(() => {}));
  stream.pipe(res);
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, name: 'Cedar Remote Browser', sessions: sessions.size }));
  } else if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(INDEX_PATH).pipe(res);
  } else if (req.method === 'GET' && /^\/download\/[a-f0-9]{56}$/.test(url.pathname)) {
    serveDownload(req, res, url.pathname.slice('/download/'.length));
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
  }
});
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_UPLOAD * 2 });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://localhost').pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
wss.on('connection', ws => {
  let authenticated = false;
  const authTimer = setTimeout(() => { if (!authenticated) ws.close(4401, 'Authentication required'); }, 12000);
  ws.on('message', (buf, isBinary) => {
    if (isBinary) return;
    let msg;
    try { msg = JSON.parse(buf.toString()); } catch { return; }
    if (!authenticated) {
      if (msg.type !== 'auth' || !safeCompare(msg.password || '', PASSWORD)) {
        send(ws, { type: 'error', message: 'Incorrect browser password.' });
        ws.close(4401, 'Invalid password'); return;
      }
      authenticated = true;
      clearTimeout(authTimer);
      void startSession(ws);
      return;
    }
    if (!ws.session) return;
    const s = ws.session;
    s.queue = s.queue.then(() => action(s, msg)).catch(e => fail(s, e.message));
  });
  ws.on('close', () => { clearTimeout(authTimer); if (ws.session) void endSession(ws.session); });
  ws.on('error', () => {});
});
setInterval(() => {
  for (const [key, data] of downloads) {
    if (data.expires < Date.now()) {
      downloads.delete(key);
      fs.promises.unlink(data.target).catch(() => {});
    }
  }
  for (const ws of wss.clients) {
    if (ws.readyState === WebSocket.OPEN) ws.ping();
  }
}, 30000).unref();
server.listen(PORT, '0.0.0.0', () => {
  console.log('Cedar Remote Browser available on port ' + PORT);
  console.log('Password set; browsing session URLs are not printed to the server log.');
});
