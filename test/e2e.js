'use strict';
// End-to-end test. Runs the real Cedar server (with real Chromium) and opens the real viewer
// (index.html, from file://) in a second, separate Chromium that plays the part of the Chromebook.
// Local fixture pages report what the remote page actually received back to this script.
//
//   node test/e2e.js            (needs Playwright's Chromium; see README "Development")
//   ONLY=typing node test/e2e.js
//
// Environment: CHROMIUM_PATH (server Chromium), CLIENT_CHROMIUM (viewer Chromium),
// BROWSER_PROXY (if this machine reaches the internet only through a proxy), REAL_SITES=0 to skip
// example.com / TikTok, AUDIO=off to skip sound.
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const { readPattern } = require('./decode.js');

const ROOT = path.join(__dirname, '..');
const VIEWER = 'file://' + path.join(ROOT, 'index.html');
const PASSWORD = 'e2e-pass-' + crypto.randomBytes(6).toString('hex');
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null;
const DOWNLOAD_BYTES = crypto.randomBytes(300000);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ─── results ───
const results = [];
function record(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (detail ? ' — ' + detail : ''));
}
async function step(name, fn) {
  if (ONLY && !ONLY.test(name)) return;
  console.log('▶ ' + name);
  try { await fn(); } catch (err) { record(name, false, 'error: ' + String(err && err.message || err).split('\n')[0]); }
}

// ─── fixture web server: "the internet" for the remote browser ───
const logs = [];
function startFixtures() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'POST' && url.pathname === '/log') {
      let body = '';
      req.on('data', d => { body += d; });
      req.on('end', () => { try { logs.push(JSON.parse(body)); } catch {} res.writeHead(204); res.end(); });
      return;
    }
    if (url.pathname === '/download.bin') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="cedar-test.bin"', 'Content-Length': DOWNLOAD_BYTES.length });
      return res.end(DOWNLOAD_BYTES);
    }
    if (url.pathname.startsWith('/fixtures/')) {
      const file = path.join(__dirname, 'fixtures', path.basename(url.pathname));
      if (fs.existsSync(file)) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(fs.readFileSync(file)); }
    }
    res.writeHead(404); res.end('not found');
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}
function waitLog(pred, since, timeout = 8000) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    (function poll() {
      for (let i = since; i < logs.length; i++) if (pred(logs[i])) return resolve(logs[i]);
      if (Date.now() - t0 > timeout) return reject(new Error('timed out waiting for the remote page'));
      setTimeout(poll, 40);
    })();
  });
}

// ─── a TCP relay between viewer and server, so the test can break the connection ───
function startRelay(targetPort) {
  const conns = new Set();
  const server = net.createServer(client => {
    const upstream = net.connect(targetPort, '127.0.0.1');
    const c = { client, upstream, frozen: false };
    conns.add(c);
    client.on('data', d => { if (!c.frozen) upstream.write(d); });
    upstream.on('data', d => { if (!c.frozen) client.write(d); });
    const end = () => { conns.delete(c); client.destroy(); upstream.destroy(); };
    for (const s of [client, upstream]) { s.on('close', end); s.on('error', end); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port,
    cut() { for (const c of conns) { c.client.destroy(); c.upstream.destroy(); } },
    freeze() { for (const c of conns) c.frozen = true; },            // a dead link that never says goodbye
    count() { return conns.size; },
    close() { server.close(); for (const c of conns) { c.client.destroy(); c.upstream.destroy(); } },
  })));
}
function freePort() {
  return new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
}
async function startCedar(env) {
  const port = await freePort();
  let child, dockerName = '';
  if (process.env.DOCKER_IMAGE) {
    // Run the real image the way Render does (PORT + BROWSER_PASSWORD), limited like a Render instance.
    dockerName = 'cedar-e2e-' + crypto.randomBytes(3).toString('hex');
    const vars = { PORT: String(port), BROWSER_PASSWORD: PASSWORD, ...env };
    delete vars.CHROMIUM_PATH;
    const args = ['run', '--rm', '--name', dockerName, '--network', 'host', '--cpus', process.env.DOCKER_CPUS || '1', '--memory', process.env.DOCKER_MEMORY || '2g'];
    for (const [k, v] of Object.entries(vars)) if (v !== undefined && v !== '') args.push('-e', k + '=' + v);
    args.push(process.env.DOCKER_IMAGE);
    child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  } else {
    child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      env: { ...process.env, PORT: String(port), BROWSER_PASSWORD: PASSWORD, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  }
  let output = '';
  const file = process.env.SERVER_LOG ? fs.createWriteStream(process.env.SERVER_LOG) : null;
  child.stdout.on('data', d => { output += d; if (file) file.write(d); if (output.length > 200000) output = output.slice(-100000); });
  child.stderr.on('data', d => { output += d; if (file) file.write(d); });
  const t0 = Date.now();
  for (;;) {
    if (/Chromium .* is ready|Chromium could not start/.test(output)) break;
    if (child.exitCode !== null) throw new Error('server exited: ' + output);
    if (Date.now() - t0 > 60000) throw new Error('server did not start: ' + output);
    await sleep(100);
  }
  const stop = () => new Promise(r => {
    child.once('exit', r);
    if (dockerName) spawn('docker', ['stop', '-t', '8', dockerName], { stdio: 'ignore' });
    else { child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 5000); }
  });
  return { port, child, dockerName, output: () => output, stop };
}
function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => { const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })); }).on('error', reject);
  });
}

// ─── viewer helpers ───
async function openViewer(browser, opts = {}) {
  const context = await browser.newContext({ viewport: opts.viewport || { width: 1366, height: 700 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('dialog', d => d.accept().catch(() => {}));
  await page.goto(opts.url || VIEWER);
  await page.evaluate('window.readPattern = ' + readPattern.toString());
  return page;
}
async function connectViewer(page, serverUrl, password = PASSWORD) {
  await page.evaluate(() => document.getElementById('connectStart').click());
  await page.fill('#serverUrl', serverUrl);
  await page.fill('#serverPassword', password);
  await page.click('#connectButton');
}
const cedar = page => page.evaluate(() => ({ connected: window.__cedar.connected, state: window.__cedar.state, frame: window.__cedar.frame, stats: { ...window.__cedar.stats } }));
async function waitFor(page, fn, arg, timeout = 15000) { return page.waitForFunction(fn, arg, { timeout, polling: 50 }); }
async function canvasPattern(page) { return page.evaluate(() => window.readPattern(document.getElementById('remote'))); }
async function toViewer(page, x, y) {
  return page.evaluate(([x, y]) => {
    const c = document.getElementById('remote'), r = c.getBoundingClientRect();
    return { x: r.left + (x + 0.5) * r.width / c.width, y: r.top + (y + 0.5) * r.height / c.height };
  }, [x, y]);
}
async function remoteClick(page, x, y, options) { const p = await toViewer(page, x, y); await page.mouse.click(p.x, p.y, options); }
async function navigateViewer(page, url) {
  await page.click('#address');
  await page.fill('#address', url);
  await page.press('#address', 'Enter');
}
async function waitAddress(page, part, timeout = 15000) {
  await waitFor(page, p => window.__cedar.state && (window.__cedar.state.address || '').includes(p), part, timeout);
}
async function waitCanvasN(page, n, timeout = 2500) {
  const t0 = Date.now();
  for (;;) {
    const r = await canvasPattern(page);
    if (r && r.n === n) return Date.now() - t0;
    if (Date.now() - t0 > timeout) return -1;
    await sleep(15);
  }
}

(async () => {
  const fixtures = await startFixtures();
  const FIX = 'http://127.0.0.1:' + fixtures.address().port;
  const env = {
    HOME_URL: FIX + '/fixtures/pattern.html', ALLOW_PRIVATE_NETWORK: '1', SESSION_GRACE_SEC: '120',
    CHROMIUM_PATH: process.env.CHROMIUM_PATH || '', BROWSER_PROXY: process.env.BROWSER_PROXY || '', AUDIO: process.env.AUDIO || 'auto',
  };
  const server = await startCedar(env);
  const relay = await startRelay(server.port);
  const SERVER = 'http://127.0.0.1:' + relay.port;
  const health = JSON.parse((await httpGet('http://127.0.0.1:' + server.port + '/health')).body);
  console.log('server health:', JSON.stringify(health));
  const browser = await chromium.launch({ executablePath: process.env.CLIENT_CHROMIUM || undefined });
  let viewer = await openViewer(browser);
  const perf = {};

  await step('connect and first picture', async () => {
    const t0 = Date.now();
    const mark = logs.length;
    await connectViewer(viewer, SERVER);
    await waitFor(viewer, () => window.__cedar.frame.shown);
    const firstFrameMs = Date.now() - t0;
    const info = await cedar(viewer);
    const screenSize = await viewer.evaluate(() => { const s = document.getElementById('screen'); return { w: s.clientWidth & ~1, h: s.clientHeight & ~1 }; });
    const report = await waitLog(l => l.type === 'pattern', mark, 10000);
    const header = await canvasPattern(viewer);
    perf.firstFrameMs = firstFrameMs;
    record('connect and first picture', info.connected && header !== null && report.w === screenSize.w && report.h === screenSize.h && info.frame.width === screenSize.w,
      `first picture after ${firstFrameMs} ms; remote viewport ${report.w}×${report.h}, viewer area ${screenSize.w}×${screenSize.h}`);
  });

  await step('final picture after a burst of changes (stale-frame bug)', async () => {
    await remoteClick(viewer, 600, 300);
    let ok = 0; const lat = [];
    for (let i = 0; i < 10; i++) {
      const mark = logs.length;
      await viewer.keyboard.press('b');
      const rep = await waitLog(l => l.type === 'pattern', mark, 5000);
      const ms = await waitCanvasN(viewer, rep.n, 3000);
      if (ms >= 0) { ok++; lat.push(ms); }
      await sleep(150 + Math.random() * 300);
    }
    lat.sort((a, b) => a - b);
    perf.burstLatencyMs = lat[lat.length >> 1];
    record('final picture after a burst of changes (stale-frame bug)', ok === 10, `${ok}/10 correct; median ${perf.burstLatencyMs} ms after the page finished changing`);
  });

  await step('single small change shows up', async () => {
    let ok = 0; const lat = [];
    for (let i = 0; i < 10; i++) {
      const mark = logs.length;
      await viewer.keyboard.press('n');
      const rep = await waitLog(l => l.type === 'pattern', mark, 5000);
      const ms = await waitCanvasN(viewer, rep.n, 3000);
      if (ms >= 0) { ok++; lat.push(ms); }
      await sleep(400);
    }
    lat.sort((a, b) => a - b);
    record('single small change shows up', ok === 10, `${ok}/10; median ${lat[lat.length >> 1]} ms`);
  });

  await step('animation frame rate', async () => {
    await viewer.keyboard.press('m');
    await sleep(1500);
    const s0 = await viewer.evaluate(() => ({ f: window.__cedar.stats.total }));
    const t0 = Date.now();
    const samples = [];
    for (let i = 0; i < 4; i++) { await sleep(1000); samples.push(await viewer.evaluate(() => window.__cedar.stats.fps)); }
    const bytes = (await viewer.evaluate(() => window.__cedar.stats.total)) - s0.f;
    const secs = (Date.now() - t0) / 1000;
    const mark = logs.length;
    await viewer.keyboard.press('s');
    const rep = await waitLog(l => l.type === 'pattern', mark, 5000);
    const settle = await waitCanvasN(viewer, rep.n, 3000);
    const fps = samples.slice(1).reduce((a, b) => a + b, 0) / (samples.length - 1);
    perf.animationFps = +fps.toFixed(1); perf.animationKBps = Math.round(bytes / secs / 1024);
    perf.stopLatencyMs = settle;
    record('animation frame rate', fps >= 8 && settle >= 0 && settle < 800, `${fps.toFixed(1)} fps while animating (cap 15), ${perf.animationKBps} KB/s; final picture correct ${settle >= 0 ? 'after ' + settle + ' ms' : 'NO'}`);
  });

  await step('animation stop latency (repeated)', async () => {
    const lat = [];
    for (let i = 0; i < 12; i++) {
      await viewer.keyboard.press('m');
      await sleep(700 + Math.random() * 1500);
      const mark = logs.length;
      const pressAt = Date.now();
      await viewer.keyboard.press('s');
      const rep = await waitLog(l => l.type === 'pattern', mark, 5000);
      lat.push(await waitCanvasN(viewer, rep.n, 4000));
      if (process.env.CEDAR_DEBUG) console.log(`    stop #${i} pressed at ${pressAt} (page reported at ${rep.t}), shown after ${lat[lat.length - 1]} ms`);
      await sleep(300 + Math.random() * 900);
    }
    const bad = lat.filter(x => x < 0 || x > 800).length;
    record('animation stop latency (repeated)', bad === 0, 'ms: ' + lat.join(', '));
  });

  await step('remote page environment', async () => {
    const mark = logs.length;
    await navigateViewer(viewer, FIX + '/fixtures/input.html');
    const loaded = await waitLog(l => l.type === 'loaded', mark, 15000);
    await waitAddress(viewer, 'input.html');
    const clientTz = await viewer.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    await waitFor(viewer, () => { const s = window.__cedar.state; const t = s && s.tabs.find(x => x.id === s.activeId); return t && t.title === 'Cedar input test'; }, null, 3000).catch(() => {});
    const info = await cedar(viewer);
    const title = info.state.tabs.find(t => t.id === info.state.activeId).title;
    record('remote page environment', !/Headless/i.test(loaded.ua) && loaded.webdriver === false && loaded.tz === clientTz && title === 'Cedar input test',
      `UA "${loaded.ua.replace(/^Mozilla\/5\.0 /, '').slice(0, 60)}…", webdriver=${loaded.webdriver}, timezone ${loaded.tz}, tab title "${title}"`);
  });

  await step('after the address bar, typing goes to the page', async () => {
    const focused = await viewer.evaluate(() => document.activeElement && document.activeElement.id);
    record('after the address bar, typing goes to the page', focused === 'kbd', `keyboard focus is on "${focused}"`);
  });

  await step('typing text', async () => {
    await remoteClick(viewer, 100, 36);
    await sleep(300);
    const mark = logs.length;
    const text = 'Hello, World! 123 #@ (ok)';
    await viewer.keyboard.type(text, { delay: 25 });
    const got = await waitLog(l => l.type === 'value' && l.id === 'a' && l.value === text, mark, 8000).catch(() => null);
    const last = logs.slice(mark).filter(l => l.type === 'value' && l.id === 'a').pop();
    const keys = logs.slice(mark).filter(l => l.type === 'keydown');
    const hasCodes = keys.some(k => k.key === 'H' && k.code === 'KeyH') && keys.some(k => k.code === 'Digit1');
    record('typing text', !!got && hasCodes, got ? `remote input received "${got.value}" with real key events (${keys.length} keydowns)` : `remote value was "${last && last.value}"`);
  });

  await step('keyboard shortcuts and editing keys', async () => {
    let mark = logs.length;
    await viewer.keyboard.press('Control+A');
    await viewer.keyboard.type('X');
    const a = await waitLog(l => l.type === 'value' && l.id === 'a' && l.value === 'X', mark, 5000).catch(() => null);
    mark = logs.length;
    await viewer.keyboard.type('abc');
    await viewer.keyboard.press('ArrowLeft'); await viewer.keyboard.press('ArrowLeft');
    await viewer.keyboard.type('Z');
    await viewer.keyboard.press('End'); await viewer.keyboard.press('Backspace');
    const b = await waitLog(l => l.type === 'value' && l.id === 'a' && l.value === 'XaZb', mark, 5000).catch(() => null);
    mark = logs.length;
    await viewer.keyboard.press('Enter');
    const c = await waitLog(l => l.type === 'enter', mark, 5000).catch(() => null);
    const ctrlSeen = logs.some(l => l.type === 'keydown' && l.key.toLowerCase() === 'a' && l.ctrl === true);
    record('keyboard shortcuts and editing keys', a && b && c && ctrlSeen, `Ctrl+A→type ${a ? 'ok' : 'FAILED'}, arrows/End/Backspace ${b ? 'ok' : 'FAILED'}, Enter ${c ? 'ok' : 'FAILED'}, page saw ctrlKey ${ctrlSeen}`);
  });

  await step('paste from the Chromebook clipboard (Ctrl+V)', async () => {
    const mark = logs.length;
    await viewer.keyboard.press('Control+A'); await viewer.keyboard.press('Backspace');
    await viewer.evaluate(() => navigator.clipboard.writeText('pasted ✓ text'));
    await viewer.keyboard.press('Control+V');
    const got = await waitLog(l => l.type === 'value' && l.id === 'a' && l.value === 'pasted ✓ text', mark, 5000).catch(() => null);
    record('paste from the Chromebook clipboard (Ctrl+V)', !!got, got ? 'remote input contains the pasted text' : 'not received');
  });

  await step('copy from the remote page (Ctrl+C)', async () => {
    await viewer.evaluate(() => navigator.clipboard.writeText('nothing yet'));
    const mark = logs.length;
    await viewer.keyboard.press('Control+A'); await viewer.keyboard.press('Backspace');
    await viewer.keyboard.type('copy me 42');
    await waitLog(l => l.type === 'value' && l.id === 'a' && l.value === 'copy me 42', mark, 5000);
    await viewer.keyboard.press('Control+A');
    await viewer.keyboard.press('Control+C');
    let text = '';
    for (let i = 0; i < 40 && text !== 'copy me 42'; i++) { await sleep(100); text = await viewer.evaluate(() => navigator.clipboard.readText()); }
    record('copy from the remote page (Ctrl+C)', text === 'copy me 42', `Chromebook clipboard now holds "${text}"`);
  });

  await step('textarea newlines and Tab focus', async () => {
    await remoteClick(viewer, 100, 90);
    await sleep(200);
    let mark = logs.length;
    await viewer.keyboard.type('line1'); await viewer.keyboard.press('Enter'); await viewer.keyboard.type('line2');
    const v = await waitLog(l => l.type === 'value' && l.id === 'b' && l.value === 'line1\nline2', mark, 5000).catch(() => null);
    await remoteClick(viewer, 100, 36);
    await sleep(200);
    mark = logs.length;
    await viewer.keyboard.press('Tab');
    await viewer.keyboard.type('q');
    const t = await waitLog(l => l.type === 'value' && l.id === 'b' && l.value.endsWith('q'), mark, 5000).catch(() => null);
    record('textarea newlines and Tab focus', v && t, `newline ${v ? 'ok' : 'FAILED'}, Tab moved focus ${t ? 'ok' : 'FAILED'}`);
  });

  await step('mouse: click, double-click, right-click', async () => {
    let mark = logs.length;
    await remoteClick(viewer, 80, 170);
    const c = await waitLog(l => l.type === 'click', mark, 5000).catch(() => null);
    await sleep(600);
    mark = logs.length;
    await remoteClick(viewer, 80, 170, { clickCount: 2 });
    const d = await waitLog(l => l.type === 'dblclick', mark, 5000).catch(() => null);
    await sleep(600);
    mark = logs.length;
    await remoteClick(viewer, 80, 170, { button: 'right' });
    const r = await waitLog(l => l.type === 'contextmenu', mark, 5000).catch(() => null);
    record('mouse: click, double-click, right-click', c && c.trusted && Math.abs(c.x - 80) <= 1 && Math.abs(c.y - 170) <= 1 && d && r && r.button === 2,
      `click at (${c && c.x},${c && c.y}) trusted=${c && c.trusted}; dblclick ${d ? 'ok' : 'FAILED'}; right-click ${r ? 'button ' + r.button : 'FAILED'}`);
  });

  await step('scrolling with the wheel / touchpad', async () => {
    let mark = logs.length;
    const p = await toViewer(viewer, 570, 120);
    await viewer.mouse.move(p.x, p.y);
    for (let i = 0; i < 6; i++) { await viewer.mouse.wheel(0, 60); await sleep(16); }
    const s = await waitLog(l => l.type === 'scroll' && l.top >= 300, mark, 5000).catch(() => null);
    mark = logs.length;
    const q = await toViewer(viewer, 900, 450);
    await viewer.mouse.move(q.x, q.y);
    await viewer.mouse.wheel(0, 400);
    const pg = await waitLog(l => l.type === 'pageScroll' && l.y >= 300, mark, 5000).catch(() => null);
    await viewer.mouse.wheel(0, -2000);
    await waitLog(l => l.type === 'pageScroll' && l.y === 0, logs.length - 1, 5000).catch(() => null);
    record('scrolling with the wheel / touchpad', s && pg, `inner box scrolled to ${s ? s.top : 'FAILED'}, page scrolled to ${pg ? pg.y : 'FAILED'}`);
  });

  await step('page dialogs (confirm / alert) without freezing input', async () => {
    let mark = logs.length;
    await remoteClick(viewer, 220, 170);
    await waitFor(viewer, () => document.getElementById('dialogModal').classList.contains('visible'), null, 5000);
    const message = await viewer.textContent('#dialogMessage');
    await viewer.click('#dialogOk');
    const yes = await waitLog(l => l.type === 'confirm', mark, 5000).catch(() => null);
    mark = logs.length;
    await remoteClick(viewer, 220, 170);
    await waitFor(viewer, () => document.getElementById('dialogModal').classList.contains('visible'), null, 5000);
    await viewer.click('#dialogCancel');
    const no = await waitLog(l => l.type === 'confirm', mark, 5000).catch(() => null);
    mark = logs.length;
    await remoteClick(viewer, 360, 170);
    await waitFor(viewer, () => document.getElementById('dialogModal').classList.contains('visible'), null, 5000);
    await sleep(500);
    await viewer.click('#dialogOk');
    const al = await waitLog(l => l.type === 'alertDone', mark, 5000).catch(() => null);
    mark = logs.length;
    await remoteClick(viewer, 80, 170);
    const after = await waitLog(l => l.type === 'click', mark, 5000).catch(() => null);
    record('page dialogs (confirm / alert) without freezing input', message.includes('Proceed') && yes && yes.result === true && no && no.result === false && al && after,
      `confirm OK→${yes && yes.result}, Cancel→${no && no.result}, alert answered ${al ? 'ok' : 'FAILED'}, clicks still work ${after ? 'yes' : 'NO'}`);
  });

  await step('file upload', async () => {
    const mark = logs.length;
    await remoteClick(viewer, 60, 300);
    await waitFor(viewer, () => document.getElementById('uploadModal').classList.contains('visible'), null, 6000);
    const [chooser] = await Promise.all([viewer.waitForEvent('filechooser'), viewer.click('#uploadChoose')]);
    const content = Buffer.concat([Buffer.from('CEDAR-UPLOAD-OK:'), crypto.randomBytes(700000)]);
    await chooser.setFiles({ name: 'photo test.jpg', mimeType: 'image/jpeg', buffer: content });
    const got = await waitLog(l => l.type === 'file', mark, 15000).catch(() => null);
    record('file upload', got && got.name === 'photo test.jpg' && got.size === content.length && got.head === 'CEDAR-UPLOAD-OK:',
      got ? `remote page received "${got.name}", ${got.size} bytes` : 'nothing received');
  });

  await step('file download', async () => {
    await remoteClick(viewer, 60, 340);
    await waitFor(viewer, () => document.querySelectorAll('#downloadLinks a').length > 0, null, 15000);
    const href = await viewer.getAttribute('#downloadLinks a', 'href');
    const res = await httpGet(href.replace('127.0.0.1:' + relay.port, '127.0.0.1:' + server.port));
    const again = await httpGet(href.replace('127.0.0.1:' + relay.port, '127.0.0.1:' + server.port));
    record('file download', res.status === 200 && Buffer.compare(res.body, DOWNLOAD_BYTES) === 0 && again.status === 404 && /cedar-test\.bin/.test(res.headers['content-disposition'] || ''),
      `HTTP ${res.status}, ${res.body.length} bytes, identical=${Buffer.compare(res.body, DOWNLOAD_BYTES) === 0}, single-use=${again.status === 404}`);
    await viewer.click('#hideDownloads');
  });

  await step('popup opens as a new tab, closing returns', async () => {
    const before = (await cedar(viewer)).state.tabs.length;
    await remoteClick(viewer, 50, 260);
    await waitFor(viewer, n => window.__cedar.state.tabs.length === n + 1 && (window.__cedar.state.address || '').includes('popup'), before, 10000);
    await waitFor(viewer, () => !!window.readPattern(document.getElementById('remote')), null, 5000);
    await viewer.click('.tab.active .tab-close');
    await waitFor(viewer, n => window.__cedar.state.tabs.length === n && (window.__cedar.state.address || '').includes('input.html'), before, 10000);
    record('popup opens as a new tab, closing returns', true, `tabs ${before}→${before + 1}→${before}; picture switched to the popup and back`);
  });

  await step('tabs: new, switch, close', async () => {
    await viewer.click('#newTabButton');
    await waitFor(viewer, () => window.__cedar.state.tabs.length === 2 && (window.__cedar.state.address || '').includes('pattern.html'), null, 10000);
    await waitFor(viewer, () => !!window.readPattern(document.getElementById('remote')), null, 5000);
    await viewer.click('.tab:not(.active)');
    await waitFor(viewer, () => (window.__cedar.state.address || '').includes('input.html'), null, 5000);
    await waitFor(viewer, () => !window.readPattern(document.getElementById('remote')), null, 5000);
    await viewer.click('.tab:not(.active) .tab-close');
    await waitFor(viewer, () => window.__cedar.state.tabs.length === 1, null, 5000);
    record('tabs: new, switch, close', true, 'new tab opened the home page; switching changed the picture; closing worked');
  });

  await step('back and forward', async () => {
    const mark = logs.length;
    await remoteClick(viewer, 40, 440);
    await waitAddress(viewer, 'linked');
    await waitLog(l => l.type === 'pattern', mark, 8000);
    const canBack = (await cedar(viewer)).state.canGoBack;
    await viewer.click('#backButton');
    await waitAddress(viewer, 'input.html');
    const canForward = (await cedar(viewer)).state.canGoForward;
    await viewer.click('#forwardButton');
    await waitAddress(viewer, 'linked');
    await viewer.keyboard.press('Alt+ArrowLeft');
    await waitAddress(viewer, 'input.html');
    record('back and forward', canBack && canForward, `canGoBack=${canBack}, canGoForward=${canForward}; buttons and Alt+← work`);
  });

  await step('resize follows the viewer window', async () => {
    const mark = logs.length;
    await viewer.setViewportSize({ width: 1100, height: 620 });
    const want = await viewer.evaluate(() => { const s = document.getElementById('screen'); return { w: s.clientWidth & ~1, h: s.clientHeight & ~1 }; });
    const got = await waitLog(l => l.type === 'resize' && l.w === want.w && l.h === want.h, mark, 6000).catch(() => null);
    await waitFor(viewer, w => window.__cedar.frame.width === w.w && window.__cedar.frame.height === w.h, want, 6000).catch(() => {});
    const frame = (await cedar(viewer)).frame;
    record('resize follows the viewer window', got && frame.width === want.w && frame.height === want.h, `remote page is now ${got ? got.w + '×' + got.h : '?'}; picture ${frame.width}×${frame.height}`);
    await viewer.setViewportSize({ width: 1366, height: 700 });
  });

  await step('reconnects and resumes after the connection is cut', async () => {
    const tabsBefore = (await cedar(viewer)).state.tabs.map(t => t.url).join('|');
    relay.cut();
    await waitFor(viewer, () => !window.__cedar.connected, null, 5000);
    const t0 = Date.now();
    await waitFor(viewer, () => window.__cedar.connected, null, 20000);
    const ms = Date.now() - t0;
    const state = (await cedar(viewer)).state;
    await waitFor(viewer, s => window.__cedar.state && window.__cedar.state.tabs.map(t => t.url).join('|') === s, tabsBefore, 5000);
    const mark = logs.length;
    await remoteClick(viewer, 80, 170);
    const click = await waitLog(l => l.type === 'click', mark, 5000).catch(() => null);
    record('reconnects and resumes after the connection is cut', !!click && !!state, `reconnected in ${ms} ms with the same tabs; click after reconnect ${click ? 'reached the page' : 'was LOST'}`);
  });

  await step('detects a silently dead connection', async () => {
    relay.freeze();
    const t0 = Date.now();
    await waitFor(viewer, () => !window.__cedar.connected, null, 25000);
    const detect = Date.now() - t0;
    await waitFor(viewer, () => window.__cedar.connected, null, 25000);
    const mark = logs.length;
    await remoteClick(viewer, 80, 170);
    const click = await waitLog(l => l.type === 'click', mark, 5000).catch(() => null);
    record('detects a silently dead connection', !!click, `noticed after ${(detect / 1000).toFixed(1)} s, reconnected after ${((Date.now() - t0) / 1000).toFixed(1)} s, same session`);
  });

  await step('reloading the viewer resumes without the password', async () => {
    await viewer.reload();
    await viewer.evaluate('window.readPattern = ' + readPattern.toString());
    await waitFor(viewer, () => window.__cedar.connected && window.__cedar.frame.shown, null, 15000);
    const st = (await cedar(viewer)).state;
    record('reloading the viewer resumes without the password', (st.address || '').includes('input.html'), `back on ${st.address}`);
  });

  await step('second window takes over, first can take back', async () => {
    const second = await openViewer(browser);
    await connectViewer(second, SERVER);
    await waitFor(second, () => window.__cedar.connected && window.__cedar.frame.shown, null, 15000);
    await waitFor(viewer, () => document.getElementById('overlay').classList.contains('visible'), null, 8000);
    const overlay = await viewer.textContent('#overlayTitle');
    const secondAddr = (await cedar(second)).state.address;
    await viewer.click('#overlayButton');
    await waitFor(viewer, () => window.__cedar.connected, null, 15000);
    await waitFor(second, () => document.getElementById('overlay').classList.contains('visible'), null, 8000);
    record('second window takes over, first can take back', secondAddr.includes('input.html') && /somewhere else/i.test(overlay), `second window saw the same tab (${secondAddr.replace(FIX, '')}); first showed "${overlay}" and took it back`);
    await second.context().close();
  });

  await step('remembered password fills in and connects automatically', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 700 } });
    const first = await ctx.newPage();
    await first.goto(VIEWER);
    await connectViewer(first, SERVER);                          // "Remember" is ticked by default
    await waitFor(first, () => window.__cedar.connected, null, 15000);
    const saved = await first.evaluate(() => !!localStorage.getItem('cedar_saved_password_v1'));
    await first.close();
    // A brand-new tab opening the file (no session storage): nothing is typed.
    const second = await ctx.newPage();
    await second.goto(VIEWER);
    await waitFor(second, () => window.__cedar.connected && window.__cedar.frame.shown, null, 15000);
    const fields = await second.evaluate(() => ({ url: document.getElementById('serverUrl').value, pw: document.getElementById('serverPassword').value.length > 0 }));
    // The password was changed on Render: the file asks again and forgets the old one.
    await second.evaluate(() => localStorage.setItem('cedar_saved_password_v1', 'an-old-password-123'));
    await second.close();
    const third = await ctx.newPage();
    await third.goto(VIEWER);
    await waitFor(third, () => /Wrong password/.test(document.getElementById('connectError').textContent), null, 10000);
    const forgotten = await third.evaluate(() => localStorage.getItem('cedar_saved_password_v1') === null);
    // Enter the right one again (also clears the server's wrong-password count), then "Forget".
    await third.fill('#serverPassword', PASSWORD);
    await third.click('#connectButton');
    await waitFor(third, () => window.__cedar.connected, null, 15000);
    const savedAgain = await third.evaluate(() => !!localStorage.getItem('cedar_saved_password_v1'));
    await third.click('#menuButton');
    await third.click('#forgetButton');
    const afterForget = await third.evaluate(() => localStorage.getItem('cedar_saved_password_v1'));
    record('remembered password fills in and connects automatically', saved && fields.url === SERVER && fields.pw && forgotten && savedAgain && afterForget === null,
      `saved after login ${saved}; new tab auto-filled (${fields.url === SERVER ? 'address' : 'NO address'}, ${fields.pw ? 'password' : 'NO password'}) and connected; wrong saved password forgotten ${forgotten}; Forget works ${afterForget === null}`);
    await ctx.close();
    // Those windows took the browser over from the main viewer: take it back.
    await waitFor(viewer, () => document.getElementById('overlay').classList.contains('visible'), null, 8000).catch(() => {});
    await viewer.click('#overlayButton').catch(() => {});
    await waitFor(viewer, () => window.__cedar.connected, null, 15000);
  });

  await step('wrong password and brute-force brake', async () => {
    const other = await openViewer(browser);
    await connectViewer(other, SERVER, 'definitely-wrong-password');
    await waitFor(other, () => /Wrong password/.test(document.getElementById('connectError').textContent), null, 8000);
    const msgs = [];
    for (let i = 0; i < 5; i++) {
      await other.fill('#serverPassword', 'wrong-again-' + i);
      await other.click('#connectButton');
      await other.waitForFunction(() => !document.getElementById('connectButton').disabled, null, { timeout: 8000 });
      msgs.push(await other.textContent('#connectError'));
    }
    const braked = msgs.some(m => /Too many wrong passwords/.test(m));
    const stillConnected = (await cedar(viewer)).connected;
    record('wrong password and brute-force brake', braked && stillConnected, `"${msgs[msgs.length - 1]}"; the real viewer stayed connected=${stillConnected}`);
    await other.context().close();
  });

  await step('sound reaches the viewer', async () => {
    const h = JSON.parse((await httpGet('http://127.0.0.1:' + server.port + '/health')).body);
    if (!/ready/.test(h.audio)) { record('sound reaches the viewer', false, 'server audio is ' + h.audio); return; }
    const can = await viewer.evaluate(() => typeof AudioDecoder === 'function');
    await viewer.click('#soundButton').catch(() => {});
    if (!(await viewer.evaluate(() => window.__cedar.audio.on))) await viewer.click('#soundButton');
    const before = await viewer.evaluate(() => window.__cedar.audio.played);
    const mark = logs.length;
    await remoteClick(viewer, 80, 390);
    await waitLog(l => l.type === 'audio', mark, 5000);
    await sleep(2500);
    const a = await viewer.evaluate(() => ({ played: window.__cedar.audio.played, state: window.__cedar.audio.ctx && window.__cedar.audio.ctx.state }));
    record('sound reaches the viewer', can && a.played - before > 50, `AudioDecoder=${can}, ${a.played - before} sound packets played in 2.5 s (≈125 expected), AudioContext ${a.state}`);
  });

  await step('old v2.1 viewer still works with the new server', async () => {
    const oldFile = process.env.OLD_VIEWER;
    if (!oldFile || !fs.existsSync(oldFile)) { record('old v2.1 viewer still works with the new server', true, 'skipped (set OLD_VIEWER)'); return; }
    const old = await openViewer(browser, { url: 'file://' + oldFile });
    await old.evaluate(() => document.getElementById('connectStart').click());
    await old.fill('#serverUrl', SERVER); await old.fill('#serverPassword', PASSWORD); await old.click('#connectButton');
    await old.waitForFunction(() => /frames/.test(document.getElementById('frameLabel').textContent), null, { timeout: 15000 });
    const mark = logs.length;
    const box = await old.evaluate(() => { const c = document.getElementById('remote'); const r = c.getBoundingClientRect(); return { x: r.left + 80 * r.width / c.width, y: r.top + 170 * r.height / c.height }; });
    await old.mouse.click(box.x, box.y);
    const click = await waitLog(l => l.type === 'click', mark, 6000).catch(() => null);
    record('old v2.1 viewer still works with the new server', !!click, 'pictures arrive and clicks reach the page');
    await old.context().close();
    await waitFor(viewer, () => document.getElementById('overlay').classList.contains('visible'), null, 8000).catch(() => {});
    await viewer.click('#overlayButton').catch(() => {});
    await waitFor(viewer, () => window.__cedar.connected, null, 15000);
  });

  if (process.env.REAL_SITES !== '0') {
    await step('real site: example.com', async () => {
      await navigateViewer(viewer, 'example.com');
      await waitFor(viewer, () => window.__cedar.state && window.__cedar.state.address === 'https://example.com/' && !window.__cedar.state.loading, null, 30000);
      await sleep(1500);
      const st = (await cedar(viewer)).state;
      await viewer.screenshot({ path: path.join(process.env.SHOTS || '/tmp', 'e2e-example.png') });
      record('real site: example.com', st.address === 'https://example.com/', `title "${st.tabs.find(t => t.id === st.activeId).title}"`);
    });
    await step('real site: TikTok', async () => {
      await navigateViewer(viewer, 'https://www.tiktok.com/');
      await waitFor(viewer, () => window.__cedar.state && /tiktok\.com/.test(window.__cedar.state.address), null, 30000);
      await sleep(9000);
      const samples = []; const b0 = await viewer.evaluate(() => window.__cedar.stats.total); const t0 = Date.now();
      for (let i = 0; i < 8; i++) { await sleep(1000); samples.push(await viewer.evaluate(() => window.__cedar.stats.fps)); }
      const kbps = ((await viewer.evaluate(() => window.__cedar.stats.total)) - b0) / ((Date.now() - t0) / 1000) / 1024;
      const st = (await cedar(viewer)).state;
      await viewer.screenshot({ path: path.join(process.env.SHOTS || '/tmp', 'e2e-tiktok.png') });
      const fps = samples.reduce((a, b) => a + b, 0) / samples.length;
      perf.tiktokFps = +fps.toFixed(1); perf.tiktokKBps = Math.round(kbps);
      if (server.dockerName) {
        const out = require('node:child_process').spawnSync('docker', ['stats', '--no-stream', '--format', '{{.CPUPerc}} {{.MemUsage}}', server.dockerName]).stdout.toString().trim();
        perf.tiktokContainer = out;
      }
      record('real site: TikTok', /tiktok\.com/.test(st.address) && fps > 3, `"${st.tabs.find(t => t.id === st.activeId).title}", ${fps.toFixed(1)} fps, ${Math.round(kbps)} KB/s while the feed plays`);
    });
  }

  await step('end session closes the remote browser', async () => {
    await viewer.click('#menuButton');
    await viewer.click('#endButton');
    await waitFor(viewer, () => !window.__cedar.connected && !window.__cedar.frame.shown, null, 10000);
    const h = JSON.parse((await httpGet('http://127.0.0.1:' + server.port + '/health')).body);
    record('end session closes the remote browser', h.sessions === 0, `server sessions now ${h.sessions}`);
  });

  const errors = viewer.errors.slice();
  record('viewer had no JavaScript errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  relay.close();
  await server.stop();
  fixtures.close();
  console.log('\nPerformance:', JSON.stringify(perf));
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length) { console.log('Failed: ' + failed.map(f => f.name).join('; ')); console.log('--- server output ---\n' + server.output().slice(-3000)); }
  process.exit(failed.length ? 1 : 0);
})().catch(err => { console.error('E2E harness error:', err); process.exit(2); });
