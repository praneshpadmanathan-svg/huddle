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
  huddle unlink             Remove the Huddle icon, link and saved copy
  huddle usage              See tokens used today and this week
  huddle run "your task"    Run a task here in the terminal

Options for run
  --mode auto|solo|team     auto: it decides how many AIs (default). solo: one. team: the ones you list
  --ai claude:opus:2,codex  Which AIs, with an optional model and how many
  --lead claude             Which AI plans and checks
  --max 3                   Most helpers it may use
  --no-saver                Start each AI with your own full setup and plugins (uses many more tokens)
  --commands                Let the AIs run commands, not just edit files
  --yes                     Put the changes in your folder without asking
  --folder path             Work on another folder
  --no-open                 Don't open the browser`;

const { values: v, positionals: [cmd = 'open', ...rest] } = parseArgs({ allowPositionals: true, options: { mode: { type: 'string' }, ai: { type: 'string' }, lead: { type: 'string' }, max: { type: 'string' }, 'no-saver': { type: 'boolean' }, commands: { type: 'boolean' }, yes: { type: 'boolean' }, folder: { type: 'string' }, port: { type: 'string' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
if (v.help || cmd === 'help') { console.log(HELP); process.exit(0); }

let home = process.env.HUDDLE_HOME || path.join(os.homedir(), '.huddle'), folder = path.resolve(v.folder || process.cwd());
// Huddle won't work on a whole home folder or drive, so started from there it uses its own folder.
if (cmd === 'open' && !v.folder && [os.homedir(), path.parse(folder).root].includes(folder)) { folder = path.join(os.homedir(), 'Huddle'); fs.mkdirSync(folder, { recursive: true }); }
if (cmd === 'demo') {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle-demo-')); folder = path.join(home, 'my-project');
  fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'README.md'), '# My project\n');
  process.env.HUDDLE_FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'demo', 'pretend-ai.js');
}
fs.mkdirSync(home, { recursive: true, mode: 0o700 });
// The usual folder, ~/Huddle, can be a copy of Huddle's own code (on Windows, huddle and Huddle are the same). Work next to it then.
if (v.folder && folder.toLowerCase() === path.join(os.homedir(), 'Huddle').toLowerCase()) { try { if (JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')).name === 'huddle-ai') folder = path.join(os.homedir(), 'Huddle Projects'); } catch { /* an ordinary folder */ } }
if (v.folder) fs.mkdirSync(folder, { recursive: true });

// A problem is logged and said in plain words. Once Huddle is open, one that nobody expected must not close it.
const { describe, log, logTo } = await import('../src/log.js').catch(() => ({ describe: String, log() {}, logTo() {} }));
let isOpen = false;
const oops = e => {
  log(`${isOpen ? 'problem' : 'could not start'}: ${describe(e)}`); if (isOpen) return;
  // With files missing, Start-Huddle.cmd gets a fresh copy next time.
  const lost = e?.code === 'ERR_MODULE_NOT_FOUND' || (e?.code === 'ENOENT' && /huddle-ai/.test(e.path)); if (lost) fs.rmSync(path.join(home, 'app', 'ok'), { force: true });
  const text = `Huddle couldn't start. ${lost ? 'Some of its files are missing. Open Huddle again and it gets a fresh copy.\n  ' : ''}${e?.message || e}`; console.error(`\n  ${text}\n`);
  try { fs.writeFileSync(path.join(home, 'problem.txt'), `${text}\r\n`); } catch { /* it's in the window too */ }
  process.exit(1);
};
if (['open', 'settle'].includes(cmd)) { logTo(home); process.on('uncaughtException', oops); process.on('unhandledRejection', oops); }

// Start-Huddle.cmd uses this to put a finished download in place.
if (cmd === 'settle') { const { settle } = await import('../src/link.js'); await settle(home); log('downloaded and put in place'); process.exit(0); }

const { AI_IDS, checkOne, PROVIDERS } = await import('../src/providers.js');
const { Config } = await import('../src/config.js');
const { Usage } = await import('../src/usage.js');
const fail = m => { console.error(m); process.exit(1); };

const everyone = async config => (await Promise.all(AI_IDS.map(checkOne))).map(a => config.mark(a));

if (cmd === 'open' || cmd === 'demo') {
  const { serve, readKey } = await import('../src/server.js');
  const open = url => { if (v['no-open'] || process.env.HUDDLE_NO_OPEN) return; const [bin, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]]; spawn(bin, args, { stdio: 'ignore' }).on('error', () => {}); };
  const { isCheckout, register, update, version, appBin } = await import('../src/link.js'), mine = version();
  const again = process.env.HUDDLE_RESTART; delete process.env.HUDDLE_RESTART;
  const { ping, busy, stopRunning } = await import('../src/running.js'), key = readKey(home);
  let was = 0; try { was = Number(fs.readFileSync(path.join(home, 'port'), 'utf8')); } catch { /* never started */ }
  const show = async (at, text) => { console.log(text); log(text); open(`${at}/#${key}`); await new Promise(r => setTimeout(r, 1200)); process.exit(0); };
  // Already running? Then just bring its page up. An older version makes room for this one, unless it's working on a task.
  if (cmd === 'open' && !again) for (const port of v.port ? [Number(v.port)] : new Set([was || 4180, 4180])) {
    const at = `http://127.0.0.1:${port}`, there = await ping(at, key); if (!there) continue;
    if (there.version === mine) await show(at, 'Huddle is already running. Opening it in your browser.');
    const works = await busy(at, key);
    if (works) await show(at, 'An older Huddle is still working on a task. Opening it. When the task is done, open Huddle again to get the new version.');
    console.log('  An older Huddle is running. Switching to the new version...');
    const gone = works === false && await stopRunning(at, key); log(`an older Huddle was running on port ${port}: ${gone ? 'stopped' : 'could not be stopped'}`);
    if (!gone) console.log('  The older one could not be closed, so close its window yourself. The new one opens next to it.');
  }
  let child = null, s = null;
  const bye = why => { if (child) return; log(`closed: ${why}`); s?.stop(); setTimeout(() => process.exit(0), 400); };
  s = await serve({ home, folder, port: Number(v.port) || (again && was) || 4180, demo: cmd === 'demo', version: mine, quit: () => bye('a newer version took over') });
  const port = new URL(s.url).port;
  // Two quick clicks on the icon start two at the same moment. The one that came second steps back.
  if (cmd === 'open' && !v.port && port !== '4180' && (await ping('http://127.0.0.1:4180', key))?.version === mine) { s.stop(); await show('http://127.0.0.1:4180', 'Huddle is already running. Opening it in your browser.'); }
  isOpen = true;
  console.log(`\n  Huddle is running. Use it in your browser:\n  ${s.url}\n\n  Keep this window open while you use it. Press Ctrl+C to stop.\n`);
  if (cmd === 'open') { fs.writeFileSync(path.join(home, 'port'), port); log(`running: version ${mine}, port ${port}, Node ${process.version}, ${process.platform}`); }
  if (!again) open(s.url);
  process.on('SIGINT', () => bye('Ctrl+C')); process.on('SIGHUP', () => bye('its window was closed')); process.on('SIGTERM', () => bye('it was asked to stop'));
  process.on('exit', code => { if (code) log(`stopped with code ${code}`); });
  // Get it once: Huddle keeps its own copy, adds an icon, and updates itself. Not when run from its own source code.
  if (cmd === 'open' && !isCheckout) {
    // The update is already on disk, so this only closes this version and starts the new one in the same window.
    const restart = () => (log('restarting into the new version'), s.stop(() => { child = spawn(process.execPath, [appBin(home), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, HUDDLE_RESTART: '1' } }); child.on('error', e => { log(`restart failed: ${describe(e)}`); process.exit(1); }); child.on('exit', c => process.exit(c ?? 0)); }));
    const bad = what => e => log(`${what} failed: ${describe(e)}`);
    const look = () => update(home, () => s.updated(restart)).catch(bad('the update')).then(() => register(home)).catch(bad('adding the icon and link'));
    register(home).catch(bad('adding the icon and link')).then(look); setInterval(look, 3 * 36e5).unref();
  }
} else if (cmd === 'check') {
  for (const a of await everyone(new Config(home)))
    console.log(`${a.name.padEnd(12)} ${!a.installed ? 'not installed. Run huddle and press Connect an AI' : a.signedIn === false ? 'installed, not signed in. Run huddle and press Connect an AI' : !a.connected ? 'ready, not connected. Connect it in the dashboard' : a.signedIn ? 'connected' : 'connected (could not confirm sign-in)'}`);
} else if (cmd === 'unlink') {
  const { unregister } = await import('../src/link.js'); await unregister(home); console.log('The Huddle icon, link and saved copy are removed.');
} else if (cmd === 'add' || cmd === 'remove') {
  const c = new Config(home);
  try {
    if (cmd === 'add') { c.add({ name: rest[0], command: rest.slice(1).join(' ') }); console.log(`${rest[0]} is connected.`); }
    else { c.remove(AI_IDS.find(id => PROVIDERS[id].name === rest[0])); console.log(`${rest[0]} is removed.`); }
  } catch (e) { fail(e.message); }
} else if (cmd === 'usage') {
  new Config(home);
  const s = new Usage(home).summary(), n = x => x.toLocaleString('en-US');
  for (const id of AI_IDS) { const f = u => (u ? `${n(u.input - u.cached)} new in, ${n(u.output)} out${u.cost != null ? `, about $${u.cost.toFixed(2)}` : ''}` : 'nothing'); console.log(`${PROVIDERS[id].name.padEnd(12)} today: ${f(s.today[id])}   7 days: ${f(s.week[id])}`); }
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
    run = new Run({ task: rest.join(' '), folder, home, usage: new Usage(home), models: Object.fromEntries(found.map(a => [a.id, a.models])), options: readOptions({ mode: v.mode, ais, solo: v.ai && AI_IDS.find(i => ais[i].on), lead: v.lead, maxHelpers: v.max, saver: !v['no-saver'], access: v.commands ? 'run' : 'edit' }, ready) });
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
