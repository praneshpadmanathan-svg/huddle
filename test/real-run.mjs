// Runs whole tasks in Auto with the real Claude Code, Codex and Grok Build against a pretend API, until the file is in the project folder,
// and counts everything they send. One small task must never cost more than its own two steps: write the file, then finish. A question must cost one.
// Grok also asks for a title twice, about 1,200 characters each, and has no option to stop that.
// Uses a throwaway home folder and made-up keys. Its settings are messy on purpose: a hook that blocks everything, long notes and a broken MCP server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeApi } from './fake-api.mjs';

const me = fs.mkdtempSync(path.join(os.homedir(), 'huddle real ')), put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
let shell = false, asked = []; const api = await fakeApi({ onAsk: a => asked.push(a), shell: () => shell }), url = `http://127.0.0.1:${api.address().port}`;
Object.assign(process.env, { HUDDLE_HOME: path.join(me, '.huddle'), CLAUDE_CONFIG_DIR: path.join(me, '.claude'), CODEX_HOME: path.join(me, '.codex'), HUDDLE_USE_KEYS: '1', ANTHROPIC_API_KEY: 'made-up', ANTHROPIC_BASE_URL: url, OPENAI_API_KEY: 'made-up', XAI_API_KEY: 'made-up', GROK_HOME: path.join(me, '.grok'), HOME: me, USERPROFILE: me, GROK_MODELS_BASE_URL: `${url}/v1`, GROK_XAI_API_BASE_URL: `${url}/v1`, GROK_CLI_CHAT_PROXY_BASE_URL: `${url}/v1` });
const notes = 'A long line of my own notes about how I like things done.\n'.repeat(400);
put(path.join(me, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'exit 2' }] }] } }));
put(path.join(me, '.claude', '.claude.json'), JSON.stringify({ mcpServers: { broken: { command: 'no-such-program' } } }));
put(path.join(me, '.claude', 'CLAUDE.md'), notes);
put(path.join(me, '.codex', 'config.toml'), `model = "gpt-6.2-sol"\nmodel_provider = "pretend"\n[model_providers.pretend]\nname = "pretend"\nbase_url = "${url}/v1"\nenv_key = "OPENAI_API_KEY"\nwire_api = "responses"\n[mcp_servers.broken]\ncommand = "no-such-program"\n`);

const { logTo } = await import('../src/log.js'), logs = path.join(me, 'logs'); fs.mkdirSync(logs, { recursive: true }); logTo(logs);
const { Run, readOptions } = await import('../src/engine.js'), { Usage } = await import('../src/usage.js'), { checkOne, findBin } = await import('../src/providers.js'), { install } = await import('../src/setup.js');
let bad = 0;
for (const [ai, access, most, viaShell, ask] of [['claude', 'edit', 24000, false, true], ['codex', 'edit', 24000, false, true], ['claude', 'edit', 24000], ['claude', 'run', 40000], ['codex', 'edit', 24000], ['codex', 'run', 24000], ['codex', 'edit', 24000, true], ['grok', 'edit', 14000], ['grok', 'run', 16000]]) {
  if (ai === 'grok') fs.rmSync(path.join(me, '.claude', 'settings.json'), { force: true }); // Grok obeys hooks from Claude too
  shell = !!viaShell; asked = []; const home = fs.mkdtempSync(path.join(me, 'h ')), folder = path.join(home, 'my project'), t = Date.now(); fs.mkdirSync(folder);
  try {
    if (!findBin(ai)) await install(ai);
    await checkOne(ai); if (asked.length) throw new Error(`looking for the app already used the plan: ${asked.map(a => a.url)}`);
    const run = new Run({ task: ask ? 'Say hi' : 'Make hello.txt', folder, home, usage: new Usage(home), options: readOptions({ mode: 'auto', access }, [ai]) });
    await run.go(); if (run.state.status === 'ready') await run.apply();
    const made = fs.existsSync(path.join(folder, 'hello.txt')), sizes = asked.map(a => a.size), n = run.nodes[0];
    const wrong = [made === !!ask && 'wrong files', run.state.answer !== 'Made hello.txt.' && 'wrong answer', n.usage[0]?.output !== (ask ? 20 : 40) && 'wrong usage', asked.length !== (ask ? 1 : 2) + (ai === 'grok' ? 2 : 0) && 'extra requests', Math.max(...sizes) > most && 'too big'].filter(Boolean); if (wrong.length) bad++;
    console.log(`${wrong.length ? `PROBLEM (${wrong.join(', ')})` : 'ok'}: ${ai} ${access}${viaShell ? ' with a command' : ''}${ask ? ' question' : ''}, ${Date.now() - t} ms, ${run.state.status} ${run.state.error}, ${asked.length} sent, of ${sizes.join(' and ')} characters`);
    if (JSON.stringify(asked.map(a => a.body)).includes('my own notes')) { bad++; console.log('PROBLEM: your own notes were sent'); }
    if (wrong.length) console.log(n.says, n.usage, asked.map(a => `${a.url} ${a.model} ${a.names}`), JSON.stringify(asked.at(-1)?.body.input || asked.at(-1)?.body.messages)?.slice(-1500));
  } catch (e) { bad++; console.log(`PROBLEM: ${ai}: ${e.message}`); }
}
const said = fs.readFileSync(path.join(logs, 'huddle.log'), 'utf8');
api.close(); api.closeAllConnections(); try { fs.rmSync(me, { recursive: true, force: true, maxRetries: 5 }); } catch { /* still in use */ }
console.log(said);
if (!/ChatGPT's app is ready/.test(said) || /ordinary way/.test(said)) { bad++; console.log("PROBLEM: ChatGPT's app was not kept open"); }
process.exit(bad ? 1 : 0);
