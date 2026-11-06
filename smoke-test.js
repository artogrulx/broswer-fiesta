'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');
const js = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/i);
assert(js, 'Missing embedded browser JavaScript');
new vm.Script(js[1], { filename: 'index.html inline JS' });
assert(!/<iframe\b/i.test(html), 'Iframe present');
for (const id of ['address', 'tabs', 'remote', 'bookmarks', 'serverUrl', 'serverPassword']) {
  assert(html.includes(`id="${id}"`), 'Missing UI field: ' + id);
}
const server = fs.readFileSync(__dirname + '/server.js', 'utf8');
new vm.Script(server, { filename: 'server.js' });
for (const required of ['BROWSER_PASSWORD','chromium.launch','page.screenshot','newContext','WebSocketServer','/health']) {
  assert(server.includes(required), `Missing feature: ${required}`);
}
const pkg = JSON.parse(fs.readFileSync(__dirname + '/package.json', 'utf8'));
assert.equal(pkg.dependencies.playwright, '1.64.1');
const docker = fs.readFileSync(__dirname + '/Dockerfile', 'utf8');
assert(docker.includes('v1.64.1-noble'), 'Playwright Docker version mismatch');
console.log('PASS: JavaScript syntax, single HTML interface, no iframes, required features, Docker version.');
