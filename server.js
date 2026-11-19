'use strict';
// Cedar Remote Browser v2.2
// A private, password-protected remote browser: real Chromium runs on this server, its picture is
// streamed as JPEG frames over one WebSocket to a single HTML viewer that paints them on a <canvas>,
// and the viewer's mouse / keyboard / scroll / tab actions are sent back to Chromium.
// No iframes, no HTML proxying, no browser extensions.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const dns = require('node:dns');
const { spawn } = require('node:child_process');
const { URL } = require('node:url');

const VERSION = '2.2.0';
const DEBUG = process.env.CEDAR_DEBUG === '1';
function dbg(...args) { if (DEBUG) console.log('[' + Date.now() + '] ' + args.join(' ')); }
const PROTOCOL = 2;
const noop = () => {};

// ───────────────────────────── configuration ─────────────────────────────
function intEnv(name, def, min, max) {
  const raw = process.env[name];
  const n = raw === undefined || raw === '' ? def : Number(raw);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : def;
}
function boolEnv(name, def) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return def;
  return /^(1|true|yes|on)$/i.test(raw.trim());
}
const CONFIG = {
  port: intEnv('PORT', 10000, 1, 65535),
  password: process.env.BROWSER_PASSWORD || '',
  home: process.env.HOME_URL || 'https://www.tiktok.com/',
  maxSessions: intEnv('MAX_SESSIONS', 1, 1, 3),
  maxTabs: intEnv('MAX_TABS', 8, 1, 20),
  maxFps: intEnv('MAX_FPS', 15, 2, 30),
  quality: intEnv('JPEG_QUALITY', 55, 20, 90),            // while the picture is moving
  sharpQuality: intEnv('JPEG_SHARP_QUALITY', 88, 50, 100), // once the picture is still
  graceSec: intEnv('SESSION_GRACE_SEC', 600, 0, 86400),    // keep tabs/cookies this long after a disconnect
  idlePauseMin: intEnv('IDLE_PAUSE_MIN', 45, 0, 1440),     // pause the stream after this long without input (0 = never)
  maxUploadMb: intEnv('MAX_UPLOAD_MB', 100, 1, 1000),
  maxDownloadMb: intEnv('MAX_DOWNLOAD_MB', 200, 1, 2000),
  webgl: boolEnv('ENABLE_WEBGL', false),
  audio: !/^(0|false|no|off)$/i.test((process.env.AUDIO || 'auto').trim()),
  pauseBackgroundMedia: boolEnv('PAUSE_BACKGROUND_MEDIA', true),
  egressFilter: boolEnv('EGRESS_FILTER', true),
  allowPrivate: boolEnv('ALLOW_PRIVATE_NETWORK', false),   // only for local testing
  upstreamProxy: process.env.BROWSER_PROXY || '',
  chromiumPath: process.env.CHROMIUM_PATH || '',
  sandbox: boolEnv('CHROMIUM_SANDBOX', false),
};
const MAX_UPLOAD = CONFIG.maxUploadMb * 1024 * 1024;
const MAX_DOWNLOAD = CONFIG.maxDownloadMb * 1024 * 1024;
const LEGACY_UPLOAD = 5 * 1024 * 1024;          // inline uploads from a v2.1 viewer
const WS_MAX_PAYLOAD = 8 * 1024 * 1024;
const WS_BUFFER_LIMIT = 1024 * 1024;            // do not queue more than this on a slow connection
const MIN_VIEWPORT = { width: 320, height: 240 };
const MAX_VIEWPORT = { width: 1920, height: 1200 };
const INDEX_PATH = path.join(__dirname, 'index.html');
const VIDEO_TRAILER = Buffer.from([0xce, 0x01]);
const AUDIO_TRAILER = Buffer.from([0xce, 0x02]);
// Picture presets the viewer can pick. Measured on TikTok at 1366×560: balanced ≈ 300–450 KB/s,
// data saver ≈ 150–210 KB/s. Still pages cost almost nothing (a picture is only sent when it changes).
const QUALITY_PRESETS = {
  low: { quality: 40, sharp: 80, scale: 0.75, fps: Math.min(10, CONFIG.maxFps) },
  balanced: { quality: CONFIG.quality, sharp: CONFIG.sharpQuality, scale: 1, fps: CONFIG.maxFps },
  high: { quality: Math.max(CONFIG.quality, 72), sharp: Math.max(CONFIG.sharpQuality, 92), scale: 1, fps: CONFIG.maxFps },
};

// ───────────────────────────── address rules ─────────────────────────────
// Expand an IPv6 literal to eight 16-bit groups, or return null.
function expandV6(input) {
  let s = String(input).replace(/^\[|\]$/g, '');
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  if (!net.isIPv6(s)) return null;
  const tail = s.lastIndexOf(':');
  if (s.indexOf('.', tail) >= 0) {
    const v4 = s.slice(tail + 1).split('.').map(Number);
    s = s.slice(0, tail + 1) + ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = s.split('::');
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length > 1 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length > 1 ? new Array(Math.max(0, 8 - head.length - rest.length)).fill('0') : [];
  const groups = head.concat(fill, rest).map(g => parseInt(g, 16));
  return groups.length === 8 && groups.every(Number.isFinite) ? groups : null;
}
function isBlockedV4(a, b) {
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
}
// True for loopback, private, link-local, CGNAT, multicast and other non-public addresses.
function isBlockedIp(ip) {
  const s = String(ip).replace(/^\[|\]$/g, '');
  if (net.isIPv4(s)) { const p = s.split('.').map(Number); return isBlockedV4(p[0], p[1]); }
  const g = expandV6(s);
  if (!g) return true;                                                  // not an address at all
  if (g.slice(0, 7).every(x => x === 0)) return true;                   // :: and ::1
  if (g.slice(0, 5).every(x => x === 0) && (g[5] === 0xffff || g[5] === 0)) return isBlockedV4(g[6] >> 8, g[6] & 255); // v4-mapped / compatible
  if (g[0] === 0x64 && g[1] === 0xff9b) return isBlockedV4(g[6] >> 8, g[6] & 255);   // NAT64
  if ((g[0] & 0xfe00) === 0xfc00) return true;                          // unique local fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true;                          // link local fe80::/10
  if ((g[0] & 0xff00) === 0xff00) return true;                          // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;                  // documentation
  return false;
}
// Names that only make sense inside a private network.
function isLocalName(host) {
  const h = String(host).toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (net.isIP(h.replace(/^\[|\]$/g, ''))) return false;
  if (!h.includes('.')) return true;                                    // single-label: localhost, service names
  return /(^|\.)(localhost|local|internal|lan|home\.arpa|intranet|corp)$/.test(h);
}
function isBlockedHost(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (CONFIG.allowPrivate) return false;
  return net.isIP(h) ? isBlockedIp(h) : isLocalName(h);
}
// Turn what the user typed into the address bar into a URL (or a web search).
function normalizeAddress(raw) {
  const value = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!value || value.length > 4096) throw new Error('Enter an address or search terms.');
  let target;
  if (/^https?:\/\//i.test(value)) target = value;
  else if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value)) throw new Error('Only http:// and https:// addresses are supported.');
  else if (!/\s/.test(value) && (value.includes('.') || /^localhost(:\d+)?(\/|$)/i.test(value) || /^\[[0-9a-f:.]+\]/i.test(value))) {
    target = (/^(localhost|127\.|\[::1\])/i.test(value) ? 'http://' : 'https://') + value;
  } else target = 'https://www.google.com/search?q=' + encodeURIComponent(value);
  let url;
  try { url = new URL(target); } catch { throw new Error('That does not look like a valid address.'); }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw new Error('Only http:// and https:// addresses are supported.');
  if (url.username || url.password) throw new Error('Credentials inside addresses are not supported.');
  if (isBlockedHost(url.hostname)) throw new Error('That address is not permitted (private or local network).');
  return url.href;
}

// ───────────────────────────── outbound filter ─────────────────────────────
// Chromium sends every request through this tiny local proxy. It resolves the host name itself,
// refuses loopback / private / link-local destinations, and connects to the address it checked,
// so a web page cannot use the remote browser to reach things inside the server's own network
// (including through DNS rebinding).
function parseUpstream(value) {
  if (!value) return null;
  const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'http://' + value);
  if (u.protocol !== 'http:') throw new Error('BROWSER_PROXY must be an http:// proxy address.');
  return {
    host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port || 80),
    auth: u.username ? 'Basic ' + Buffer.from(decodeURIComponent(u.username) + ':' + decodeURIComponent(u.password)).toString('base64') : '',
  };
}
function createEgressProxy(options = {}) {
  const allowPrivate = !!options.allowPrivate;
  const upstream = options.upstream || null;
  const lookup = options.lookup || ((host) => dns.promises.lookup(host, { all: true, verbatim: true }));
  const stats = { allowed: 0, blocked: 0 };

  // Decide how to reach a host: { ips: [...] } to connect directly, or { upstream: true }.
  async function route(hostname) {
    const host = String(hostname).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    const deny = () => { stats.blocked++; const e = new Error('blocked'); e.blocked = true; return e; };
    if (!host || host.length > 253) throw deny();
    if (net.isIP(host)) {
      if (isBlockedIp(host)) { if (!allowPrivate) throw deny(); return { ips: [host] }; }
      return upstream ? { upstream: true } : { ips: [host] };
    }
    if (isLocalName(host)) {
      if (!allowPrivate) throw deny();
      return { ips: (await lookup(host)).map(a => a.address) };
    }
    if (upstream) return { upstream: true };              // the upstream proxy resolves the name
    const found = await lookup(host);
    const usable = found.filter(a => allowPrivate || !isBlockedIp(a.address));
    if (!usable.length) throw found.length ? deny() : new Error('not found');
    usable.sort((a, b) => (a.family === 4 ? 0 : 1) - (b.family === 4 ? 0 : 1));
    return { ips: usable.map(a => a.address) };
  }
  function dial(ips, port) {
    return new Promise((resolve, reject) => {
      let i = 0;
      const next = (lastError) => {
        if (i >= ips.length || i >= 4) return reject(lastError || new Error('unreachable'));
        const socket = net.connect({ host: ips[i++], port });
        socket.setTimeout(15000, () => socket.destroy(new Error('timeout')));
        socket.once('connect', () => { socket.setTimeout(0); socket.removeAllListeners('error'); resolve(socket); });
        socket.once('error', err => { socket.destroy(); next(err); });
      };
      next();
    });
  }
  function dialThroughUpstream(host, port) {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: upstream.host, port: upstream.port });
      let head = Buffer.alloc(0);
      const fail = err => { socket.destroy(); reject(err); };
      socket.setTimeout(20000, () => fail(new Error('timeout')));
      socket.once('error', fail);
      socket.once('connect', () => {
        const target = (host.includes(':') ? '[' + host + ']' : host) + ':' + port;
        socket.write('CONNECT ' + target + ' HTTP/1.1\r\nHost: ' + target + '\r\n' +
          (upstream.auth ? 'Proxy-Authorization: ' + upstream.auth + '\r\n' : '') + '\r\n');
      });
      const onData = chunk => {
        head = Buffer.concat([head, chunk]);
        const end = head.indexOf('\r\n\r\n');
        if (end < 0) { if (head.length > 16384) fail(new Error('bad upstream reply')); return; }
        socket.removeListener('data', onData);
        const status = Number((/^HTTP\/1\.[01] (\d{3})/.exec(head.toString('latin1', 0, 32)) || [])[1]);
        if (status !== 200) return fail(new Error('upstream refused (' + (status || '?') + ')'));
        socket.setTimeout(0); socket.removeListener('error', fail);
        const rest = head.subarray(end + 4);
        if (rest.length) socket.unshift(rest);
        resolve(socket);
      };
      socket.on('data', onData);
    });
  }
  function splitHostPort(value) {
    const m = /^\[([^\]]+)\]:(\d+)$/.exec(value) || /^([^:]+):(\d+)$/.exec(value);
    if (!m) return null;
    const port = Number(m[2]);
    return port >= 1 && port <= 65535 ? { host: m[1], port } : null;
  }

  const server = http.createServer(async (req, res) => {
    // Plain http:// requests arrive in absolute form.
    let url;
    try { url = new URL(req.url); } catch { res.writeHead(400); return res.end(); }
    if (url.protocol !== 'http:') { res.writeHead(400); return res.end(); }
    const headers = { ...req.headers };
    for (const h of ['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive', 'te', 'trailer', 'upgrade']) delete headers[h];
    try {
      const how = await route(url.hostname);
      const opts = how.upstream
        ? { host: upstream.host, port: upstream.port, method: req.method, path: url.href, headers: { ...headers, ...(upstream.auth ? { 'proxy-authorization': upstream.auth } : {}) } }
        : { host: how.ips[0], port: Number(url.port || 80), method: req.method, path: url.pathname + url.search, headers };
      stats.allowed++;
      const out = http.request({ ...opts, setHost: false, agent: false });
      out.setTimeout(60000, () => out.destroy(new Error('timeout')));
      out.on('response', reply => {
        const replyHeaders = { ...reply.headers };
        delete replyHeaders['proxy-connection']; delete replyHeaders['keep-alive'];
        res.writeHead(reply.statusCode || 502, replyHeaders);
        reply.pipe(res);
        reply.on('error', () => res.destroy());
      });
      out.on('error', () => { if (!res.headersSent) { res.writeHead(502); res.end(); } else res.destroy(); });
      req.on('error', () => out.destroy());
      res.on('close', () => out.destroy());
      req.pipe(out);
    } catch (err) {
      res.writeHead(err && err.blocked ? 403 : 502, { 'Content-Type': 'text/plain' });
      res.end(err && err.blocked ? 'Cedar: this address is on a private network and is blocked.' : 'Cedar: could not reach that site.');
    }
  });
  server.on('connect', async (req, client, head) => {
    client.on('error', noop);
    const target = splitHostPort(req.url || '');
    const reply = (code, text) => { try { client.end('HTTP/1.1 ' + code + ' ' + text + '\r\nConnection: close\r\n\r\n'); } catch {} };
    if (!target) return reply(400, 'Bad Request');
    try {
      const how = await route(target.host);
      const remote = how.upstream ? await dialThroughUpstream(target.host, target.port) : await dial(how.ips, target.port);
      if (client.destroyed) return remote.destroy();
      stats.allowed++;
      remote.on('error', () => client.destroy());
      client.on('error', () => remote.destroy());
      remote.on('close', () => client.destroy());
      client.on('close', () => remote.destroy());
      remote.setNoDelay(true); client.setNoDelay(true);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) remote.write(head);
      remote.pipe(client); client.pipe(remote);
    } catch (err) {
      reply(err && err.blocked ? 403 : 502, err && err.blocked ? 'Forbidden' : 'Bad Gateway');
    }
  });
  server.on('clientError', (err, socket) => { try { socket.destroy(); } catch {} });
  return {
    server, stats, route,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    }),
    close: () => new Promise(resolve => server.close(() => resolve())),
  };
}

// ───────────────────────────── audio ─────────────────────────────
// Splits an Ogg stream (as produced by ffmpeg) into its packets.
class OggPacketReader {
  constructor(onPacket) { this.buf = Buffer.alloc(0); this.parts = []; this.onPacket = onPacket; }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      if (this.buf.length < 27) return;
      if (this.buf.readUInt32BE(0) !== 0x4f676753) {                 // "OggS"
        const at = this.buf.indexOf('OggS', 1, 'latin1');
        this.parts = [];
        if (at < 0) { this.buf = this.buf.subarray(Math.max(0, this.buf.length - 3)); return; }
        this.buf = this.buf.subarray(at);
        continue;
      }
      const segments = this.buf[26];
      if (this.buf.length < 27 + segments) return;
      let body = 0;
      for (let i = 0; i < segments; i++) body += this.buf[27 + i];
      if (this.buf.length < 27 + segments + body) return;
      let offset = 27 + segments;
      for (let i = 0; i < segments; i++) {
        const len = this.buf[27 + i];
        this.parts.push(this.buf.subarray(offset, offset + len));
        offset += len;
        if (len < 255) {
          const packet = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
          this.parts = [];
          this.onPacket(packet);
        }
      }
      this.buf = this.buf.subarray(offset);
    }
  }
}
let audioStarted = Promise.resolve();
const audio = {
  state: CONFIG.audio ? 'starting' : 'off', detail: '', dir: '', socket: '', pulse: null, encoder: null,
  listeners: new Set(), restarts: 0, env: {}, stopTimer: null,
};
function waitForFile(file, ms) {
  return new Promise(resolve => {
    const until = Date.now() + ms;
    (function poll() {
      if (fs.existsSync(file)) return resolve(true);
      if (Date.now() > until) return resolve(false);
      setTimeout(poll, 100);
    })();
  });
}
// Start a private PulseAudio server with one "null" output. Chromium plays into it; parec records it.
async function startAudio() {
  if (!CONFIG.audio) return;
  try {
    audio.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cedar-audio-'));
    audio.socket = path.join(audio.dir, 'native');
    audio.env = { HOME: audio.dir, XDG_RUNTIME_DIR: audio.dir, XDG_CONFIG_HOME: path.join(audio.dir, 'config'), PULSE_SERVER: 'unix:' + audio.socket };
    const child = spawn('pulseaudio', ['-n', '--daemonize=no', '--use-pid-file=no', '--exit-idle-time=-1', '--disallow-exit=1',
      '--log-target=stderr', '--log-level=error',
      '-L', 'module-native-protocol-unix socket=' + audio.socket + ' auth-anonymous=1',
      '-L', 'module-null-sink sink_name=cedar rate=48000 channels=2 format=s16le sink_properties=device.description=Cedar',
      '-L', 'module-always-sink'],
    { env: { ...process.env, ...audio.env }, stdio: ['ignore', 'ignore', 'pipe'] });
    audio.pulse = child;
    let stderr = '';
    child.stderr.on('data', d => { if (stderr.length < 2000) stderr += d; });
    const gone = new Promise(resolve => {
      child.once('error', err => resolve(err.code === 'ENOENT' ? 'pulseaudio is not installed' : String(err.message)));
      child.once('exit', code => resolve('pulseaudio exited (' + code + ') ' + stderr.trim().split('\n').pop()));
    });
    const result = await Promise.race([waitForFile(audio.socket, 8000), gone]);
    if (result !== true) throw new Error(result === false ? 'pulseaudio did not start in time' : result);
    child.removeAllListeners('exit');
    child.once('exit', () => { audio.state = 'off'; audio.detail = 'pulseaudio stopped'; audio.pulse = null; stopEncoder(); for (const s of audio.listeners) send(s.ws, { type: 'audio', available: false }); });
    // Make sure the recorder and the encoder exist before promising audio to viewers.
    const exists = (cmd, args) => new Promise(resolve => { const p = spawn(cmd, args, { stdio: 'ignore' }); p.once('error', () => resolve(false)); p.once('exit', code => resolve(code === 0)); });
    if (!(await exists('ffmpeg', ['-hide_banner', '-version']))) throw new Error('ffmpeg is not installed');
    if (!(await exists('parec', ['--version']))) throw new Error('parec (pulseaudio-utils) is not installed');
    audio.state = 'ready';
    console.log('Audio: ready (PulseAudio + ffmpeg/Opus).');
  } catch (err) {
    audio.state = 'off'; audio.detail = String(err.message || err);
    if (audio.pulse) { try { audio.pulse.kill('SIGKILL'); } catch {} audio.pulse = null; }
    console.log('Audio: disabled — ' + audio.detail + '. Video still works.');
  }
}
// parec records the PulseAudio output and ffmpeg turns it into Opus packets. (ffmpeg's own PulseAudio
// input was measured to start ~2 s late and drop that audio; parec starts sooner and loses nothing.)
function startEncoder() {
  clearTimeout(audio.stopTimer); audio.stopTimer = null;
  if (audio.encoder || audio.state !== 'ready' || !audio.listeners.size) return;
  const env = { ...process.env, ...audio.env };
  const recorder = spawn('parec', ['-d', 'cedar.monitor', '--format=s16le', '--rate=48000', '--channels=2', '--latency-msec=20'], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  const encoder = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin',
    '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0',
    '-c:a', 'libopus', '-b:a', '64k', '-vbr', 'on', '-frame_duration', '20', '-application', 'audio',
    '-f', 'ogg', '-page_duration', '20000', '-flush_packets', '1', 'pipe:1'],
  { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const pipeline = { recorder, encoder, stopped: false };
  audio.encoder = pipeline;
  recorder.stdout.pipe(encoder.stdin);
  encoder.stdin.on('error', noop);
  const startedAt = Date.now();
  const reader = new OggPacketReader(packet => {
    if (packet.length >= 8) { const tag = packet.toString('latin1', 0, 8); if (tag === 'OpusHead' || tag === 'OpusTags') return; }
    if (!packet.length) return;
    const message = Buffer.concat([packet, AUDIO_TRAILER]);
    for (const s of audio.listeners) {
      const ws = s.ws;
      if (ws && ws.readyState === 1 && ws.bufferedAmount < 262144) ws.send(message, { binary: true });
    }
  });
  encoder.stdout.on('data', chunk => reader.push(chunk));
  let stderr = '';
  encoder.stderr.on('data', d => { if (stderr.length < 1000) stderr += d; });
  const ended = () => {
    if (pipeline.stopped) return;
    pipeline.stopped = true;
    for (const p of [recorder, encoder]) { try { p.kill('SIGKILL'); } catch {} }
    if (audio.encoder !== pipeline) return;
    audio.encoder = null;
    if (!audio.listeners.size || audio.state !== 'ready') return;
    if (Date.now() - startedAt > 60000) audio.restarts = 0;
    if (++audio.restarts > 5) { audio.state = 'off'; audio.detail = 'audio encoder keeps stopping: ' + stderr.trim().split('\n').pop(); console.log('Audio: disabled — ' + audio.detail); return; }
    setTimeout(startEncoder, 1000);
  };
  for (const p of [recorder, encoder]) { p.once('error', ended); p.once('exit', ended); }
}
function stopEncoder() {
  clearTimeout(audio.stopTimer); audio.stopTimer = null;
  const pipeline = audio.encoder;
  audio.encoder = null;
  if (pipeline) { pipeline.stopped = true; for (const p of [pipeline.recorder, pipeline.encoder]) { try { p.kill('SIGKILL'); } catch {} } }
}
function setAudio(session, on) {
  const want = !!on && audio.state === 'ready' && !!session.ws && session.protocol >= 2;
  if (want) { audio.listeners.add(session); startEncoder(); }
  else {
    audio.listeners.delete(session);
    // Keep recording for a minute so muting/unmuting or a quick reconnect has sound at once.
    if (!audio.listeners.size && audio.encoder && !audio.stopTimer) audio.stopTimer = setTimeout(stopEncoder, 60000);
  }
  session.audioOn = want;
}

// ───────────────────────────── browser ─────────────────────────────
const sessions = new Map();          // token → session
const downloads = new Map();         // token → { filename, target, expires }
let playwright;
let browser;
let startingBrowser;
let browserError = '';
let userAgent = '';
let egress = null;
let shuttingDown = false;

async function getBrowser() {
  if (browser && browser.isConnected()) return browser;
  if (startingBrowser) return startingBrowser;
  startingBrowser = (async () => {
    await audioStarted;
    if (!playwright) playwright = require('playwright');
    const upstream = parseUpstream(CONFIG.upstreamProxy);
    let proxy;
    if (CONFIG.egressFilter) {
      if (!egress) { egress = createEgressProxy({ allowPrivate: CONFIG.allowPrivate, upstream }); egress.port = await egress.listen(); }
      proxy = { server: 'http://127.0.0.1:' + egress.port };
    } else if (CONFIG.upstreamProxy) {
      const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(CONFIG.upstreamProxy) ? CONFIG.upstreamProxy : 'http://' + CONFIG.upstreamProxy);
      proxy = { server: u.protocol + '//' + u.host, username: decodeURIComponent(u.username) || undefined, password: decodeURIComponent(u.password) || undefined };
    }
    const args = [
      '--disable-dev-shm-usage',                 // containers have a tiny /dev/shm
      '--disable-extensions',
      '--disable-smooth-scrolling',              // a scroll is one frame instead of a 60 fps animation
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--disable-blink-features=AutomationControlled',   // a person drives this browser; don't report it as automated
    ];
    // Without a GPU, WebGL is drawn on the CPU. TikTok's player then burns about 3 CPU cores; with
    // WebGL off it falls back to a plain <video> and needs under half a core (measured).
    if (!CONFIG.webgl) args.push('--disable-3d-apis');
    if (audio.state !== 'ready') args.push('--mute-audio');
    const instance = await playwright.chromium.launch({
      headless: true,
      executablePath: CONFIG.chromiumPath || undefined,
      chromiumSandbox: CONFIG.sandbox,
      proxy,
      args,
      // Playwright hides scrollbars, mutes sound and flags automation by default; a remote browser wants none of that.
      ignoreDefaultArgs: ['--mute-audio', '--hide-scrollbars', '--enable-automation'],
      env: { ...process.env, ...(audio.state === 'ready' ? { PULSE_SERVER: audio.env.PULSE_SERVER } : {}) },
    });
    const major = (instance.version() || '').split('.')[0] || '140';
    userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + major + '.0.0.0 Safari/537.36';
    instance.on('disconnected', () => {
      if (browser === instance) browser = undefined;
      for (const s of Array.from(sessions.values())) {
        send(s.ws, { type: 'error', message: 'Remote Chromium stopped. Reconnecting starts a fresh browser.' });
        void destroySession(s, 4500, 'Browser stopped');
      }
    });
    browser = instance;
    browserError = '';
    return instance;
  })();
  try { return await startingBrowser; }
  catch (err) { browserError = String(err.message || err).split('\n')[0].slice(0, 300); throw err; }
  finally { startingBrowser = undefined; }
}

// ───────────────────────────── small helpers ─────────────────────────────
function send(ws, payload) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
}
function notify(session, message) { send(session.ws, { type: 'notice', message }); }
function fail(session, message) { send(session.ws, { type: 'error', message }); }
function safeCompare(a, b) {
  const aa = crypto.createHash('sha256').update(String(a)).digest();
  const bb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(aa, bb);
}
function num(value, min, max, def) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
}
function even(n) { return Math.round(n) & ~1; }
function clampViewport(input, fallback) {
  const v = input && typeof input === 'object' ? input : {};
  return {
    width: even(num(v.width, MIN_VIEWPORT.width, MAX_VIEWPORT.width, fallback.width)),
    height: even(num(v.height, MIN_VIEWPORT.height, MAX_VIEWPORT.height, fallback.height)),
  };
}
function friendlyNavError(err) {
  const text = String((err && err.message) || err);
  const code = (/net::(ERR_[A-Z_]+)/.exec(text) || [])[1];
  if (/interrupted by another navigation|frame was detached|Target page, context or browser has been closed|has been closed/i.test(text)) return '';
  if (code === 'ERR_ABORTED') return '';                                  // a download or a cancelled load
  if (code === 'ERR_NAME_NOT_RESOLVED') return 'That site could not be found. Check the address.';
  if (code === 'ERR_TUNNEL_CONNECTION_FAILED' || code === 'ERR_PROXY_CONNECTION_FAILED') return 'That address could not be reached (blocked or offline).';
  if (code === 'ERR_INTERNET_DISCONNECTED' || code === 'ERR_CONNECTION_REFUSED' || code === 'ERR_CONNECTION_TIMED_OUT') return 'That site is not responding.';
  if (/Timeout/i.test(text)) return 'The page is taking a long time to respond.';
  return 'Navigation problem' + (code ? ' (' + code + ')' : '') + '.';
}
// Brute-force brake shared by every connection: after five wrong passwords each further failure
// doubles the wait (1 s, 2 s, 4 s … up to 5 minutes). A correct password clears it.
const limiter = {
  fails: 0, lastFailAt: 0,
  waitMs(now = Date.now()) {
    if (this.fails && now - this.lastFailAt > 30 * 60000) this.fails = 0;
    if (this.fails < 5) return 0;
    return Math.max(0, this.lastFailAt + Math.min(300, 2 ** (this.fails - 5)) * 1000 - now);
  },
  fail(now = Date.now()) { this.fails++; this.lastFailAt = now; },
  ok() { this.fails = 0; },
};

// ───────────────────────────── sessions and tabs ─────────────────────────────
function newStream() {
  return { tab: null, running: false, mode: 'static', quality: 0, wantMode: 'static', wantRestart: false, chain: Promise.resolve(),
    pending: null, pendingMeta: null, unacked: [], seq: 0, sent: [], lastSendAt: 0, lastFrameAt: 0, lastAckAt: 0, maybeDropped: false,
    settleTimer: null, paceTimer: null, ackTimer: null, recent: [], flips: [], burst: [], idleSlow: false, minRtt: [], paused: '' };
}
function activeTab(session) { return session.tabs.get(session.activeId) || null; }
function tabUrl(tab) {
  let url = '';
  try { url = tab.page.url(); } catch {}
  if (!url || url === 'about:blank') return '';
  if (url.startsWith('chrome-error://')) return tab.requested || '';
  return url;
}
function queueState(session) {
  if (session.closed || session.stateTimer) return;
  session.stateTimer = setTimeout(() => { session.stateTimer = null; emitState(session); }, 25);
}
function emitState(session) {
  if (session.closed || !session.ws) return;
  const tabs = Array.from(session.tabs.values(), tab => {
    const url = tabUrl(tab);
    return { id: tab.id, title: (tab.title || url || 'New tab').slice(0, 120), url, loading: tab.loading };
  });
  const tab = activeTab(session);
  const payload = { type: 'state', tabs, activeId: session.activeId, address: tab ? tabUrl(tab) : '',
    canGoBack: tab ? tab.canBack : false, canGoForward: tab ? tab.canForward : false, loading: tab ? tab.loading : false,
    viewport: session.viewport };
  const json = JSON.stringify(payload);
  if (json === session.lastState) return;
  session.lastState = json;
  if (session.ws.readyState === 1) session.ws.send(json);
}
async function refreshHistory(session, tab, withFrame) {
  if (!tab.cdp || tab.page.isClosed()) return;
  try {
    const { currentIndex, entries } = await tab.cdp.send('Page.getNavigationHistory');
    tab.canBack = currentIndex > 0;
    tab.canForward = currentIndex < entries.length - 1;
    const entry = entries[currentIndex];
    if (entry && typeof entry.title === 'string') tab.title = entry.title;     // the page's current <title>
    if (!tab.mainFrameId || withFrame) {
      const tree = await tab.cdp.send('Page.getFrameTree');
      tab.mainFrameId = tree.frameTree.frame.id;
    }
  } catch { /* navigating */ }
  queueState(session);
}
const PAUSE_MEDIA = `(() => { for (const m of document.querySelectorAll('video,audio')) if (!m.paused && !m.ended) { m.dataset.cedarPaused = '1'; m.pause(); } })()`;
const RESUME_MEDIA = `(() => { for (const m of document.querySelectorAll('video,audio')) if (m.dataset.cedarPaused) { delete m.dataset.cedarPaused; const p = m.play(); if (p && p.catch) p.catch(() => {}); } })()`;
function setTabMedia(tab, playing) {
  if (!CONFIG.pauseBackgroundMedia || !tab || tab.page.isClosed()) return;
  if (playing && !tab.mediaPaused) return;
  tab.mediaPaused = !playing;
  for (const frame of tab.page.frames()) frame.evaluate(playing ? RESUME_MEDIA : PAUSE_MEDIA).catch(noop);
}
function activateTab(session, id) {
  if (!session.tabs.has(id)) return;
  const previous = activeTab(session);
  session.activeId = id;
  if (previous && previous.id !== id) setTabMedia(previous, false);   // background tabs stop playing
  setTabMedia(activeTab(session), true);
  session.mouse.buttons = 0;
  restartStream(session, 'static');
  queueState(session);
}
function registerPage(session, page) {
  for (const tab of session.tabs.values()) if (tab.page === page) return tab;
  if (session.closed) { page.close().catch(noop); return null; }
  if (session.tabs.size >= CONFIG.maxTabs) {
    page.close().catch(noop);
    notify(session, 'Tab limit reached (' + CONFIG.maxTabs + '). Close a tab first.');
    return null;
  }
  const tab = { id: String(session.nextTabId++), page, cdp: null, ready: null, title: '', requested: '', loading: false,
    canBack: false, canForward: false, mainFrameId: '', mediaPaused: false, targetId: '', cursor: '', cursorBusy: false, cursorAt: 0 };
  session.tabs.set(tab.id, tab);
  tab.ready = (async () => {
    const size = page.viewportSize();
    if (!size || size.width !== session.viewport.width || size.height !== session.viewport.height) await page.setViewportSize(session.viewport).catch(noop);
    const cdp = await session.context.newCDPSession(page);
    cdp.on('Page.screencastFrame', event => onScreencastFrame(session, tab, event));
    cdp.on('Page.frameStartedLoading', ({ frameId }) => { if (!tab.mainFrameId || frameId === tab.mainFrameId) { tab.loading = true; queueState(session); } });
    cdp.on('Page.frameStoppedLoading', ({ frameId }) => { if (!tab.mainFrameId || frameId === tab.mainFrameId) { tab.loading = false; queueState(session); } });
    await cdp.send('Page.enable');
    const { targetInfo } = await cdp.send('Target.getTargetInfo');
    tab.targetId = targetInfo.targetId;
    tab.title = tab.title || targetInfo.title || '';
    tab.cdp = cdp;
    await refreshHistory(session, tab);
  })().catch(noop);
  page.on('framenavigated', frame => {
    if (frame !== page.mainFrame()) return;
    void refreshHistory(session, tab, true);
    setTimeout(() => { void refreshHistory(session, tab); }, 300);   // history can lag the commit by a moment
    if (tab === activeTab(session)) restartStream(session, session.stream.mode);   // make sure the new document is shown
    queueState(session);
  });
  page.on('domcontentloaded', () => { void refreshHistory(session, tab); });
  page.on('load', () => { tab.loading = false; void refreshHistory(session, tab); });
  page.on('crash', () => { tab.loading = false; tab.title = 'Tab crashed'; notify(session, 'That tab ran out of memory and crashed. Reload it or close it.'); queueState(session); });
  page.on('close', () => {
    session.tabs.delete(tab.id);
    if (session.closed) return;
    if (session.activeId === tab.id) {
      const ids = Array.from(session.tabs.keys());
      session.activeId = null;
      if (ids.length) activateTab(session, ids[ids.length - 1]);
      else restartStream(session, 'static');
    }
    queueState(session);
  });
  page.on('dialog', dialog => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => { session.dialogs.delete(id); dialog.dismiss().catch(noop); send(session.ws, { type: 'dialogClosed', id }); }, 120000);
    session.dialogs.set(id, { dialog, timer });
    send(session.ws, { type: 'dialog', id, kind: dialog.type(), message: String(dialog.message()).slice(0, 4000), defaultValue: dialog.defaultValue() });
    if (!session.ws) { clearTimeout(timer); session.dialogs.delete(id); dialog.dismiss().catch(noop); }   // nobody is watching
  });
  page.on('filechooser', chooser => {
    const id = crypto.randomUUID();
    session.uploads.set(id, { chooser, createdAt: Date.now() });
    send(session.ws, { type: 'upload', id, multiple: chooser.isMultiple(), maxBytes: MAX_UPLOAD });
  });
  page.on('download', download => { void handleDownload(session, download); });
  activateTab(session, tab.id);
  return tab;
}
async function createTab(session, address) {
  if (session.tabs.size >= CONFIG.maxTabs) throw new Error('Tab limit reached (' + CONFIG.maxTabs + '). Close a tab first.');
  const url = normalizeAddress(address || CONFIG.home);
  const page = await session.context.newPage();
  const tab = registerPage(session, page);
  if (tab) navigate(session, tab, url);
  return tab;
}
function navigate(session, tab, url) {
  tab.requested = url;
  tab.loading = true;
  queueState(session);
  tab.page.goto(url, { waitUntil: 'commit', timeout: 45000 }).catch(err => {
    tab.loading = false; queueState(session);
    const message = friendlyNavError(err);
    if (message && !session.closed) fail(session, message);
  });
}
function history(session, tab, direction) {
  const run = direction === 'back' ? tab.page.goBack({ waitUntil: 'commit', timeout: 30000 })
    : direction === 'forward' ? tab.page.goForward({ waitUntil: 'commit', timeout: 30000 })
      : tab.page.reload({ waitUntil: 'commit', timeout: 45000 });
  if (direction === 'reload') { tab.loading = true; queueState(session); }
  run.catch(err => { tab.loading = false; queueState(session); const m = friendlyNavError(err); if (m && !session.closed) fail(session, m); });
}
async function handleDownload(session, download) {
  const token = crypto.randomBytes(28).toString('hex');
  const filename = (download.suggestedFilename() || 'download').replace(/[\\/\x00-\x1f]/g, '_').slice(0, 150);
  const target = path.join(os.tmpdir(), 'cedar-' + token);
  notify(session, 'Downloading ' + filename + ' on the server…');
  try {
    await download.saveAs(target);
    const stat = await fs.promises.stat(target);
    if (stat.size > MAX_DOWNLOAD) {
      await fs.promises.unlink(target).catch(noop);
      throw new Error('it is larger than the ' + CONFIG.maxDownloadMb + ' MB limit');
    }
    downloads.set(token, { filename, target, expires: Date.now() + 15 * 60000 });
    send(session.ws, { type: 'download', filename, href: '/download/' + token, size: stat.size });
  } catch (err) {
    fs.promises.unlink(target).catch(noop);
    if (!session.closed) fail(session, 'Download failed: ' + String(err.message || err).split('\n')[0].slice(0, 160));
  }
}

async function createSession(hello) {
  const instance = await getBrowser();
  const viewport = clampViewport(hello.viewport, { width: 1280, height: 720 });
  const options = { viewport, deviceScaleFactor: 1, acceptDownloads: true, permissions: [], serviceWorkers: 'allow',
    userAgent, colorScheme: hello.dark === true ? 'dark' : 'light' };
  if (typeof hello.tz === 'string' && hello.tz.length < 64) {
    try { new Intl.DateTimeFormat('en', { timeZone: hello.tz }); options.timezoneId = hello.tz; } catch {}
  }
  if (typeof hello.lang === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(hello.lang)) options.locale = hello.lang;
  const context = await instance.newContext(options);
  const session = { token: crypto.randomBytes(32).toString('hex'), ws: null, protocol: 1, context, closed: false,
    tabs: new Map(), activeId: null, nextTabId: 1, dialogs: new Map(), uploads: new Map(), upload: null,
    viewport, prefs: { ...QUALITY_PRESETS.balanced }, visible: true, audioOn: false, wantAudio: false,
    inputQueue: [], inputBusy: false, mouse: { x: 0, y: 0, buttons: 0, downAt: 0, downX: 0, downY: 0, downButton: '', clicks: 0 },
    lastInputAt: Date.now(), stream: newStream(), graceTimer: null, stateTimer: null, lastState: '', createdAt: Date.now() };
  sessions.set(session.token, session);
  context.on('page', page => registerPage(session, page));
  context.on('close', () => { if (!session.closed) void destroySession(session, 4500, 'Browser stopped'); });
  return session;
}
async function destroySession(session, code, reason) {
  if (session.closed) return;
  session.closed = true;
  sessions.delete(session.token);
  clearTimeout(session.graceTimer); clearTimeout(session.stateTimer);
  stopStreamTimers(session.stream);
  setAudio(session, false);
  for (const entry of session.dialogs.values()) { clearTimeout(entry.timer); entry.dialog.dismiss().catch(noop); }
  session.dialogs.clear();
  if (session.upload) abortUpload(session);
  const ws = session.ws;
  session.ws = null;
  if (ws) { ws.session = null; try { ws.close(code || 1000, reason || 'Session ended'); } catch {} }
  try { await session.context.close(); } catch {}
}
function applyPrefs(session, prefs) {
  if (!prefs || typeof prefs !== 'object') return;
  const preset = QUALITY_PRESETS[prefs.quality] || null;
  if (preset) Object.assign(session.prefs, preset);
  if (prefs.fps !== undefined) session.prefs.fps = num(prefs.fps, 2, CONFIG.maxFps, CONFIG.maxFps);
}
function attach(session, ws, hello, resumed) {
  const old = session.ws;
  if (old && old !== ws) {
    old.session = null;
    send(old, { type: 'error', message: 'This browser was opened in another window.' });
    try { old.close(4408, 'Opened elsewhere'); } catch {}
  }
  clearTimeout(session.graceTimer);
  session.ws = ws; ws.session = session;
  session.protocol = Number(hello.v) >= 2 ? 2 : 1;
  session.visible = true;
  session.lastInputAt = Date.now();
  session.lastState = '';
  session.stream.sent = []; session.stream.paused = '';
  applyPrefs(session, hello.prefs);
  send(ws, { type: 'ready', message: 'Connected to remote Chromium', version: VERSION, protocol: PROTOCOL, resume: session.token,
    resumed: !!resumed, audio: audio.state === 'ready', home: CONFIG.home,
    limits: { tabs: CONFIG.maxTabs, uploadBytes: MAX_UPLOAD, fps: CONFIG.maxFps, viewport: MAX_VIEWPORT } });
  if (session.protocol < 2) notify(session, 'This viewer file is from an older Cedar version. Download the new Cedar-Chromebook.html from this server for sound, sharper text and better typing.');
  session.wantAudio = hello.audio !== false;
  setAudio(session, session.wantAudio);
  if (resumed && hello.viewport) resize(session, hello.viewport);
  for (const [id, entry] of session.dialogs) send(ws, { type: 'dialog', id, kind: entry.dialog.type(), message: String(entry.dialog.message()).slice(0, 4000), defaultValue: entry.dialog.defaultValue() });
  setTabMedia(activeTab(session), true);
  emitState(session);
  restartStream(session, 'static');
}
function detach(session, ws) {
  if (session.ws !== ws || session.closed) return;
  session.ws = null;
  setAudio(session, false);
  releaseInput(session);
  if (session.upload) abortUpload(session);
  setTabMedia(activeTab(session), false);                 // nothing plays while nobody is watching
  restartStream(session, 'static');                       // stops the screencast (no viewer)
  clearTimeout(session.graceTimer);
  session.graceTimer = setTimeout(() => { void destroySession(session); }, CONFIG.graceSec * 1000);
}
function resize(session, input) {
  const next = clampViewport(input, session.viewport);
  if (next.width === session.viewport.width && next.height === session.viewport.height) return;
  session.viewport = next;
  for (const tab of session.tabs.values()) tab.page.setViewportSize(next).catch(noop);
  restartStream(session, 'static');
  queueState(session);
}

// ───────────────────────────── picture stream ─────────────────────────────
// Chromium's screencast sends a JPEG whenever the page repaints and waits for an acknowledgement.
// Measured behaviour this code relies on: with more than ~3 frames unacknowledged Chromium silently
// drops new frames and does NOT resend the final picture later; stopping and restarting the
// screencast returns a fresh, correct frame within ~20 ms. So:
//   • the newest frame always wins (older unsent frames are replaced, never queued);
//   • acknowledgements are paced to the viewer (its own acks + the fps limit), so Chromium does
//     not encode frames nobody will see;
//   • when the picture goes quiet after any of that, the screencast is restarted once in high
//     quality ("settle"), which both guarantees the final picture and makes text sharp.
const MAX_IN_FLIGHT = 4;
const CAPTURE_LEAD_MS = 30;
function stopStreamTimers(st) {
  clearTimeout(st.settleTimer); clearTimeout(st.paceTimer); clearTimeout(st.ackTimer);
  st.settleTimer = st.paceTimer = st.ackTimer = null;
}
function restartStream(session, mode) {
  const st = session.stream;
  st.wantMode = mode || 'static';
  st.wantRestart = true;
  st.chain = st.chain.then(() => doRestart(session)).catch(noop);
}
async function doRestart(session) {
  const st = session.stream;
  if (!st.wantRestart) return;
  st.wantRestart = false;
  stopStreamTimers(st);
  const previous = st.tab;
  if (previous && previous.cdp && st.running && !previous.page.isClosed()) await previous.cdp.send('Page.stopScreencast').catch(noop);
  st.running = false; st.pending = null; st.unacked = []; st.maybeDropped = false; st.burst = [];
  const tab = activeTab(session);
  st.tab = tab;
  if (!tab || session.closed || !session.ws || !session.visible || st.paused) return;
  await tab.ready;
  if (session.closed || tab.page.isClosed() || !tab.cdp) return;
  if (tab !== activeTab(session) || !session.ws || !session.visible || st.paused) { st.wantRestart = true; return doRestart(session); }
  const mode = st.wantMode;
  const scale = mode === 'motion' ? session.prefs.scale : 1;
  st.mode = mode;
  st.quality = mode === 'motion' ? session.prefs.quality : session.prefs.sharp;
  st.lastFrameAt = st.lastAckAt = Date.now();
  st.running = true;                                          // before the call: the first frame can beat the reply
  dbg('stream start', mode, 'q' + st.quality, 'scale', scale);
  try {
    await tab.cdp.send('Page.startScreencast', { format: 'jpeg', quality: st.quality,
      maxWidth: Math.max(2, Math.round(session.viewport.width * scale)), maxHeight: Math.max(2, Math.round(session.viewport.height * scale)) });
  } catch { st.running = false; /* the tab went away; a later event restarts the stream */ }
  if (st.wantRestart) return doRestart(session);
}
function frameInterval(session) {
  const st = session.stream;
  return st.idleSlow && st.mode === 'static' ? 2000 : 1000 / session.prefs.fps;
}
function inFlightLimit(session) {
  // Allow a deeper pipeline on long-distance connections so the frame rate does not collapse.
  const st = session.stream;
  const base = st.minRtt.length ? Math.min(...st.minRtt) : 60;
  return Math.max(2, Math.min(MAX_IN_FLIGHT, 1 + Math.ceil(base / (1000 / session.prefs.fps))));
}
function onScreencastFrame(session, tab, event) {
  const st = session.stream;
  if (tab !== st.tab || !st.running || session.closed) {
    if (tab.cdp) tab.cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(noop);
    return;
  }
  const now = Date.now();
  st.lastFrameAt = now;
  st.unacked.push(event.sessionId);
  dbg('frame in', st.mode, 'unacked', st.unacked.length, Math.round(event.data.length * 0.75 / 1024) + 'KB');
  if (st.unacked.length >= 2) st.maybeDropped = true;       // Chromium may have skipped a later frame
  st.pending = event.data;                                    // newest frame wins
  st.pendingMeta = event.metadata || {};
  // Activity bookkeeping.
  st.recent.push({ t: now, bytes: event.data.length * 0.75 });
  while (st.recent.length && now - st.recent[0].t > 1000) st.recent.shift();
  st.burst.push(now);
  if (st.burst.length > 3) st.burst.shift();
  if (st.idleSlow && st.burst.length === 3 && now - st.burst[0] < 700) st.idleSlow = false;   // real animation, not a blinking caret
  if (st.mode === 'static') {
    const last600 = st.recent.filter(f => now - f.t <= 600);
    const bytes = st.recent.reduce((sum, f) => sum + f.bytes, 0);
    const sustained = last600.length >= 5 && now - last600[0].t >= 350;
    if (sustained || (st.recent.length >= 3 && bytes > 450 * 1024)) {
      st.flips.push(now);
      while (st.flips.length && now - st.flips[0] > 4000) st.flips.shift();
      dbg('-> motion', 'flips', st.flips.length);
      restartStream(session, 'motion');
      return;
    }
  }
  pump(session);
}
function pump(session) {
  const st = session.stream;
  const ws = session.ws;
  if (!ws || ws.readyState !== 1 || !st.running || session.closed) return;
  const now = Date.now();
  // Forget frames a viewer never acknowledged (for example a tab that was suspended).
  while (st.sent.length && now - st.sent[0].t > 4000) st.sent.shift();
  const room = session.protocol < 2 || st.sent.length < inFlightLimit(session);
  if (st.pending && room) {
    const wait = st.lastSendAt + frameInterval(session) - now;
    if (ws.bufferedAmount >= WS_BUFFER_LIMIT || wait > 1) {
      if (!st.paceTimer) st.paceTimer = setTimeout(() => { st.paceTimer = null; pump(session); }, Math.max(8, Math.min(wait, 250)));
    } else {
      const jpeg = Buffer.from(st.pending, 'base64');
      const meta = st.pendingMeta || {};
      st.pending = null;
      st.lastSendAt = now;
      if (session.protocol >= 2) {
        // Trailer: sequence number, page viewport size (CSS px) the picture shows, flags, marker.
        const trailer = Buffer.alloc(11);
        trailer.writeUInt32BE(++st.seq >>> 0, 0);
        trailer.writeUInt16BE(Math.max(1, Math.min(65535, Math.round(meta.deviceWidth || session.viewport.width))), 4);
        trailer.writeUInt16BE(Math.max(1, Math.min(65535, Math.round(meta.deviceHeight || session.viewport.height))), 6);
        trailer[8] = st.mode === 'static' ? 1 : 0;
        VIDEO_TRAILER.copy(trailer, 9);
        ws.send(Buffer.concat([jpeg, trailer]), { binary: true });
        st.sent.push({ seq: st.seq, t: now });
        dbg('send', st.seq, 'inflight', st.sent.length);
      } else {
        ws.send(jpeg, { binary: true });                      // v2.1 viewers expect a bare JPEG
      }
    }
  }
  scheduleChromiumAck(session);
}
function scheduleChromiumAck(session) {
  const st = session.stream;
  if (st.ackTimer || !st.running) return;
  if (!st.unacked.length) return armSettle(session);
  const ws = session.ws;
  if (!ws || st.pending) return;                              // still holding a frame for the viewer
  if (session.protocol >= 2 && st.sent.length >= inFlightLimit(session)) return;   // viewer is busy; its ack resumes us
  const now = Date.now();
  let due = st.lastSendAt + Math.max(0, frameInterval(session) - CAPTURE_LEAD_MS) - now;
  if (ws.bufferedAmount >= WS_BUFFER_LIMIT) due = Math.max(due, 30);
  if (due > 1) {
    st.ackTimer = setTimeout(() => { st.ackTimer = null; scheduleChromiumAck(session); }, Math.min(due, 2000));
    return;
  }
  const id = st.unacked.shift();
  st.lastAckAt = now;
  dbg('ack chromium; still unacked', st.unacked.length);
  if (st.tab && st.tab.cdp) st.tab.cdp.send('Page.screencastFrameAck', { sessionId: id }).catch(noop);
  if (st.unacked.length) st.ackTimer = setTimeout(() => { st.ackTimer = null; scheduleChromiumAck(session); }, 4);
  armSettle(session);
}
function settleQuietMs(st, now) {
  while (st.flips.length && now - st.flips[0] > 4000) st.flips.shift();
  return st.flips.length >= 3 ? 600 : 200;                 // content that keeps stopping and starting waits longer
}
// Called whenever stream activity may have ended. Arms one timer measured from the last real
// activity (frame or acknowledgement); re-arming never pushes the deadline back.
function armSettle(session) {
  const st = session.stream;
  if (!st.running || (st.mode !== 'motion' && !st.maybeDropped)) { clearTimeout(st.settleTimer); st.settleTimer = null; return; }
  if (st.settleTimer) return;
  const now = Date.now();
  const due = Math.max(st.lastAckAt, st.lastFrameAt) + settleQuietMs(st, now) - now;
  st.settleTimer = setTimeout(() => onSettle(session), Math.max(5, due));
}
function onSettle(session) {
  const st = session.stream;
  st.settleTimer = null;
  if (!st.running || session.closed) return;
  // Not quiet yet: we still hold frames, or Chromium is waiting for us. Acks re-arm the timer.
  if (st.unacked.length || st.pending || st.lastAckAt < st.lastFrameAt) { dbg('settle wait', 'unacked', st.unacked.length, 'pending', !!st.pending); return; }
  const now = Date.now();
  if (now - Math.max(st.lastAckAt, st.lastFrameAt) < settleQuietMs(st, now) - 2) return armSettle(session);
  dbg('settle -> static');
  restartStream(session, 'static');
}
function onViewerAck(session, seq) {
  const st = session.stream;
  const now = Date.now();
  while (st.sent.length && st.sent[0].seq <= seq) {
    const frame = st.sent.shift();
    st.minRtt.push(now - frame.t);
    if (st.minRtt.length > 60) st.minRtt.shift();
  }
  pump(session);
}
function pauseStream(session, reason) {
  const st = session.stream;
  if (st.paused === reason) return;
  st.paused = reason;
  setTabMedia(activeTab(session), false);
  restartStream(session, 'static');
  send(session.ws, { type: 'paused', reason });
}
function resumeStream(session) {
  const st = session.stream;
  if (!st.paused) return;
  st.paused = '';
  setTabMedia(activeTab(session), true);
  restartStream(session, 'static');
  send(session.ws, { type: 'paused', reason: '' });
}

// ───────────────────────────── input ─────────────────────────────
const BUTTON_BITS = { left: 1, right: 2, middle: 4 };
function buttonName(value) {
  if (value === 2 || value === 'right') return 'right';
  if (value === 1 || value === 'middle') return 'middle';
  return 'left';
}
function heldButton(buttons) { return buttons & 1 ? 'left' : buttons & 2 ? 'right' : buttons & 4 ? 'middle' : 'none'; }
function point(session, input) {
  return { x: num(input.x, 0, session.viewport.width - 1, session.mouse.x), y: num(input.y, 0, session.viewport.height - 1, session.mouse.y) };
}
function touchInput(session) {
  const st = session.stream;
  session.lastInputAt = Date.now();
  st.idleSlow = false;
  if (st.paused === 'idle') resumeStream(session);
}
function enqueue(session, item) {
  const queue = session.inputQueue;
  const last = queue[queue.length - 1];
  if (last && item.kind === 'move' && last.kind === 'move') queue[queue.length - 1] = item;          // only the newest position matters
  else if (last && item.kind === 'wheel' && last.kind === 'wheel' && last.mods === item.mods) { last.dx += item.dx; last.dy += item.dy; last.x = item.x; last.y = item.y; }
  else if (item.kind === 'key' && item.repeat && queue.some(q => q.kind === 'key' && q.repeat && q.code === item.code)) return;   // do not let auto-repeat pile up
  else if (queue.length < 2000) queue.push(item);
  void drain(session);
}
async function drain(session) {
  if (session.inputBusy) return;
  session.inputBusy = true;
  try {
    while (session.inputQueue.length && !session.closed) {
      const item = session.inputQueue.shift();
      try {
        // A page that is busy (or showing a dialog) must not freeze the whole queue.
        await Promise.race([handleInput(session, item), new Promise(resolve => setTimeout(resolve, 3000))]);
      } catch (err) {
        const text = String((err && err.message) || err);
        if (item.report && !/closed|detached|Target/i.test(text)) fail(session, text.split('\n')[0].slice(0, 240));
      }
    }
  } finally { session.inputBusy = false; }
}
async function handleInput(session, item) {
  if (DEBUG && item.kind !== 'move') dbg('input', item.kind, item.button || '', item.phase || '');
  const tab = activeTab(session);
  const cdp = tab && tab.cdp;
  const mouse = session.mouse;
  switch (item.kind) {
    case 'move': {
      if (!cdp) return;
      mouse.x = item.x; mouse.y = item.y;
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: item.x, y: item.y, button: heldButton(mouse.buttons), buttons: mouse.buttons, modifiers: item.mods });
      if (!mouse.buttons) void updateCursor(session, tab);
      return;
    }
    case 'down': {
      if (!cdp) return;
      const now = Date.now();
      const again = item.button === mouse.downButton && now - mouse.downAt < 500 && Math.abs(item.x - mouse.downX) < 6 && Math.abs(item.y - mouse.downY) < 6;
      mouse.clicks = again ? Math.min(3, mouse.clicks + 1) : 1;
      mouse.downAt = now; mouse.downX = item.x; mouse.downY = item.y; mouse.downButton = item.button;
      if (mouse.x !== item.x || mouse.y !== item.y) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: item.x, y: item.y, button: heldButton(mouse.buttons), buttons: mouse.buttons, modifiers: item.mods });
      mouse.x = item.x; mouse.y = item.y;
      mouse.buttons |= BUTTON_BITS[item.button];
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: item.x, y: item.y, button: item.button, buttons: mouse.buttons, clickCount: mouse.clicks, modifiers: item.mods });
      return;
    }
    case 'up': {
      if (!cdp) return;
      mouse.x = item.x; mouse.y = item.y;
      mouse.buttons &= ~BUTTON_BITS[item.button];
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: item.x, y: item.y, button: item.button, buttons: mouse.buttons, clickCount: Math.max(1, mouse.clicks), modifiers: item.mods });
      return;
    }
    case 'wheel': {
      if (!cdp) return;
      if (session.stream.mode === 'static' && session.stream.running) restartStream(session, 'motion');   // scrolling: favour smoothness
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: item.x, y: item.y, deltaX: num(item.dx, -6000, 6000, 0), deltaY: num(item.dy, -6000, 6000, 0), buttons: mouse.buttons, modifiers: item.mods });
      return;
    }
    case 'key': {
      if (!cdp) return;
      let text = '';
      let mods = item.mods;
      if (item.phase === 'down') {
        const printable = Array.from(item.key).length === 1;
        const altGr = (mods & 3) === 3;                       // Ctrl+Alt together is how AltGr characters arrive
        if (printable && altGr) { text = item.key; mods &= ~3; }
        else if (printable && !(mods & 6)) text = item.key;   // not while Ctrl or Search/Meta is held
        else if (item.key === 'Enter') text = '\r';
      }
      await cdp.send('Input.dispatchKeyEvent', { type: item.phase === 'up' ? 'keyUp' : (text ? 'keyDown' : 'rawKeyDown'), modifiers: mods,
        key: item.key, code: item.code, windowsVirtualKeyCode: item.keyCode, nativeVirtualKeyCode: item.keyCode,
        text: text || undefined, unmodifiedText: text || undefined, autoRepeat: item.repeat,
        location: item.location === 1 || item.location === 2 ? item.location : undefined, isKeypad: item.location === 3 });
      return;
    }
    case 'text': if (cdp && item.value) await cdp.send('Input.insertText', { text: item.value }); return;
    case 'press': if (tab) await tab.page.keyboard.press(item.key); return;            // v2.1 viewers
    case 'copy': {
      if (!tab) return;
      let text = '';
      for (const frame of tab.page.frames()) {
        text = await frame.evaluate(SELECTED_TEXT).catch(() => '');
        if (text) break;
      }
      if (text) send(session.ws, { type: 'clipboard', text: String(text).slice(0, 1000000) });
      return;
    }
    case 'navigate': if (tab) navigate(session, tab, normalizeAddress(item.url)); else await createTab(session, item.url); return;
    case 'home': if (tab) navigate(session, tab, normalizeAddress(CONFIG.home)); else await createTab(session, CONFIG.home); return;
    case 'back': case 'forward': case 'reload': if (tab) history(session, tab, item.kind); return;
    case 'stop': if (cdp) { await cdp.send('Page.stopLoading').catch(noop); tab.loading = false; queueState(session); } return;
    case 'newTab': await createTab(session, item.url || CONFIG.home); return;
    case 'switchTab': activateTab(session, String(item.id)); return;
    case 'closeTab': {
      const target = session.tabs.get(String(item.id)) || tab;
      if (target) await target.page.close().catch(noop);
      if (!session.tabs.size && !session.closed) await createTab(session, CONFIG.home);
      return;
    }
    case 'resize': resize(session, item); return;
    default: return;
  }
}
const SELECTED_TEXT = `(() => { try { const a = document.activeElement;
  if (a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /^(text|search|url|tel|email|number|)$/i.test(a.type || ''))) && typeof a.selectionStart === 'number' && a.selectionEnd > a.selectionStart) return a.value.slice(a.selectionStart, a.selectionEnd);
  return String(window.getSelection() || ''); } catch (e) { return ''; } })()`;
const CURSOR_AT = `(function (x, y) { try {
  let e = document.elementFromPoint(x, y);
  while (e && e.shadowRoot && e.shadowRoot.elementFromPoint) { const inner = e.shadowRoot.elementFromPoint(x, y); if (!inner || inner === e) break; e = inner; }
  if (!e) return 'default';
  if (e.tagName === 'IFRAME' || e.tagName === 'FRAME') return '';
  const style = getComputedStyle(e);
  let c = (style.cursor || 'auto').split(',').pop().trim();
  if (c !== 'auto') return c;
  if (e.tagName === 'INPUT') return /^(text|search|url|tel|email|password|number|)$/i.test(e.type || '') ? 'text' : 'default';
  if (e.tagName === 'TEXTAREA' || e.isContentEditable) return 'text';
  if (e.closest && e.closest('a[href]')) return 'pointer';
  if (style.userSelect !== 'none' && document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y);
    if (r && r.startContainer && r.startContainer.nodeType === 3 && r.startContainer.parentNode === e) {
      const all = document.createRange(); all.selectNodeContents(r.startContainer);
      for (const b of all.getClientRects()) if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return 'text';
    }
  }
  return 'default'; } catch (err) { return ''; } })`;
// Tell the viewer which mouse cursor the page wants (hand over links, I-beam over text …).
async function updateCursor(session, tab) {
  const now = Date.now();
  if (tab.cursorBusy || now - tab.cursorAt < 110 || session.dialogs.size || session.protocol < 2) return;
  tab.cursorBusy = true; tab.cursorAt = now;
  try {
    const { result } = await tab.cdp.send('Runtime.evaluate', { expression: CURSOR_AT + '(' + session.mouse.x + ',' + session.mouse.y + ')', returnByValue: true });
    const value = result && typeof result.value === 'string' ? result.value : '';
    if (value && value !== tab.cursor && /^[a-z-]{1,24}$/.test(value)) { tab.cursor = value; send(session.ws, { type: 'cursor', value }); }
  } catch { /* navigating */ }
  finally { tab.cursorBusy = false; }
}
// Let go of anything the viewer was holding when it disappeared.
function releaseInput(session) {
  const tab = activeTab(session);
  session.inputQueue.length = 0;
  if (tab && tab.cdp && session.mouse.buttons) {
    for (const name of Object.keys(BUTTON_BITS)) {
      if (session.mouse.buttons & BUTTON_BITS[name]) tab.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: session.mouse.x, y: session.mouse.y, button: name, buttons: 0, clickCount: 1 }).catch(noop);
    }
  }
  session.mouse.buttons = 0;
}

// ───────────────────────────── uploads ─────────────────────────────
function abortUpload(session) {
  const up = session.upload;
  session.upload = null;
  if (!up) return;
  for (const file of up.files) { try { file.stream.destroy(); } catch {} }
  fs.promises.rm(up.dir, { recursive: true, force: true }).catch(noop);
}
function beginUploadFile(session, msg) {
  const entry = session.uploads.get(String(msg.id));
  if (!entry) return fail(session, 'That upload request has expired. Click the upload button on the page again.');
  let up = session.upload;
  if (!up || up.id !== String(msg.id)) {
    if (up) abortUpload(session);
    up = session.upload = { id: String(msg.id), dir: fs.mkdtempSync(path.join(os.tmpdir(), 'cedar-up-')), files: [], bytes: 0, failed: false };
  }
  const name = String(msg.name || 'upload.bin').replace(/[\\/\x00-\x1f]/g, '_').replace(/^\.+/, '_').slice(0, 150) || 'upload.bin';
  const folder = path.join(up.dir, String(up.files.length));
  fs.mkdirSync(folder);
  const filePath = path.join(folder, name);                   // the page sees the original file name
  up.files.push({ path: filePath, stream: fs.createWriteStream(filePath) });
}
function uploadChunk(session, data) {
  const up = session.upload;
  if (!up || up.failed || !up.files.length) return;
  up.bytes += data.length;
  if (up.bytes > MAX_UPLOAD) {
    up.failed = true;
    fail(session, 'Upload cancelled: files are limited to ' + CONFIG.maxUploadMb + ' MB in total.');
    return;
  }
  up.files[up.files.length - 1].stream.write(data);
}
async function finishUpload(session, msg) {
  const id = String(msg.id);
  const entry = session.uploads.get(id);
  session.uploads.delete(id);
  const up = session.upload && session.upload.id === id ? session.upload : null;
  session.upload = null;
  try {
    if (!entry) return;
    if (msg.cancel || !up || up.failed || !up.files.length) { await entry.chooser.setFiles([]).catch(noop); return; }
    await Promise.all(up.files.map(file => new Promise(resolve => file.stream.end(resolve))));
    await entry.chooser.setFiles(up.files.map(file => file.path));
  } catch (err) {
    fail(session, 'Upload failed: ' + String(err.message || err).split('\n')[0].slice(0, 160));
  } finally {
    if (up) setTimeout(() => fs.promises.rm(up.dir, { recursive: true, force: true }).catch(noop), 60000);
  }
}
async function legacyUpload(session, msg) {                    // a v2.1 viewer sends the whole file as base64
  const entry = session.uploads.get(String(msg.id));
  session.uploads.delete(String(msg.id));
  if (!entry || typeof msg.data !== 'string') return;
  try {
    const buffer = Buffer.from(msg.data, 'base64');
    if (buffer.length > LEGACY_UPLOAD) throw new Error('Upload exceeds the 5 MB limit.');
    await entry.chooser.setFiles({ name: String(msg.name || 'upload.bin').replace(/[\\/]/g, '_').slice(0, 120), mimeType: String(msg.mime || 'application/octet-stream'), buffer });
  } catch (err) { fail(session, String(err.message || err).slice(0, 200)); }
}

// ───────────────────────────── viewer messages ─────────────────────────────
const LEGACY_KEYS = new Set(['Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'F5', 'Shift', 'Control', 'Alt']);
function onMessage(session, msg) {
  const type = msg.type;
  const mods = num(msg.mods, 0, 15, 0) | 0;
  switch (type) {
    case 'ack': return onViewerAck(session, num(msg.seq, 0, 0xffffffff, 0));
    case 'ping': return send(session.ws, { type: 'pong', t: msg.t });
    case 'pointer': {
      touchInput(session);
      const p = point(session, msg);
      const phase = msg.phase === 'down' || msg.phase === 'up' ? msg.phase : 'move';
      return enqueue(session, phase === 'move' ? { kind: 'move', x: p.x, y: p.y, mods } : { kind: phase, x: p.x, y: p.y, mods, button: buttonName(msg.button) });
    }
    case 'click': {                                                               // v2.1 viewers
      touchInput(session);
      const p = point(session, msg); const button = buttonName(msg.button);
      enqueue(session, { kind: 'down', x: p.x, y: p.y, mods, button });
      return enqueue(session, { kind: 'up', x: p.x, y: p.y, mods, button });
    }
    case 'scroll': {
      touchInput(session);
      const p = point(session, msg);
      return enqueue(session, { kind: 'wheel', x: p.x, y: p.y, mods, dx: num(msg.dx, -6000, 6000, 0), dy: num(msg.dy, -6000, 6000, 0) });
    }
    case 'key': {
      touchInput(session);
      if (typeof msg.key !== 'string' || !msg.key || msg.key.length > 32) return;
      if (msg.phase !== 'down' && msg.phase !== 'up') {                           // v2.1 viewers send whole key presses
        if (/^[a-zA-Z0-9]$/.test(msg.key) || LEGACY_KEYS.has(msg.key)) enqueue(session, { kind: 'press', key: msg.key });
        return;
      }
      return enqueue(session, { kind: 'key', phase: msg.phase, key: msg.key, code: typeof msg.code === 'string' ? msg.code.slice(0, 32) : '',
        keyCode: num(msg.keyCode, 0, 255, 0) | 0, location: num(msg.location, 0, 3, 0) | 0, repeat: msg.repeat === true, mods });
    }
    case 'text':
      touchInput(session);
      if (typeof msg.value === 'string' && msg.value.length <= 100000) enqueue(session, { kind: 'text', value: msg.value });
      return;
    case 'copy': return enqueue(session, { kind: 'copy' });
    case 'navigate': touchInput(session); return enqueue(session, { kind: 'navigate', url: msg.url, report: true });
    case 'newTab': touchInput(session); return enqueue(session, { kind: 'newTab', url: msg.url, report: true });
    case 'home': case 'back': case 'forward': case 'reload': case 'stop':
      touchInput(session); return enqueue(session, { kind: type, report: true });
    case 'switchTab': case 'closeTab': touchInput(session); return enqueue(session, { kind: type, id: msg.id, report: true });
    case 'resize': return enqueue(session, { kind: 'resize', width: msg.width, height: msg.height });
    case 'dialogReply': {
      const entry = session.dialogs.get(String(msg.id));
      if (!entry) return;
      session.dialogs.delete(String(msg.id)); clearTimeout(entry.timer);
      (msg.accept ? entry.dialog.accept(String(msg.value === undefined || msg.value === null ? '' : msg.value)) : entry.dialog.dismiss()).catch(noop);
      return;
    }
    case 'fileBegin': return beginUploadFile(session, msg);
    case 'fileEnd': return void finishUpload(session, msg);
    case 'fileReply': return void (msg.cancel ? finishUpload(session, { id: msg.id, cancel: true }) : legacyUpload(session, msg));
    case 'visible': {
      const visible = msg.value !== false;
      if (visible === session.visible) return;
      session.visible = visible;
      if (visible) touchInput(session);
      restartStream(session, 'static');
      return;
    }
    case 'prefs': applyPrefs(session, msg); restartStream(session, 'static'); return;
    case 'audio': session.wantAudio = msg.on === true; setAudio(session, session.wantAudio); return send(session.ws, { type: 'audio', available: audio.state === 'ready', on: session.audioOn });
    case 'resume': touchInput(session); return resumeStream(session);
    case 'end': return void destroySession(session, 1000, 'Session ended');
    default: return;
  }
}

// ───────────────────────────── HTTP + WebSocket ─────────────────────────────
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};
function serveDownload(req, res, token) {
  const data = downloads.get(token);
  if (!data || data.expires < Date.now()) { res.writeHead(404, SECURITY_HEADERS); res.end('Download expired or missing'); return; }
  downloads.delete(token);
  res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(data.filename)}` });
  const stream = fs.createReadStream(data.target);
  stream.on('error', () => res.destroy());
  stream.on('close', () => fs.promises.unlink(data.target).catch(noop));
  stream.pipe(res);
}
function health() {
  return { ok: true, name: 'Cedar Remote Browser', version: VERSION, sessions: sessions.size,
    chromium: browser && browser.isConnected() ? 'ready' : (startingBrowser ? 'starting' : (browserError ? 'error: ' + browserError : 'not started')),
    audio: audio.state === 'ready' ? 'ready' : 'off' + (audio.detail ? ' (' + audio.detail + ')' : ''),
    uptime: Math.round(process.uptime()) };
}
function handleHttp(req, res) {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400); return res.end(); }
  const get = req.method === 'GET' || req.method === 'HEAD';
  if (get && url.pathname === '/health') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(health()));
  } else if (get && (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/Cedar-Chromebook.html')) {
    const headers = { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' };
    if (url.pathname === '/Cedar-Chromebook.html') headers['Content-Disposition'] = 'attachment; filename="Cedar-Chromebook.html"';
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(INDEX_PATH).on('error', () => res.destroy()).pipe(res);
  } else if (req.method === 'GET' && /^\/download\/[a-f0-9]{56}$/.test(url.pathname)) {
    serveDownload(req, res, url.pathname.slice('/download/'.length));
  } else {
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' }); res.end('Not found');
  }
}
function pickSession() {
  // One browser by default: whoever knows the password gets the existing tabs back.
  if (CONFIG.maxSessions === 1) return sessions.values().next().value || null;
  if (sessions.size < CONFIG.maxSessions) return null;
  let oldest = null;
  for (const s of sessions.values()) if (!s.ws && (!oldest || s.createdAt < oldest.createdAt)) oldest = s;
  return oldest || 'full';
}
async function authenticate(ws, raw) {
  if (ws.authing) return;
  let msg;
  try { msg = JSON.parse(raw.toString()); } catch { msg = null; }
  if (!msg || msg.type !== 'auth') { ws.close(4401, 'Authentication required'); return; }
  ws.authing = true;
  let session = typeof msg.resume === 'string' && msg.resume.length === 64 ? sessions.get(msg.resume) || null : null;
  let resumed = !!session;
  if (!session) {
    if (typeof msg.password !== 'string' || !msg.password) {
      send(ws, { type: 'error', message: msg.resume ? 'That browser session has ended. Enter the password to start a new one.' : 'Password required.' });
      ws.close(msg.resume ? 4403 : 4401, msg.resume ? 'Session expired' : 'Authentication required'); return;
    }
    const wait = limiter.waitMs();
    if (wait > 0) {
      send(ws, { type: 'error', message: 'Too many wrong passwords. Try again in ' + Math.ceil(wait / 1000) + ' s.' });
      ws.close(4402, 'Too many attempts'); return;
    }
    if (msg.password.length > 1024 || !safeCompare(msg.password, CONFIG.password)) {
      limiter.fail();
      send(ws, { type: 'error', message: 'Incorrect browser password.' });
      ws.close(4401, 'Invalid password'); return;
    }
    limiter.ok();
    const existing = pickSession();
    if (existing === 'full') {
      send(ws, { type: 'error', message: 'All browser sessions are in use. Try again after one disconnects.' });
      ws.close(4409, 'Too many sessions'); return;
    }
    session = existing;
    resumed = !!session;
  }
  clearTimeout(ws.authTimer);
  pendingSockets.delete(ws);
  if (session) return attach(session, ws, msg, resumed);
  ws.session = 'starting';
  send(ws, { type: 'notice', message: 'Password accepted. Starting Chromium…' });
  try {
    session = await createSession(msg);
    if (ws.readyState !== 1) { void destroySession(session); return; }
    attach(session, ws, msg, false);
    await createTab(session, CONFIG.home);
  } catch (err) {
    console.error('Chromium failed to start:', String(err.message || err).split('\n')[0]);
    send(ws, { type: 'error', message: 'Remote Chromium failed to start: ' + String(err.message || err).split('\n')[0].slice(0, 200) });
    if (session) void destroySession(session, 1011, 'Browser startup failed');
    else ws.close(1011, 'Browser startup failed');
  }
}
const pendingSockets = new Set();
function startServer() {
  const { WebSocketServer } = require('ws');
  const server = http.createServer(handleHttp);
  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try { pathname = new URL(req.url, 'http://localhost').pathname; } catch {}
    if (pathname !== '/ws' || pendingSockets.size >= 12 || shuttingDown) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });
  wss.on('connection', ws => {
    ws.isAlive = true;
    ws.session = null;
    pendingSockets.add(ws);
    ws.authTimer = setTimeout(() => { if (!ws.session) ws.close(4401, 'Authentication required'); }, 12000);
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data, isBinary) => {
      ws.isAlive = true;
      const session = ws.session;
      if (!session) { if (!isBinary && data.length <= 16384) void authenticate(ws, data); else ws.close(4401, 'Authentication required'); return; }
      if (session === 'starting') return;
      if (isBinary) return uploadChunk(session, data);
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (!msg || typeof msg.type !== 'string') return;
      try { onMessage(session, msg); } catch (err) { fail(session, String(err.message || err).slice(0, 200)); }
    });
    ws.on('close', () => {
      clearTimeout(ws.authTimer);
      pendingSockets.delete(ws);
      if (ws.session && ws.session !== 'starting') detach(ws.session, ws);
    });
    ws.on('error', noop);
  });
  // Housekeeping: dead connections, expired downloads, idle pause, low-activity throttle.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }     // no pong since the last round: the link is dead
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    }
    const now = Date.now();
    for (const [key, data] of downloads) {
      if (data.expires < now) { downloads.delete(key); fs.promises.unlink(data.target).catch(noop); }
    }
  }, 20000);
  heartbeat.unref();
  const ticker = setInterval(() => {
    const now = Date.now();
    for (const session of sessions.values()) {
      const st = session.stream;
      if (!session.ws) continue;
      const idle = now - session.lastInputAt;
      if (CONFIG.idlePauseMin && idle > CONFIG.idlePauseMin * 60000 && !st.paused) pauseStream(session, 'idle');
      // A blinking text cursor repaints twice a second forever; when nobody has touched anything
      // for 20 s, such slow repaints are sent at most every 2 s.
      if (!st.idleSlow && idle > 20000 && st.mode === 'static' && st.recent.length <= 3) st.idleSlow = true;
      for (const [id, entry] of session.uploads) if (now - entry.createdAt > 10 * 60000) { session.uploads.delete(id); entry.chooser.setFiles([]).catch(noop); }
      for (const tab of session.tabs.values()) if (tab.cdp && (tab === activeTab(session) || now % 3000 < 1000)) void refreshHistory(session, tab);
      pump(session);
    }
  }, 1000);
  ticker.unref();
  server.listen(CONFIG.port, '0.0.0.0', () => {
    console.log('Cedar Remote Browser ' + VERSION + ' listening on port ' + CONFIG.port + '.');
    console.log('Password is set. Sites you visit are never written to this log.');
  });
  return { server, wss };
}
async function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  setTimeout(() => process.exit(code), 8000).unref();
  for (const session of Array.from(sessions.values())) {
    notify(session, 'The server is restarting. Reconnect in a moment.');
    await destroySession(session, 1012, 'Server restarting');
  }
  try { if (browser) await browser.close(); } catch {}
  stopEncoder();
  if (audio.pulse) { try { audio.pulse.kill('SIGTERM'); } catch {} }
  if (audio.dir) fs.rmSync(audio.dir, { recursive: true, force: true });
  process.exit(code);
}
async function main() {
  if (CONFIG.password.length < 10) {
    console.error('Set BROWSER_PASSWORD to a private password at least 10 characters long.');
    console.error('On Render: open your service → Environment → add BROWSER_PASSWORD → Save, rebuild, and deploy.');
    process.exit(1);
  }
  try { normalizeAddress(CONFIG.home); } catch (err) { console.error('HOME_URL is not usable: ' + err.message); process.exit(1); }
  if (process.env.FRAME_MS) console.log('Note: FRAME_MS is no longer used. Set MAX_FPS instead (now ' + CONFIG.maxFps + ').');
  process.on('SIGTERM', () => void shutdown(0));
  process.on('SIGINT', () => void shutdown(0));
  process.on('unhandledRejection', err => console.error('Unhandled rejection:', String((err && err.message) || err).split('\n')[0]));
  process.on('uncaughtException', err => console.error('Uncaught exception:', String((err && err.stack) || err).split('\n').slice(0, 3).join(' | ')));
  startServer();
  audioStarted = startAudio();
  await audioStarted;
  // Start Chromium now so the first connection is quick and /health shows whether it launches.
  getBrowser().then(b => console.log('Chromium ' + b.version() + ' is ready.' + (CONFIG.webgl ? '' : ' (WebGL off to save CPU)')),
    err => console.error('Chromium could not start: ' + String(err.message || err).split('\n')[0]));
}

module.exports = { VERSION, CONFIG, isBlockedIp, isLocalName, isBlockedHost, normalizeAddress, expandV6, createEgressProxy, parseUpstream, OggPacketReader, limiter, clampViewport, friendlyNavError };
if (require.main === module) void main();
