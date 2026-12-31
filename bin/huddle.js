#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HELP = `Huddle: all the AIs you connect, working on one task together

  huddle                    Open the dashboard for this folder
  huddle demo               Try it with pretend AIs (free, nothing to sign in to)
  huddle check              See which AIs are connected
  huddle add NAME "command" Connect any other command-line AI
  huddle remove NAME        Take it out again
  huddle usage              See tokens used today and this week
  huddle run "your task"    Run a task here in the terminal

Options for run
  --mode auto|solo|team     auto: it decides how many AIs (default). solo: one. team: the ones you list
  --ai claude:opus:2,codex  Which AIs, with an optional model and how many
  --lead claude             Which AI plans and checks
  --max 6                   Most helpers it may use
  --commands                Let the AIs run commands, not just edit files
  --yes                     Put the changes in your folder without asking
  --folder path             Work on another folder
  --no-open                 Don't open the browser`;

const { values: v, positionals: [cmd = 'open', ...rest] } = parseArgs({ allowPositionals: true, options: { mode: { type: 'string' }, ai: { type: 'string' }, lead: { type: 'string' }, max: { type: 'string' }, commands: { type: 'boolean' }, yes: { type: 'boolean' }, folder: { type: 'string' }, port: { type: 'string' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
if (v.help || cmd === 'help') { console.log(HELP); process.exit(0); }

let home = process.env.HUDDLE_HOME || path.join(os.homedir(), '.huddle'), folder = path.resolve(v.folder || process.cwd());
if (cmd === 'demo') {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-demo-')); folder = path.join(home, 'my-project');
  fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'README.md'), '# My project\n');
  process.env.HUDDLE_FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'demo', 'pretend-ai.js');
}
fs.mkdirSync(home, { recursive: true, mode: 0o700 });
if (v.folder) fs.mkdirSync(folder, { recursive: true });

const { AI_IDS, checkOne, PROVIDERS } = await import('../src/providers.js');
const { Config } = await import('../src/config.js');
const { Usage } = await import('../src/usage.js');
const fail = m => { console.error(m); process.exit(1); };

const everyone = async config => (await Promise.all(AI_IDS.map(checkOne))).map(a => config.mark(a));

if (cmd === 'open' || cmd === 'demo') {
  const { serve } = await import('../src/server.js');
  const s = await serve({ home, folder, port: Number(v.port) || 4180, demo: cmd === 'demo' });
  console.log(`\n  Huddle is running. Use it in your browser:\n  ${s.url}\n\n  Keep this window open while you use it. Press Ctrl+C to stop.\n`);
  if (!v['no-open']) {
    const [bin, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', s.url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [s.url]];
    spawn(bin, args, { stdio: 'ignore' }).on('error', () => {});
  }
  process.on('SIGINT', () => { s.stop(); setTimeout(() => process.exit(0), 400); });
} else if (cmd === 'check') {
  for (const a of await everyone(new Config(home)))
    console.log(`${a.name.padEnd(12)} ${!a.installed ? 'not installed. Run huddle and press Connect an AI' : a.signedIn === false ? 'installed, not signed in. Run huddle and press Connect an AI' : !a.connected ? 'ready, not connected. Connect it in the dashboard' : a.signedIn ? 'connected' : 'connected (could not confirm sign-in)'}`);
} else if (cmd === 'add' || cmd === 'remove') {
  const c = new Config(home);
  try {
    if (cmd === 'add') { c.add({ name: rest[0], command: rest.slice(1).join(' ') }); console.log(`${rest[0]} is connected.`); }
    else { c.remove(AI_IDS.find(id => PROVIDERS[id].name === rest[0])); console.log(`${rest[0]} is removed.`); }
  } catch (e) { fail(e.message); }
} else if (cmd === 'usage') {
  new Config(home);
  const s = new Usage(home).summary(), n = x => x.toLocaleString('en-US');
  for (const id of AI_IDS) { const f = u => (u ? `${n(u.input)} in, ${n(u.output)} out${u.cost != null ? `, about $${u.cost.toFixed(2)}` : ''}` : 'nothing'); console.log(`${PROVIDERS[id].name.padEnd(12)} today: ${f(s.today[id])}   7 days: ${f(s.week[id])}`); }
} else if (cmd === 'run') {
  const { Run, readOptions } = await import('../src/engine.js');
  const found = await everyone(new Config(home)), ready = found.filter(a => a.can && (a.connected || v.ai)).map(a => a.id);
  const ais = {};
  if (v.ai) {
    AI_IDS.forEach(id => { ais[id] = { on: false }; });
    for (const part of v.ai.split(',')) {
      const [raw, model, count] = part.trim().split(':'), id = AI_IDS.find(i => i === raw || PROVIDERS[i].name.toLowerCase() === raw.toLowerCase());
      if (!id) fail(`I don't know an AI called "${raw}". You can use: ${AI_IDS.join(', ')}`);
      if (!ready.includes(id)) fail(`${PROVIDERS[id].name} is not ready. Run: huddle check`);
      ais[id] = { on: true, model, count };
    }
  }
  let run;
  try {
    run = new Run({ task: rest.join(' '), folder, home, usage: new Usage(home), models: Object.fromEntries(found.map(a => [a.id, a.models])), options: readOptions({ mode: v.mode, ais, solo: v.ai && AI_IDS.find(i => ais[i].on), lead: v.lead, maxHelpers: v.max, access: v.commands ? 'run' : 'edit' }, ready) });
  } catch (e) { fail(e.message); }
  const seen = {}; let status, noted = 0;
  run.on('change', () => {
    if (run.state.status !== status) { status = run.state.status; console.log(`\n${status[0].toUpperCase()}${status.slice(1)}`); }
    for (const n of run.nodes) if (seen[n.id] !== n.status) { seen[n.id] = n.status; console.log(`  ${n.who}: ${n.title} (${n.status})${n.error ? ` ${n.error}` : ''}`); }
    for (; noted < run.notes.length; noted++) console.log(`  ${run.notes[noted].who} says: ${run.notes[noted].text}`);
  });
  process.on('SIGINT', () => run.stop());
  await run.go();
  const st = run.state;
  if (st.answer) console.log(`\n${st.answer}`);
  if (st.error) console.log(`\n${st.error}`);
  if (st.status === 'ready') {
    console.log(''); st.files.forEach(f => console.log(`  ${f.path}  +${f.added} -${f.removed}`));
    let yes = v.yes;
    if (!yes && process.stdin.isTTY) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); yes = /^y/i.test(await rl.question('\nPut these changes in your folder? (y/n) ')); rl.close(); }
    if (yes) { const r = await run.apply(); console.log(r.ok ? 'Done.' : `You changed these files while the AIs were working, so nothing was written: ${r.clash.join(', ')}`); }
    if (!yes || run.state.status !== 'applied') console.log(`The finished copy is in ${run.ws.main}`);
  }
  process.exit(['ready', 'applied', 'answered'].includes(run.state.status) ? 0 : 1);
} else fail(HELP);
