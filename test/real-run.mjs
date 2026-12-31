// Runs whole tasks in Auto with the real Claude Code and Codex against a pretend API, until the file is in the project folder,
// and counts everything they send. One small task must never cost more than its own two steps: write the file, then finish.
// Uses a throwaway home folder and made-up keys. Its settings are messy on purpose: a hook that blocks everything, long notes and a broken MCP server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeApi } from './fake-api.mjs';

const me = fs.mkdtempSync(path.join(os.homedir(), 'huddle real ')), put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
let shell = false, asked = []; const api = await fakeApi({ onAsk: a => asked.push(a), shell: () => shell }), url = `http://127.0.0.1:${api.address().port}`;
Object.assign(process.env, { HUDDLE_HOME: path.join(me, '.huddle'), CLAUDE_CONFIG_DIR: path.join(me, '.claude'), CODEX_HOME: path.join(me, '.codex'), HUDDLE_USE_KEYS: '1', ANTHROPIC_API_KEY: 'made-up', ANTHROPIC_BASE_URL: url, OPENAI_API_KEY: 'made-up' });
const notes = 'A long line of my own notes about how I like things done.\n'.repeat(400);
put(path.join(me, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'exit 2' }] }] } }));
put(path.join(me, '.claude', '.claude.json'), JSON.stringify({ mcpServers: { broken: { command: 'no-such-program' } } }));
put(path.join(me, '.claude', 'CLAUDE.md'), notes);
put(path.join(me, '.codex', 'config.toml'), `model = "gpt-6.2-sol"\nmodel_provider = "pretend"\n[model_providers.pretend]\nname = "pretend"\nbase_url = "${url}/v1"\nenv_key = "OPENAI_API_KEY"\nwire_api = "responses"\n[mcp_servers.broken]\ncommand = "no-such-program"\n`);

const { Run, readOptions } = await import('../src/engine.js'), { Usage } = await import('../src/usage.js'), { checkOne, findBin } = await import('../src/providers.js'), { install } = await import('../src/setup.js');
let bad = 0;
for (const [ai, access, most, viaShell] of [['claude', 'edit', 24000], ['claude', 'run', 40000], ['codex', 'edit', 40000], ['codex', 'run', 40000], ['codex', 'edit', 40000, true]]) {
  shell = !!viaShell; asked = []; const home = fs.mkdtempSync(path.join(me, 'h ')), folder = path.join(home, 'my project'), t = Date.now(); fs.mkdirSync(folder);
  try {
    if (!findBin(ai)) await install(ai);
    await checkOne(ai); if (asked.length) throw new Error(`looking for the app already used the plan: ${asked.map(a => a.url)}`);
    const run = new Run({ task: 'Make hello.txt', folder, home, usage: new Usage(home), options: readOptions({ mode: 'auto', access }, [ai]) });
    await run.go(); if (run.state.status === 'ready') await run.apply();
    const made = fs.existsSync(path.join(folder, 'hello.txt')), sizes = asked.map(a => a.size), n = run.nodes[0];
    const wrong = [!made && 'no file', run.state.answer !== 'Made hello.txt.' && 'wrong answer', n.usage[0]?.output !== 40 && 'wrong usage', asked.length !== 2 && 'extra requests', Math.max(...sizes) > most && 'too big'].filter(Boolean); if (wrong.length) bad++;
    console.log(`${wrong.length ? `PROBLEM (${wrong.join(', ')})` : 'ok'}: ${ai} ${access}${viaShell ? ' with a command' : ''}, ${Date.now() - t} ms, ${run.state.status} ${run.state.error}, ${asked.length} requests of ${sizes.join(' and ')} characters`);
    if (wrong.length) console.log(n.says, n.usage, asked.map(a => `${a.url} ${a.model} ${a.names}`), JSON.stringify(asked.at(-1)?.body.input || asked.at(-1)?.body.messages)?.slice(-1500));
  } catch (e) { bad++; console.log(`PROBLEM: ${ai}: ${e.message}`); }
}
api.close(); api.closeAllConnections(); try { fs.rmSync(me, { recursive: true, force: true, maxRetries: 5 }); } catch { /* still in use */ }
process.exit(bad ? 1 : 0);
