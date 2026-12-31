// Starting, updating and closing Huddle, with real processes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { describe, log, logTo } from '../src/log.js';
import { pidIn } from '../src/running.js';
import { settle, shellFolder, shortcut } from '../src/link.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'huddle start ')));
const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
// A separate copy of Huddle, optionally changed. The .git folder keeps it from adding icons or updating.
function copy(change = () => {}) {
  const dir = path.join(temp(), 'huddle'); fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  for (const f of ['bin', 'src', 'public', 'demo', 'web', 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  const edit = (f, a, b) => { const at = path.join(dir, f), s = fs.readFileSync(at, 'utf8'); assert.ok(s.includes(a), `${f} has ${a}`); fs.writeFileSync(at, s.replace(a, b)); };
  change(edit, dir); return dir;
}
function launch(dir, home, port, { args = [], env = {} } = {}) {
  const c = spawn(process.execPath, [path.join(dir, 'bin', 'huddle.js'), ...(port ? ['--port', String(port)] : []), ...args], { cwd: home, env: { ...process.env, HUDDLE_HOME: path.join(home, '.huddle'), HUDDLE_NO_OPEN: '1', HUDDLE_FAKE: path.join(ROOT, 'demo', 'pretend-ai.js'), HUDDLE_FAKE_SPEED: '1', ...env } });
  c.text = ''; for (const s of [c.stdout, c.stderr]) s.on('data', d => { c.text += d; });
  c.done = new Promise(r => c.on('exit', r)); c.says = async re => { for (let i = 0; i < 150 && !re.test(c.text); i++) await wait(100); assert.match(c.text, re); }; return c;
}
const call = (home, port, what, body) => fetch(`http://127.0.0.1:${port}/api/${what}`, { method: 'POST', headers: { 'x-huddle-key': fs.readFileSync(path.join(home, '.huddle', 'key'), 'utf8') }, body: body && JSON.stringify(body) }).then(r => r.json());
const read = home => fs.readFileSync(path.join(home, '.huddle', 'huddle.log'), 'utf8');
const end = async (...all) => { for (const c of all) if (c && c.exitCode === null) c.kill('SIGKILL'); await Promise.all(all.filter(Boolean).map(c => c.done)); };
const changed = edit => edit('public/index.html', '<head>', '<head><!-- another version -->');
// Like the versions from before /api/quit.
const older = edit => { changed(edit); edit('src/server.js', '({ huddle: true, version })', '({ huddle: true })'); edit('src/server.js', "'POST /api/quit'", "'POST /api/nothing'"); };

test('start: the same version opens the running one, a new version takes over from an old one', async () => {
  for (const [name, change] of [['with /api/quit', changed], ['from before it', older]]) {
    const home = temp(), port = await freePort(), here = copy(); let a, b, c;
    try {
      a = launch(copy(change), home, port); await a.says(/Huddle is running/);
      b = launch(here, home, port); await b.says(/Switching to the new version[\s\S]*Huddle is running/); await a.done;
      assert.match(b.text, new RegExp(`127\\.0\\.0\\.1:${port}/`), `${name}: same address`); assert.ok((await call(home, port, 'ping')).version);
      c = launch(here, home, port); await c.says(/already running/); assert.equal(await c.done, 0); assert.equal(b.exitCode, null);
    } finally { await end(a, b, c); }
  }
});

test('start: an older version that is working on a task is left alone', async () => {
  const home = temp(), port = await freePort(); let a, b; fs.mkdirSync(path.join(home, 'work'));
  try {
    a = launch(copy(older), home, port, { env: { HUDDLE_FAKE_SPEED: '20' } }); await a.says(/Huddle is running/);
    await call(home, port, 'check'); await call(home, port, 'connect', { id: 'claude', on: true });
    const r = await call(home, port, 'start', { task: 'Secret words', folder: path.join(home, 'work'), options: { mode: 'solo', solo: 'claude' } }); assert.ok(r.id, r.error);
    b = launch(copy(), home, port); await b.says(/still working on a task/); assert.equal(await b.done, 0); assert.equal(a.exitCode, null);
  } finally { await end(a, b); }
});

test('start: another app on the port, even one that answers everything, does not stop Huddle', async () => {
  const home = temp(), other = http.createServer((q, r) => r.end('{"ok":true}')); await new Promise(r => other.listen(0, '127.0.0.1', r)); const { port } = other.address(); let a;
  try { a = launch(copy(), home, port); await a.says(/Huddle is running/); assert.ok(!a.text.includes(`:${port}/`)); assert.match(read(home), /can't be used \(EADDRINUSE\)/); }
  finally { other.close(); other.closeAllConnections(); await end(a); }
});

test('start: a port Windows keeps for itself (EACCES) is skipped', async () => {
  const { serve } = await import('../src/server.js'), real = net.Server.prototype.listen, home = temp(); let first = true, s;
  net.Server.prototype.listen = function (...a) { if (first && a[0] !== 0) { first = false; process.nextTick(() => this.emit('error', Object.assign(new Error('no'), { code: 'EACCES' }))); return this; } return real.apply(this, a); };
  try { s = await serve({ home, folder: home }); assert.match(s.url, /:\d+\//); } finally { net.Server.prototype.listen = real; s?.stop(); }
});

test('start: an unexpected problem is logged and Huddle stays open', async () => {
  const home = temp(), port = await freePort(); let a;
  const dir = copy(edit => edit('src/server.js', "'POST /api/ping': async () =>", "'POST /api/break': async () => { setTimeout(() => { throw new Error('broke \"my private task\"'); }); Promise.reject(new Error('also broke')); return {}; },\n    'POST /api/ping': async () =>"));
  try {
    a = launch(dir, home, port); await a.says(/Huddle is running/); await call(home, port, 'break'); await wait(300);
    assert.equal((await call(home, port, 'ping')).huddle, true); const text = read(home);
    assert.match(text, /running: version \w+/); assert.match(text, /problem: Error: broke/); assert.match(text, /also broke/); assert.doesNotMatch(text, /private task/); assert.ok(!text.includes(fs.readFileSync(path.join(home, '.huddle', 'key'), 'utf8')));
  } finally { await end(a); }
});

test('start: a copy with missing files says so in the window, in a file and in the log', async () => {
  const home = temp(), ok = path.join(home, '.huddle', 'app', 'ok'); fs.mkdirSync(path.dirname(ok), { recursive: true }); fs.writeFileSync(ok, '');
  const a = launch(copy((e, dir) => fs.rmSync(path.join(dir, 'src', 'engine.js'))), home, await freePort());
  assert.equal(await a.done, 1); assert.match(a.text, /Huddle couldn't start\./); assert.match(fs.readFileSync(path.join(home, '.huddle', 'problem.txt'), 'utf8'), /engine\.js/); assert.match(read(home), /could not start: ERR_MODULE_NOT_FOUND/); assert.ok(!fs.existsSync(ok), 'the next start downloads a fresh copy');
  const b = launch(copy((e, dir) => fs.rmSync(path.join(dir, 'src'), { recursive: true })), home, await freePort()); assert.equal(await b.done, 1); assert.match(b.text, /files are missing/);
});

test('start: when the usual folder is Huddle\'s own code, it works in Huddle Projects', async () => {
  for (const [name, to] of [['huddle-ai', 'Huddle Projects'], ['mine', 'Huddle']]) {
    const home = temp(), port = await freePort(), folder = path.join(home, 'Huddle'); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name })); let a;
    try { a = launch(copy(), home, port, { args: ['--folder', folder], env: { HOME: home, USERPROFILE: home } }); await a.says(/Huddle is running/); assert.equal((await call(home, port, 'folders', {})).at, path.join(home, to)); } finally { await end(a); }
  }
});

test('download: only a whole one replaces the copy you have', async () => {
  const home = temp(), pkg = d => path.join(home, d, 'node_modules', 'huddle-ai', 'bin'); fs.mkdirSync(pkg('app'), { recursive: true }); fs.writeFileSync(path.join(pkg('app'), 'huddle.js'), 'old');
  fs.mkdirSync(pkg('new'), { recursive: true }); fs.writeFileSync(path.join(pkg('new'), 'huddle.js'), 'new');
  await assert.rejects(settle(home), /not complete/); assert.equal(fs.readFileSync(path.join(pkg('app'), 'huddle.js'), 'utf8'), 'old');
  fs.writeFileSync(path.join(home, 'new', 'node_modules', '.package-lock.json'), '{}'); await settle(home);
  assert.equal(fs.readFileSync(path.join(pkg('app'), 'huddle.js'), 'utf8'), 'new'); assert.ok(fs.existsSync(path.join(home, 'app', 'ok'))); assert.deepEqual(fs.readdirSync(home), ['app']);
});

test('Windows: finds the Desktop, writes the icon, and reads who uses a port', () => {
  const hex = s => [...Buffer.from(`${s}\0`, 'utf16le')].map(b => b.toString(16).padStart(2, '0')).join(',').replace(/^(.{60}),/, '$1,\\\r\n  ');
  const text = `Windows Registry Editor Version 5.00\r\n\r\n"Programs"="C:\\\\Menu"\r\n"Desktop"=hex(2):${hex('%userprofile%\\OneDrive\\Área')}\r\n`;
  assert.equal(shellFolder(text, 'Desktop', { USERPROFILE: 'C:\\Users\\Ana B' }), 'C:\\Users\\Ana B\\OneDrive\\Área'); assert.equal(shellFolder(text, 'Programs'), 'C:\\Menu'); assert.equal(shellFolder(text, 'Nope'), '');
  assert.match(shortcut('C:\\a\\huddle.ico').toString(), /^\[InternetShortcut\]\r\nURL=huddle:\/\/open\r\nIconFile=C:\\a\\huddle\.ico\r\n/); assert.deepEqual([...shortcut('C:\\é').subarray(0, 2)], [0xff, 0xfe]);
  const out = '  TCP    0.0.0.0:135      0.0.0.0:0   LISTENING   900\r\n  TCP    127.0.0.1:4180   127.0.0.1:5000   ESTABLISHED   7\r\n  TCP    127.0.0.1:4180   0.0.0.0:0   ABHÖREN   4321\r\n'; assert.equal(pidIn(out, '4180'), 4321); assert.equal(pidIn(out, '41'), 0);
});

test('log: stays small and never holds a key', () => {
  const home = temp(); logTo(home); for (let i = 0; i < 400; i++) log(`${i} ${'x'.repeat(400)}`); log('a'.repeat(48));
  const f = path.join(home, 'huddle.log'); assert.ok(fs.statSync(f).size < 80 * 1024); assert.match(fs.readFileSync(f, 'utf8'), /\(key\)\n$/); assert.ok(!/task/.test(describe(new Error('Unexpected "my task'))));
});
