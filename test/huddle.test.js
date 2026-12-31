import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.HUDDLE_FAKE = path.join(ROOT, 'demo', 'pretend-ai.js');
process.env.HUDDLE_FAKE_SPEED = '0.03';
const { Run, readOptions } = await import('../src/engine.js');
const { Workspace } = await import('../src/workspace.js');
const { Usage } = await import('../src/usage.js');
const { PROVIDERS, isLimit, isLogin } = await import('../src/providers.js');
const { readJson } = await import('../src/prompts.js');
const { Config } = await import('../src/config.js');
const { serve } = await import('../src/server.js');

const FOUR = ['claude', 'codex', 'gemini', 'grok'];
const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'huddle test ')));
function make(options, task = 'Build a study timer') {
  const home = temp(), folder = path.join(home, 'project'); fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'README.md'), '# My project\n'); fs.writeFileSync(path.join(folder, '.env'), 'SECRET=1');
  return { folder, home, run: new Run({ task, folder, home, usage: new Usage(home), options: readOptions(options, FOUR) }) };
}
const works = run => run.nodes.filter(n => n.kind === 'work');

test('auto: plans, works together, then adds a helper', async () => {
  const { run, folder, home } = make({ mode: 'auto', maxHelpers: 6, verify: true });
  await run.go();
  assert.equal(run.state.status, 'ready', run.state.error);
  assert.equal(works(run).length, 5);
  assert.equal(works(run).filter(n => n.round === 2).length, 1);
  assert.ok(run.notes.length >= 2, 'notes were shared');
  assert.deepEqual(fs.readdirSync(folder).sort(), ['.env', 'README.md'], 'project untouched before Apply');
  assert.ok(!fs.existsSync(path.join(run.ws.main, '.env')), 'secrets are not copied');
  assert.ok((await run.apply()).ok);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['.env', 'README.md', 'index.html', 'style.css', 'test.html', 'timer.js']);
  assert.ok((await run.undo()).ok);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['.env', 'README.md']);
  const u = new Usage(home).summary(run.id);
  assert.deepEqual(Object.keys(u.run).sort(), ['claude', 'codex', 'gemini', 'grok']);
  assert.ok(u.run.claude.cost > 0); assert.equal(u.run.codex.cost, null);
});

test('auto: uses just one for a small task', async () => {
  const { run } = make({ mode: 'auto' }, 'Add one line to the readme');
  await run.go();
  assert.equal(works(run).length, 1);
  assert.ok(!run.nodes.some(n => n.kind === 'check'));
});

test('solo: one AI, no planning', async () => {
  const { run } = make({ mode: 'solo', solo: 'gemini' });
  await run.go();
  assert.deepEqual(run.nodes.map(n => n.ai), ['gemini']);
  assert.equal(run.state.status, 'ready');
});

test('team: every seat works, with the chosen model', async () => {
  const { run } = make({ mode: 'team', ais: { claude: { count: 3, model: 'opus' }, codex: { count: 2 }, gemini: { on: false } } });
  await run.go();
  const who = new Set(works(run).map(n => n.who));
  for (const s of ['Claude 1', 'Claude 2', 'Claude 3', 'ChatGPT 1', 'ChatGPT 2', 'Grok']) assert.ok(who.has(s), `${s} worked`);
  assert.ok(works(run).filter(n => n.ai === 'claude').every(n => n.model === 'opus'));
  assert.ok(!works(run).some(n => n.ai === 'gemini'));
});

test('helpers really run at the same time', async () => {
  const { run } = make({ mode: 'team' });
  await run.go();
  const first = works(run).filter(n => n.round === 1);
  assert.equal(first.length, 4);
  assert.ok(Math.max(...first.map(n => n.started)) < Math.min(...first.map(n => n.ended)));
});

test('another AI takes over at a usage limit', async () => {
  process.env.HUDDLE_FAKE_LIMIT = 'claude';
  try {
    const { run } = make({ mode: 'auto' });
    await run.go();
    assert.equal(run.state.status, 'ready', run.state.error);
    assert.ok(run.out.claude); assert.ok(works(run).every(n => n.ai !== 'claude'));
  } finally { delete process.env.HUDDLE_FAKE_LIMIT; }
});

test('all AIs out of usage fails with the reason', async () => {
  process.env.HUDDLE_FAKE_LIMIT = 'claude,codex,gemini,grok';
  try { const { run } = make({}); await run.go(); assert.equal(run.state.status, 'failed'); assert.match(run.state.error, /usage limit/); }
  finally { delete process.env.HUDDLE_FAKE_LIMIT; }
});

test('stop ends the run and the helpers', async () => {
  process.env.HUDDLE_FAKE_SPEED = '1';
  try {
    const { run } = make({ mode: 'solo', solo: 'claude' }); const t = Date.now();
    run.on('change', () => { if (run.nodes[0]?.says.length) run.stop(); });
    await run.go();
    assert.equal(run.state.status, 'stopped'); assert.ok(Date.now() - t < 4500);
  } finally { process.env.HUDDLE_FAKE_SPEED = '0.03'; }
});

test('clashing edits are combined, and a failed fix leaves the result clean', async () => {
  const home = temp(), folder = path.join(home, 'p'); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'a.txt'), 'one\n');
  const ws = new Workspace(folder, path.join(home, 'w')); await ws.create();
  const [a, b, c] = [await ws.branch('a'), await ws.branch('b'), await ws.branch('c')];
  fs.writeFileSync(path.join(a, 'a.txt'), 'from a\n'); fs.writeFileSync(path.join(b, 'a.txt'), 'from b\n'); fs.writeFileSync(path.join(c, 'a.txt'), 'from c\n');
  assert.equal((await ws.join(a, 'a', assert.fail)).conflict, false);
  assert.equal((await ws.join(b, 'b', async files => { assert.deepEqual(files, ['a.txt']); fs.writeFileSync(path.join(ws.main, 'a.txt'), 'both\n'); })).conflict, true);
  await assert.rejects(ws.join(c, 'c', async () => {}), /clashing edits/);
  assert.equal(fs.readFileSync(path.join(ws.main, 'a.txt'), 'utf8'), 'both\n');
});

test('Apply never overwrites your own edits or leaves the folder', async () => {
  const home = temp(), folder = path.join(home, 'p'), away = path.join(home, 'away'); fs.mkdirSync(folder); fs.mkdirSync(away);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'one\r\n'); fs.writeFileSync(path.join(folder, 'gone.txt'), 'x');
  const ws = new Workspace(folder, path.join(home, 'w')); await ws.create();
  const d = await ws.branch('a');
  fs.writeFileSync(path.join(d, 'a.txt'), 'two\r\n'); fs.unlinkSync(path.join(d, 'gone.txt')); fs.mkdirSync(path.join(d, 'out')); fs.writeFileSync(path.join(d, 'out', 'x.txt'), 'x');
  await ws.join(d, 'a', assert.fail);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'mine\r\n');
  assert.deepEqual((await ws.apply()).clash, ['a.txt']);
  assert.equal(fs.readFileSync(path.join(folder, 'a.txt'), 'utf8'), 'mine\r\n'); assert.ok(fs.existsSync(path.join(folder, 'gone.txt')));
  fs.writeFileSync(path.join(folder, 'a.txt'), 'one\r\n');
  if (process.platform !== 'win32') fs.symlinkSync(away, path.join(folder, 'out'));
  const r = await ws.apply(); assert.ok(r.ok);
  assert.equal(fs.readFileSync(path.join(folder, 'a.txt'), 'utf8'), 'two\r\n', 'Windows line endings kept');
  assert.ok(!fs.existsSync(path.join(folder, 'gone.txt'))); assert.deepEqual(fs.readdirSync(away), []);
});

test('works in a folder that is already a git repo, without touching its history', async () => {
  const { execFileSync } = await import('node:child_process');
  const { run, folder } = make({ mode: 'solo', solo: 'codex' });
  execFileSync('git', ['init', '-q'], { cwd: folder });
  await run.go(); assert.equal(run.state.status, 'ready', run.state.error); await run.apply();
  assert.equal(execFileSync('git', ['worktree', 'list'], { cwd: folder, encoding: 'utf8' }).trim().split('\n').length, 1);
});

test('settings are checked', () => {
  assert.throws(() => readOptions({ ais: { claude: { model: 'x & calc' } } }, FOUR), /valid model/);
  assert.throws(() => readOptions({}, []), /Connect at least one AI/); assert.throws(() => readOptions({ ais: { claude: { on: false } } }, ['claude']), /Switch on at least one AI/);
  assert.equal(readOptions({ maxHelpers: 999 }, FOUR).maxHelpers, 16);
  assert.ok(!PROVIDERS.claude.args({ access: 'edit' }).join(' ').includes('Bash'));
  assert.throws(() => new Run({ task: 'x', folder: os.homedir(), options: readOptions({}, FOUR), home: temp() }), /home folder/);
});

test('reads plans and errors out of messy replies', () => {
  assert.equal(readJson('Sure {not json} ```json\n{"tasks":[{"a":"}"}],"n":{"tasks":1}}\n``` ok', 'tasks').tasks.length, 1);
  assert.equal(readJson('nothing', 'tasks'), null);
  assert.ok(isLimit('Error 429: Too Many Requests')); assert.ok(isLogin('Not logged in')); assert.ok(!isLimit('File not found'));
});

test('the dashboard refuses other sites and missing keys', async () => {
  const home = temp(), s = await serve({ home, folder: home, port: 0 });
  const port = s.server.address().port;
  const ask = headers => new Promise(r => { const q = http.request({ host: '127.0.0.1', port, path: '/api/stop', method: 'POST', headers }, x => { x.resume(); r(x.statusCode); }); q.end(); });
  assert.equal(await ask({}), 401);
  assert.equal(await ask({ 'x-huddle-key': s.key }), 200);
  assert.equal(await ask({ 'x-huddle-key': s.key, host: 'evil.test' }), 403);
  assert.equal(await ask({ 'x-huddle-key': s.key, origin: 'https://evil.test' }), 403);
  const get = p => fetch(`http://127.0.0.1:${port}${p}`).then(r => r.status);
  for (const p of ['/', '/app.js', '/style.css', '/onest.woff2', '/logo.svg', '/logos/claude.svg']) assert.equal(await get(p), 200, p);
  assert.equal(await get('/logos/../../package.json'), 401); assert.equal(await get('/logos/%2e%2e%2f%2e%2e%2fpackage.json'), 401);
  assert.equal(await ask({ 'x-huddle-key': s.key, host: `localhost:${port}` }), 403);
  const plain = (path, host) => new Promise((ok, no) => { http.get({ host: '127.0.0.1', port, path, headers: { host } }, x => { x.resume(); ok(x); }).on('error', no); });
  const typed = await plain('/', `localhost:${port}`); assert.equal(typed.statusCode, 302); assert.equal(typed.headers.location, `http://127.0.0.1:${port}/`);
  assert.equal((await plain('//', `127.0.0.1:${port}`)).statusCode, 401); assert.equal(await get('/'), 200, 'still running after a broken address');
  s.stop();
});

test('many open tabs: only the newest three hold a connection, so the next one always loads', async () => {
  const home = temp(), s = await serve({ home, folder: home, port: 0 }), at = `http://127.0.0.1:${s.server.address().port}`, tabs = [];
  for (let i = 0; i < 5; i++) tabs.push((await fetch(`${at}/api/live`, { headers: { 'x-huddle-key': s.key } })).body.getReader());
  for (const r of tabs.slice(0, 2)) { let text = ''; for (;;) { const { value, done } = await r.read(); if (done) break; text += new TextDecoder().decode(value); } assert.match(text, /\{"rest":true\}\n\n$/); }
  const first = await tabs[4].read(); assert.ok(!first.done); s.stop();
});

test('folders: a missing one says so, and the home folder says why it cannot be used', async () => {
  const home = temp(), gone = path.join(home, 'gone'), s = await serve({ home, folder: gone, port: 0 });
  const ask = at => fetch(`http://127.0.0.1:${s.server.address().port}/api/folders`, { method: 'POST', headers: { 'x-huddle-key': s.key }, body: JSON.stringify({ at }) }).then(r => r.json());
  assert.equal((await ask(gone)).error, `There is no folder at ${gone}`);
  const start = await ask(''); assert.equal(start.at, os.homedir()); assert.match(start.no, /not your whole home folder/);
  assert.equal((await ask(home)).no, ''); s.stop();
});

test('stop works while a folder is still being copied', async () => {
  const { run } = make({ mode: 'solo', solo: 'claude' }); const done = run.go(); run.stop(); await done;
  assert.equal(run.state.status, 'stopped'); assert.equal(run.state.error, ''); assert.equal(run.nodes.length, 0);
});

test('works with however many AIs are connected: one, two or six', async () => {
  const home = temp(), script = path.join(home, 'my ai.mjs'), c = new Config(home);
  fs.writeFileSync(script, "import fs from 'node:fs'; const p = fs.readFileSync(process.argv[2] || 0, 'utf8'); fs.writeFileSync(`made-${process.pid}.txt`, 'hi'); console.log('Read ' + p.length + ' characters');");
  const extra = [c.add({ name: 'My model', command: `"${script}"` }), c.add({ name: 'Local one', command: `"${script}" {prompt_file}` })];
  try {
    assert.deepEqual(new Set(extra), new Set(['my-my-model', 'my-local-one']));
    for (const ready of [['gemini'], ['codex', 'grok'], ['claude', 'codex', 'gemini', 'grok', ...extra]]) {
      const { run } = make({ mode: 'team' }); run.o = readOptions({ mode: 'team' }, ready);
      await run.go();
      assert.equal(run.state.status, 'ready', run.state.error);
      assert.deepEqual([...new Set(works(run).map(n => n.ai))].sort(), [...ready].sort());
      assert.ok(works(run).every(n => n.status === 'done'));
    }
    assert.throws(() => c.add({ name: 'My model', command: 'x' }), /already/);
  } finally { extra.forEach(id => c.remove(id)); }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'ais.json'))).custom, []);
});

test('OpenCode output is read, step by step', () => {
  const s = { usage: [], say() {}, model: 'x/y' };
  for (const e of [{ type: 'text', part: { text: 'hi' } }, ...[1, 2].map(() => ({ type: 'step_finish', part: { tokens: { input: 10, output: 5, reasoning: 1, cache: { read: 20, write: 0 } }, cost: 0.01 } }))]) PROVIDERS.opencode.parse(e, s);
  assert.deepEqual(s.usage[0], { model: 'x/y', input: 60, cached: 40, output: 12, cost: 0.02 }); assert.ok(s.done);
});

test('Gemini through Antigravity: input, output and errors', () => {
  const g = PROVIDERS.gemini, s = { usage: [], say() {}, model: '' };
  assert.deepEqual(JSON.parse(g.input('a\n"b"')), { event: 'user', message: { content: 'a\n"b"' } });
  for (const e of [{ event: 'init', init: {} }, { event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'he' } }, { event: 'result', result: { status: 'SUCCESS', response: 'hello', usage: { input_tokens: 9, output_tokens: 2, thinking_tokens: 1, cache_read_tokens: 4 } } }]) g.parse(e, s);
  assert.equal(s.text, 'hello'); assert.deepEqual([s.usage[0].input, s.usage[0].cached, s.usage[0].output], [9, 4, 3]);
  const bad = { usage: [], say() {} }; g.parse({ event: 'result', result: { status: 'ERROR', error: 'quota exceeded' } }, bad); assert.ok(isLimit(bad.error));
  assert.ok(!g.args({ access: 'edit' }).join(' ').includes('dangerously'));
});

test('plans are used, not keys left in the environment', async () => {
  const { planEnv } = await import('../src/providers.js');
  process.env.ANTHROPIC_API_KEY = 'x'; process.env.OPENAI_API_KEY = 'x';
  try { const e = planEnv(); assert.ok(!('ANTHROPIC_API_KEY' in e) && !('OPENAI_API_KEY' in e)); assert.ok(Object.keys(e).some(k => k.toUpperCase() === 'PATH')); } finally { delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENAI_API_KEY; }
});

test('the sign-in window runs, even with awkward folder names', async () => {
  const { loginScript } = await import('../src/setup.js'), { execFileSync } = await import('node:child_process');
  const win = process.platform === 'win32', dir = path.join(temp(), "it's 100% ok"); fs.mkdirSync(dir);
  const bin = path.join(dir, win ? 'ai.cmd' : 'ai'), file = path.join(dir, win ? 'go.cmd' : 'go.command');
  fs.writeFileSync(bin, win ? '@echo got %*\r\n' : '#!/bin/bash\necho got "$@"\n', { mode: 0o755 }); fs.writeFileSync(file, loginScript('Claude', bin, ['auth', 'login']), { mode: 0o755 });
  const out = win ? execFileSync('cmd.exe', ['/d', '/s', '/c', `""${file}""`], { input: '\r\n', encoding: 'utf8', windowsVerbatimArguments: true }) : execFileSync(file, { input: '\n', encoding: 'utf8' });
  assert.match(out, /got auth login/);
});

test('the token saver reaches every AI, and can be turned off', () => {
  const rules = '/x y/_huddle/rules.md', a = (id, access, r = rules) => PROVIDERS[id].args({ access, rules: r }).join(' ');
  assert.match(a('claude', 'edit'), /--safe-mode .*--system-prompt-file \/x y\/.*--tools=Read,Edit,Write,Glob,Grep .*--model sonnet/); assert.ok(!a('claude', 'edit').includes('Bash')); assert.match(a('claude', 'run'), /--allowedTools Bash,PowerShell/);
  assert.match(a('claude', 'none'), /--tools=( |$)/); assert.match(a('codex', 'none'), /read-only .*--disable plugins .*model_instructions_file=\/x y\//); assert.match(a('grok', 'edit'), /--tools read_file,search_replace,write,grep,list_dir /);
  for (const id of ['claude', 'codex', 'grok']) assert.ok(!a(id, 'edit', null).includes('rules.md'));
});

test('the check sees the changes but not lock files, and usage leaves out re-reads', async () => {
  const home = temp(), folder = path.join(home, 'p'); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'a.txt'), 'one\n');
  const ws = new Workspace(folder, path.join(home, 'w')); await ws.create(); assert.equal((await ws.list()).trim(), 'a.txt');
  const d = await ws.branch('a'); fs.writeFileSync(path.join(d, 'a.txt'), 'two\n'); fs.writeFileSync(path.join(d, 'package-lock.json'), 'huge'); await ws.join(d, 'a', assert.fail);
  const c = await ws.changes(); assert.match(c, /\+two/); assert.ok(!c.includes('huge'));
  assert.match(await ws.changes(20), /cut off/);
});

test('auto adds no overhead: one ordinary request when one AI is enough', async () => {
  const { run } = make({ mode: 'auto' }, 'Add one line to the readme');
  await run.go(); assert.equal(run.nodes.length, 1); assert.equal(run.nodes[0].usage.length, 1);
});

test('a finished task is still there after a restart, and can still be applied and undone', async () => {
  const { run, folder, home } = make({ mode: 'solo', solo: 'claude' }); await run.go();
  const again = Run.last(home, new Usage(home)); assert.equal(again.id, run.id); assert.equal(again.view().status, 'ready');
  const before = fs.readFileSync(path.join(folder, 'README.md'), 'utf8'); assert.ok((await again.apply()).ok); assert.notEqual(fs.readFileSync(path.join(folder, 'README.md'), 'utf8'), before);
  const third = Run.last(home, new Usage(home)); assert.equal(third.view().status, 'applied'); assert.ok((await third.undo()).ok); assert.equal(fs.readFileSync(path.join(folder, 'README.md'), 'utf8'), before);
});

test('the page key stays the same between runs', async () => {
  const home = temp(), a = await serve({ home, folder: home, port: 0 }); a.stop(); const b = await serve({ home, folder: home, port: 0 }); b.stop(); assert.equal(a.key, b.key);
});


test('npm launchers are followed to the real program, with or without a file ending', async () => {
  const { behindCmd } = await import('../src/spawn.js'), dir = temp();
  const cmd = to => { const f = path.join(dir, 'x.cmd'); fs.writeFileSync(f, `@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\${to}" %*\r\n`); return f; };
  for (const [name, text] of [['app', '#!/usr/bin/env node\n'], ['app.js', ''], ['app.exe', 'MZ']]) { fs.writeFileSync(path.join(dir, name), text); assert.equal(behindCmd(cmd(name)), path.join(dir, name)); }
  fs.writeFileSync(path.join(dir, 'shell'), '#!/bin/sh\n'); const f = cmd('shell'); assert.equal(behindCmd(f), f);
});

test('follow-up: builds on a result that is not in the folder yet, then applies both', async () => {
  const { run, folder, home } = make({ mode: 'auto' }); await run.go();
  const next = new Run({ task: 'Make the button bigger', folder, home, usage: new Usage(home), options: readOptions({ mode: 'auto' }, FOUR), from: run }); await next.go();
  assert.equal(next.state.status, 'ready', next.state.error); assert.equal(next.nodes.length, 1, 'one AI, one request');
  assert.ok(next.state.files.some(f => f.path === 'index.html'), 'keeps the earlier files'); assert.ok((await next.apply()).ok);
  assert.match(fs.readFileSync(path.join(folder, 'style.css'), 'utf8'), /#time[\s\S]*#start \{ font-size: 28px/);
  const third = new Run({ task: 'Again', folder, home, usage: new Usage(home), options: readOptions({ mode: 'solo', solo: 'claude' }, FOUR), from: next });
  assert.match(third.brief, /^Again[\s\S]*Build a study timer\nThen: Make the button bigger/); assert.ok(third.brief.length < 2300);
});

test('failures say what to do about them', async () => {
  for (const [msg, kind, model] of [['You have hit your usage limit', 'limit', ''], ['Not logged in. Please run /login', 'login', ''], ["The model 'nope' does not exist or you do not have access to it", 'model', 'nope'], ['Something odd', 'other', '']]) {
    process.env.HUDDLE_FAKE_FAIL = msg;
    try { const { run } = make({ mode: 'solo', solo: 'claude', ais: { claude: { model } } }); await run.go(); assert.equal(run.state.status, 'failed'); assert.equal(run.state.fix?.kind, kind, msg); assert.equal(run.state.error, run.state.fix.text); }
    finally { delete process.env.HUDDLE_FAKE_FAIL; }
  }
});

test('past tasks: listed newest first, cleared ones stay cleared, cut-off ones say so, old ones are removed', async () => {
  const { run, folder, home } = make({ mode: 'solo', solo: 'claude' }, 'First'); await run.go();
  assert.ok(!fs.existsSync(path.join(run.dir, 'helpers')), 'helper copies are removed');
  run.cleared = true; run.keep(); assert.equal(Run.last(home), null); assert.equal(Run.history(home)[0].task, 'First');
  const cut = path.join(home, 'runs', '99999999999999abc'); fs.cpSync(run.dir, cut, { recursive: true });
  const f = path.join(cut, 'run.json'), v = JSON.parse(fs.readFileSync(f)); fs.writeFileSync(f, JSON.stringify({ ...v, cleared: false, ended: null, status: 'working' }));
  const back = Run.last(home, new Usage(home)); assert.equal(back.state.status, 'stopped'); assert.match(back.state.error, /closed before/);
  assert.throws(() => Run.load(home, new Usage(home), '../../etc'), /no longer saved/);
  for (let i = 10; i < 45; i++) { const d = path.join(home, 'runs', `100000000000${i}abc`); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'run.json'), '{}'); }
  Run.tidy(home, run.id); assert.equal(Run.ids(home).length, 30); assert.ok(fs.existsSync(folder));
});

test('a task saved by the first version, or a damaged one, never stops Huddle from opening', async () => {
  const home = temp(), folder = path.join(home, 'p'); fs.mkdirSync(folder);
  // Exactly what the first version wrote: no options and no starting point.
  const first = { id: '20261231063141iam', task: 'hello there', folder, mode: 'auto', lead: 'claude', status: 'answered', started: 1, ended: 2, summary: '', answer: 'Hi', error: '', files: [], diff: '', nodes: [{ id: '1', kind: 'work', ai: 'claude', status: 'done', says: [], files: [], usage: [] }], notes: [], out: {} };
  for (const text of [JSON.stringify(first), '{}', 'null', '[]', '{"o":{}}', '', '{"task":', JSON.stringify({ ...first, o: { mode: 'auto', ais: {} }, nodes: null })]) {
    const dir = path.join(home, 'runs', first.id); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'run.json'), text);
    const s = await serve({ home, folder, port: 0 }), at = s.url.split('/#')[0];
    try {
      const r = await fetch(`${at}/api/live`, { headers: { 'x-huddle-key': s.key }, signal: AbortSignal.timeout(4000) }), { value } = await r.body.getReader().read();
      assert.equal(JSON.parse(Buffer.from(value).toString().slice(6)).run, null, text);
      const list = await fetch(`${at}/api/history`, { method: 'POST', headers: { 'x-huddle-key': s.key }, body: '{}' }); assert.deepEqual(await list.json(), []);
    } finally { s.stop(); }
  }
});

test('split work ends when the parts are done, unless a last check was asked for', async () => {
  const { run } = make({ mode: 'team' }); await run.go(); assert.equal(run.state.status, 'ready', run.state.error);
  assert.deepEqual([...new Set(run.nodes.map(n => n.kind))], ['plan', 'work']); assert.ok(run.nodes.every(n => n.kind === 'plan' || n.round === 1)); assert.match(run.state.answer, /Built index\.html/);
});

test('greetings and short questions think briefly, real work does not', async () => {
  const { simple } = await import('../src/engine.js');
  for (const t of ['hi', 'What does app.js do?', 'thanks']) assert.ok(simple(t), t);
  for (const t of ['Build a study timer', 'Can you fix the login page?', 'dark mode for the settings page', 'make it pop']) assert.ok(!simple(t), t);
});

test('preview: shows what was built, and nothing else', async () => {
  const { Preview, firstPage, pictures } = await import('../src/preview.js');
  const home = temp(), root = path.join(home, 'built'); fs.mkdirSync(path.join(root, 'pages', 'a b'), { recursive: true }); fs.mkdirSync(path.join(root, '_huddle')); fs.mkdirSync(path.join(root, '.git'));
  const put = (f, t = 'x') => fs.writeFileSync(path.join(root, f), t); put('index.html', '<h1>Hi</h1>'); put('style.css'); put('pages/a b/index.html', 'deep'); put('_huddle/rules.md'); put('.git/config'); put('.env', 'SECRET'); put('pic.png'); fs.writeFileSync(path.join(home, 'outside.txt'), 'private');
  try { fs.symlinkSync(path.join(home, 'outside.txt'), path.join(root, 'link.txt')); } catch { /* Windows needs rights for this */ }
  assert.equal(firstPage(root, ['style.css']), 'index.html'); assert.equal(firstPage(root, ['pages/a b/index.html', 'style.css']), 'pages/a b/index.html'); assert.equal(firstPage(root, ['notes.md']), ''); assert.equal(firstPage(root, ['gone.html']), ''); assert.deepEqual(pictures(root, ['pic.png', 'gone.png']), ['pic.png']);
  const v = await new Preview().listen(), ask = (p, headers = {}) => fetch(v.at + p, { headers, redirect: 'manual' });
  try {
    assert.equal((await ask('/')).status, 403, 'not without the private address'); assert.equal((await ask('/_open/wrong/run1/')).status, 403);
    const r = await fetch(v.open('run1', root) + 'index.html', { redirect: 'manual' }), cookie = r.headers.get('set-cookie').split(';')[0]; assert.equal(r.status, 302); assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    const page = await ask('/', { cookie }); assert.equal(await page.text(), '<h1>Hi</h1>'); assert.match(page.headers.get('content-type'), /text\/html/); assert.equal(await (await ask('/pages/a%20b/', { cookie })).text(), 'deep'); assert.equal((await ask('/style.css', { cookie })).headers.get('content-type'), 'text/css; charset=utf-8');
    for (const bad of ['/.env', '/.git/config', '/_huddle/rules.md', '/link.txt', '/..%2foutside.txt', '/%2e%2e/outside.txt', '/..%5coutside.txt', '/nothing.html']) { const x = await ask(bad, { cookie }); assert.ok([403, 404].includes(x.status), bad); assert.doesNotMatch(await x.text(), /private|SECRET/); }
    assert.equal((await ask('/', { cookie: cookie.replace('run1', 'run2') })).status, 403);
    const other = await new Promise(ok => http.get({ port: v.port, host: '127.0.0.1', path: '/', headers: { host: 'evil.example', cookie } }, x => ok(x.statusCode))); assert.equal(other, 403);
  } finally { v.stop(); }
});
