'use strict';
// Unit and integration tests for the security-relevant pieces of server.js.
//   node test/unit.js
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
process.env.BROWSER_PASSWORD = process.env.BROWSER_PASSWORD || 'unit-test-password';
const S = require('../server.js');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  PASS ' + name); }
  catch (err) { failed++; console.log('  FAIL ' + name + ' — ' + String(err && err.message || err).split('\n')[0]); }
}
function listen(server) { return new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port))); }
function connectVia(proxyPort, target) {
  // Send a CONNECT through the proxy; resolve with the status code (and the socket when 200).
  return new Promise((resolve, reject) => {
    const s = net.connect(proxyPort, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let buf = '';
    s.on('data', d => {
      buf += d.toString('latin1');
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      s.removeAllListeners('data');
      resolve({ status: Number(buf.slice(9, 12)), socket: s, rest: buf.slice(end + 4) });
    });
    s.on('error', reject);
    setTimeout(() => reject(new Error('timeout')), 8000);
  });
}
function getVia(proxyPort, url) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: proxyPort, method: 'GET', path: url, headers: { host: new URL(url).host } }, res => {
      let body = ''; res.on('data', d => { body += d; }); res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject); req.end();
  });
}

(async () => {
  console.log('Address rules');
  await test('private, loopback, link-local and special IPs are blocked', () => {
    for (const ip of ['127.0.0.1', '127.8.9.10', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
      '198.18.0.1', '192.0.0.8', '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', '2001:db8::1', '[::1]'])
      assert.equal(S.isBlockedIp(ip), true, ip);
  });
  await test('public IPs are allowed', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '93.184.216.34', '2606:4700:4700::1111', '2a00:1450:4001:80b::200e', '::ffff:8.8.8.8'])
      assert.equal(S.isBlockedIp(ip), false, ip);
  });
  await test('internal host names are blocked, public names allowed', () => {
    for (const h of ['localhost', 'foo.localhost', 'printer.local', 'my-service', 'metadata.google.internal', 'router.lan', 'nas.home.arpa', 'LOCALHOST.']) assert.equal(S.isLocalName(h), true, h);
    for (const h of ['example.com', 'www.tiktok.com', 'onrender.com', 'a.b.c.d.example']) assert.equal(S.isLocalName(h), false, h);
  });
  await test('typed addresses are normalised or refused', () => {
    assert.equal(S.normalizeAddress('example.com'), 'https://example.com/');
    assert.equal(S.normalizeAddress('example.com/path?q=1'), 'https://example.com/path?q=1');
    assert.equal(S.normalizeAddress('  https://www.tiktok.com/@user  '), 'https://www.tiktok.com/@user');
    assert.match(S.normalizeAddress('funny cat videos'), /^https:\/\/www\.google\.com\/search\?q=funny%20cat%20videos$/);
    assert.match(S.normalizeAddress('tiktok'), /google\.com\/search\?q=tiktok/);
    for (const bad of ['http://127.0.0.1/', 'localhost:3000', 'http://localhost', 'https://[::1]/', 'https://2130706433/', 'https://0x7f.1/', 'http://169.254.169.254/latest',
      'http://10.0.0.1:8080', 'http://my-db:5432', 'file:///etc/passwd', 'javascript:alert(1)', 'chrome://settings', 'view-source:https://example.com', 'https://user:pw@example.com/', 'data:text/html,hi', ''])
      assert.throws(() => S.normalizeAddress(bad), undefined, bad);
  });

  console.log('Outbound filter (SSRF / DNS rebinding)');
  const fakeDns = { 'rebind.test': ['127.0.0.1'], 'mixed.test': ['10.0.0.5', '203.0.113.9'], 'v6local.test': ['::1'], 'public.test': ['203.0.113.10'] };
  const lookup = async host => { if (!fakeDns[host]) { const e = new Error('ENOTFOUND'); e.code = 'ENOTFOUND'; throw e; } return fakeDns[host].map(address => ({ address, family: net.isIP(address) })); };
  const echo = net.createServer(s => s.pipe(s));
  const echoPort = await listen(echo);
  const web = http.createServer((q, r) => { r.end('INTERNAL-SECRET'); });
  const webPort = await listen(web);
  const strict = S.createEgressProxy({ allowPrivate: false, lookup });
  const strictPort = await strict.listen();
  await test('CONNECT to loopback / private / metadata IPs is refused', async () => {
    for (const t of [`127.0.0.1:${echoPort}`, `[::1]:${echoPort}`, '169.254.169.254:80', '10.0.0.1:443', '192.168.1.1:443'])
      assert.equal((await connectVia(strictPort, t)).status, 403, t);
  });
  await test('a public-looking name that resolves to 127.0.0.1 is refused (DNS rebinding)', async () => {
    assert.equal((await connectVia(strictPort, `rebind.test:${echoPort}`)).status, 403);
    assert.equal((await connectVia(strictPort, `v6local.test:${echoPort}`)).status, 403);
    await assert.rejects(strict.route('rebind.test'), e => e.blocked === true);
  });
  await test('only the public addresses of a mixed answer are used', async () => {
    assert.deepEqual(await strict.route('mixed.test'), { ips: ['203.0.113.9'] });
  });
  await test('internal names (localhost, single-label service names) are refused', async () => {
    for (const t of [`localhost:${echoPort}`, 'my-database:5432', 'metadata.google.internal:80'])
      assert.equal((await connectVia(strictPort, t)).status, 403, t);
  });
  await test('plain http:// requests to private addresses are refused', async () => {
    const r = await getVia(strictPort, `http://127.0.0.1:${webPort}/`);
    assert.equal(r.status, 403);
    assert.ok(!r.body.includes('INTERNAL-SECRET'));
  });
  await test('unknown names fail cleanly (502, not a crash)', async () => {
    assert.equal((await connectVia(strictPort, 'nope.invalid:443')).status, 502);
  });
  const loose = S.createEgressProxy({ allowPrivate: true, lookup });
  const loosePort = await loose.listen();
  await test('tunnels carry data when the destination is allowed', async () => {
    const r = await connectVia(loosePort, `127.0.0.1:${echoPort}`);
    assert.equal(r.status, 200);
    const reply = await new Promise(res => { r.socket.once('data', d => res(d.toString())); r.socket.write('ping-123'); });
    assert.equal(reply, 'ping-123');
    r.socket.destroy();
    const g = await getVia(loosePort, `http://127.0.0.1:${webPort}/x`);
    assert.equal(g.status, 200); assert.equal(g.body, 'INTERNAL-SECRET');
  });
  await test('with an upstream proxy, public names go upstream but private ones are still refused', async () => {
    const up = S.createEgressProxy({ allowPrivate: false, lookup, upstream: { host: '127.0.0.1', port: 9, auth: '' } });
    assert.deepEqual(await up.route('public.test'), { upstream: true });
    assert.deepEqual(await up.route('203.0.113.7'), { upstream: true });
    await assert.rejects(up.route('127.0.0.1'), e => e.blocked === true);
    await assert.rejects(up.route('localhost'), e => e.blocked === true);
  });
  await test('BROWSER_PROXY parsing', () => {
    assert.deepEqual(S.parseUpstream('http://127.0.0.1:3128'), { host: '127.0.0.1', port: 3128, auth: '' });
    assert.equal(S.parseUpstream('http://u:p%40ss@proxy.example:8080').auth, 'Basic ' + Buffer.from('u:p@ss').toString('base64'));
    assert.throws(() => S.parseUpstream('socks5://x:1080'));
  });

  console.log('Chromium uses the filter for loopback too');
  await test('a page cannot load http://127.0.0.1 / http://localhost through the filtered browser', async () => {
    let chromium;
    try { ({ chromium } = require('playwright')); } catch { console.log('    (playwright missing, skipped)'); return; }
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, proxy: { server: 'http://127.0.0.1:' + strictPort } });
    try {
      const page = await browser.newPage();
      for (const url of [`http://127.0.0.1:${webPort}/`, `http://localhost:${webPort}/`]) {
        let text = '';
        try { await page.goto(url, { timeout: 8000 }); text = await page.textContent('body'); } catch (e) { text = String(e.message); }
        assert.ok(!text.includes('INTERNAL-SECRET'), url + ' leaked: ' + text.slice(0, 80));
      }
      // And a page cannot fetch it from script either.
      const leaked = await page.evaluate(async u => { try { return await (await fetch(u)).text(); } catch (e) { return 'blocked: ' + e.message; } }, `http://127.0.0.1:${webPort}/`);
      assert.ok(!leaked.includes('INTERNAL-SECRET'), 'fetch leaked');
    } finally { await browser.close(); }
  });

  console.log('Audio packet parser');
  await test('Ogg Opus stream from ffmpeg splits into the right packets', () => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-ac', '2', '-c:a', 'libopus', '-frame_duration', '20', '-f', 'ogg', 'pipe:1'], { maxBuffer: 1 << 24 });
    if (r.error) { console.log('    (ffmpeg missing, skipped)'); return; }
    const all = []; const reader = new S.OggPacketReader(p => all.push(p));
    // Feed in awkward chunk sizes to exercise reassembly across reads.
    let at = 0, step = 1;
    while (at < r.stdout.length) { reader.push(r.stdout.subarray(at, at + step)); at += step; step = (step * 7 + 3) % 997 + 1; }
    assert.equal(all[0].toString('latin1', 0, 8), 'OpusHead');
    assert.equal(all[1].toString('latin1', 0, 8), 'OpusTags');
    const audioPackets = all.length - 2;
    assert.ok(audioPackets >= 49 && audioPackets <= 52, 'packets: ' + audioPackets);
    assert.ok(all.slice(2).every(p => p.length > 0 && p.length < 1500));
  });
  await test('parser recovers from garbage between pages', () => {
    const page = (payload) => {                                  // a minimal single-segment Ogg page
      const h = Buffer.alloc(27 + 1); h.write('OggS', 0, 'latin1'); h[26] = 1; h[27] = payload.length; return Buffer.concat([h, payload]);
    };
    const got = []; const reader = new S.OggPacketReader(p => got.push(p.toString()));
    reader.push(Buffer.concat([page(Buffer.from('one')), Buffer.from('junk!!'), page(Buffer.from('two'))]));
    assert.deepEqual(got, ['one', 'two']);
  });

  console.log('Password brake');
  await test('five free attempts, then waits double up to 5 minutes; success resets', () => {
    const L = S.limiter; const t = 1_000_000;
    L.ok();
    for (let i = 0; i < 5; i++) { assert.equal(L.waitMs(t), 0); L.fail(t); }
    assert.equal(L.waitMs(t), 1000);
    L.fail(t); assert.equal(L.waitMs(t), 2000);
    for (let i = 0; i < 20; i++) L.fail(t);
    assert.equal(L.waitMs(t), 300000);
    assert.equal(L.waitMs(t + 31 * 60000), 0, 'forgets after 30 minutes');
    L.fail(t); L.ok(); assert.equal(L.waitMs(t), 0);
  });
  await test('viewport sizes are clamped and even', () => {
    assert.deepEqual(S.clampViewport({ width: 5000, height: 10 }, { width: 1280, height: 720 }), { width: 1920, height: 240 });
    assert.deepEqual(S.clampViewport({ width: 1365, height: 561 }, { width: 1280, height: 720 }), { width: 1364, height: 560 });
    assert.deepEqual(S.clampViewport({ width: 'x' }, { width: 1280, height: 720 }), { width: 1280, height: 720 });
  });

  await strict.close(); await loose.close(); echo.close(); web.close();
  console.log(`\n${passed}/${passed + failed} unit checks passed.`);
  process.exit(failed ? 1 : 0);
})();
