'use strict';
// Quick offline checks (no browser needed): node smoke-test.js
const fs = require('node:fs');
const assert = require('node:assert/strict');
const read = f => fs.readFileSync(f, 'utf8');
const server = read('server.js');
const html = read('index.html');
const pkg = JSON.parse(read('package.json'));
const docker = read('Dockerfile');
const render = read('render.yaml');

// The Chromebook viewer: one self-contained file, no iframe, never fetches websites itself.
assert.equal(html, read('Cedar-Chromebook.html'), 'index.html and Cedar-Chromebook.html must be identical');
assert.ok(!/<\s*iframe\b/i.test(html), 'no <iframe>');
assert.ok(!/<\s*(embed|object|frame)\b/i.test(html), 'no embed/object/frame');
assert.ok(!/\bfetch\s*\(/.test(html) && !/XMLHttpRequest/.test(html), 'viewer must not fetch() anything');
assert.ok(!/<script[^>]+\bsrc=/i.test(html) && !/<link[^>]+stylesheet/i.test(html), 'no external scripts or stylesheets');
assert.ok(!/(src|href)\s*=\s*["']https?:/i.test(html), 'no external resources');
assert.match(html, /new WebSocket\(/);
assert.match(html, /createImageBitmap/);
assert.match(html, /<canvas id="remote"/);
const inline = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(inline, 'inline script present');
new Function(inline[1]);                                  // syntax check of the viewer code

// Server structure.
assert.match(server, /Page\.startScreencast/);
assert.match(server, /safeCompare\(msg\.password, CONFIG\.password\)/);
assert.match(server, /home: process\.env\.HOME_URL \|\| 'https:\/\/www\.tiktok\.com\/'/);
assert.match(server, /--disable-3d-apis/);

// Deployment files agree with each other.
const pw = pkg.dependencies.playwright;
assert.match(pw, /^\d+\.\d+\.\d+$/, 'pin playwright exactly');
assert.ok(docker.includes('mcr.microsoft.com/playwright:v' + pw + '-noble'), 'Dockerfile image must match playwright ' + pw);
const lock = JSON.parse(read('package-lock.json'));
assert.equal(lock.packages['node_modules/playwright'].version, pw, 'package-lock.json must match package.json');
assert.match(render, /key: BROWSER_PASSWORD\s+sync: false/);
assert.match(render, /healthCheckPath: \/health/);

// No secrets in the repository.
for (const f of ['server.js', 'index.html', 'Dockerfile', 'render.yaml', 'README.md']) {
  if (!fs.existsSync(f)) continue;
  assert.ok(!/BROWSER_PASSWORD\s*[:=]\s*['"]?[A-Za-z0-9!@#$%^&*]{10,}/.test(read(f).replace(/choose-a-long-unique-password|your-own-long-password/g, '')), 'no password in ' + f);
}
console.log('Cedar ' + pkg.version + ' source checks OK');
