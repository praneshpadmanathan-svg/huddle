// What Huddle does when an AI's app is old, slow, broken or badly behaved. No AI app is needed for these.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

delete process.env.HUDDLE_FAKE;
const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'huddle apps '))), dir = temp(), bad = path.join(dir, 'bad app.mjs');
fs.writeFileSync(bad, `import { spawn } from 'node:child_process';
const how = process.env.BAD, say = t => process.stdout.write(t);
if (how === 'null') say('null\\n5\\n"x"\\n[]\\n{}\\n{"id":1}\\n{"id":2,"result":{"rateLimits":{"primary":7}}}\\n');
if (how === 'deaf') { process.stdin.destroy(); process.exit(0); }
if (how === 'crash') { console.error('something broke'); process.exit(3); }
if (how === 'noise') { process.stdout.write(Buffer.from([0xff, 0xfe, 0, 7, 10, 123, 10])); say('{"type":"item.completed","item":null}\\n{"type":"result"}\\n'); }
if (how === 'old') { console.error("error: unexpected argument '--new' found\\n\\nUsage: ai [OPTIONS]\\n\\nFor more information, try '--help'."); process.exit(2); }
if (how === 'leaves') { spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { stdio: ['ignore', 'inherit', 'inherit'], detached: true, windowsHide: true }).unref(); say('done\\n'); setTimeout(() => process.exit(0), 100); }
if (how === 'huge') { const b = 'x'.repeat(1 << 20); const go = () => { for (let i = 0; i < 25; i++) say(b); }; go(); process.stdout.write('', () => process.exit(0)); }
if (how === 'waits') setInterval(() => {}, 1000);
`);
for (const id of ['CLAUDE', 'CODEX', 'GEMINI', 'GROK', 'OPENCODE']) process.env[`HUDDLE_${id}_BIN`] = bad;
const { AI_IDS, PROVIDERS, checkOne, codexSandbox, readLimits, runAI } = await import('../src/providers.js');
const { quick } = await import('../src/spawn.js'), { serve } = await import('../src/server.js');

test('a badly behaved app never closes Huddle or keeps it waiting', async () => {
  for (const how of ['null', 'deaf', 'crash', 'noise', 'leaves', 'huge']) {
    process.env.BAD = how; const t = Date.now();
    await Promise.all(AI_IDS.map(async id => {
      assert.equal((await checkOne(id)).installed, true); assert.ok(Array.isArray(await readLimits(id)));
      const r = await runAI({ ai: id, access: 'edit', model: '', effort: '', prompt: 'x'.repeat(300000), cwd: temp() }); assert.equal(typeof r.ok, 'boolean');
    }));
    assert.ok(Date.now() - t < 14000, `${how} took ${Date.now() - t} ms`);
  }
});

test('an app that never answers is given up on, and is not called signed out', async () => {
  process.env.BAD = 'waits'; assert.equal((await quick(bad, [], { timeout: 400 })).code, null);
  process.env.BAD = 'crash'; assert.equal((await checkOne('codex')).signedIn, false);
  process.env.BAD = 'huge'; assert.ok((await quick(bad, [])).out.length < 21e6);
});

test('an app that is too old says so, and how to update it', async () => {
  process.env.BAD = 'old'; const r = await runAI({ ai: 'codex', access: 'edit', prompt: 'x', cwd: temp() });
  assert.match(r.error, /too old\. Update it by running: codex update/);
  assert.ok(!PROVIDERS.codex.args({ access: 'edit', effort: 'low', rules: '/r.md' }).some(a => ['--effort', '--web-search', '--no-subagents'].includes(a)), 'a month-old Codex refuses these');
});

test('ChatGPT can write files on Windows, and a sandbox you chose is kept', () => {
  const home = temp(), was = process.env.CODEX_HOME, f = path.join(home, 'config.toml'), on = ['-c', 'windows.sandbox=unelevated']; process.env.CODEX_HOME = home;
  try {
    assert.deepEqual(codexSandbox(false), []); assert.deepEqual(codexSandbox(true), on);
    for (const [text, want] of [['[windows]\nsandbox = "elevated"\n', []], ['model = "x"\n\n[windows]\r\nother = 1\r\nsandbox = "unelevated"', []], ['windows.sandbox = "elevated"', []], ['[windows]\nother = 1\n[more]\nsandbox = "x"', on], ['sandbox_mode = "read-only"', on]]) { fs.writeFileSync(f, text); assert.deepEqual(codexSandbox(true), want, text); }
  } finally { if (was === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = was; }
});

test('Grok gets only the tools it needs, also when it may run commands', () => {
  assert.match(PROVIDERS.grok.args({ access: 'run', rules: '/r.md' }).join(' '), /--tools read_file,search_replace,write,grep,list_dir,run_terminal_cmd /);
  assert.match(PROVIDERS.grok.args({ access: 'edit' }).join(' '), /acceptEdits --allow Edit\(\.\/\*\*\)/, 'it may edit, but only inside its own copy');
  const s = { usage: [], say() {} }; PROVIDERS.grok.parse({ type: 'end', stopReason: 'cancelled' }, s); assert.match(s.error, /wasn't allowed/);
});

test('an odd web address does not close Huddle', async () => {
  process.env.BAD = 'crash'; const home = temp(), s = await serve({ home, folder: home, port: 0 }), port = s.server.address().port;
  const get = p => new Promise((ok, no) => { http.get({ host: '127.0.0.1', port, path: p }, r => { r.resume(); ok(r.statusCode); }).on('error', no).setTimeout(3000, function () { this.destroy(new Error('no answer')); }); });
  assert.equal(await get('//'), 401); assert.equal(await get('/?x=1'), 200); s.stop();
});
