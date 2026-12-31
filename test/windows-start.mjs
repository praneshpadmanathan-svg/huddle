// Opens Start-Huddle.cmd like a person would, on a real Windows computer. Run by GitHub Actions.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SOURCE = process.env.HUDDLE_SOURCE, REPO = SOURCE.split('#')[0], CODE = path.resolve(import.meta.dirname, '..');
// A user folder with spaces, symbols and an accent, and nothing in it yet.
const user = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'people ')), "Ana & Bo's (José)"), home = path.join(user, '.huddle'), desk = path.join(user, 'Desktop'), downloads = path.join(user, 'My Downloads');
for (const d of [desk, downloads]) fs.mkdirSync(d, { recursive: true });
const cache = execFileSync('cmd.exe', ['/d', '/c', 'npm config get cache'], { encoding: 'utf8' }).trim();
Object.assign(process.env, { USERPROFILE: user, npm_config_cache: cache, HUDDLE_HOME: home });
const file = path.join(downloads, 'Start-Huddle (1).cmd'); fs.copyFileSync(path.join(CODE, 'web', 'Start-Huddle.cmd'), file);
const app = path.join(home, 'app', 'node_modules', 'huddle-ai'), bin = path.join(app, 'bin', 'huddle.js'), icon = path.join(desk, 'Huddle.url');

const read = f => { try { return fs.readFileSync(path.join(home, f), 'utf8'); } catch { return ''; } }, wait = ms => new Promise(r => setTimeout(r, ms));
const port = () => Number(read('port')) || 4180;
const call = what => fetch(`http://127.0.0.1:${port()}/api/${what}`, { method: 'POST', headers: { 'x-huddle-key': read('key') } }).then(r => (r.ok ? r.json() : null), () => null);
const up = async () => !!(await call('ping')), isNew = async () => (await call('ping'))?.version;
const until = async (what, fn, s = 60) => { for (let i = 0; i < s * 2; i++) { if (await fn()) return console.log(`ok: ${what}`); await wait(500); } throw new Error(`Never happened: ${what}`); };
const ps = s => execFileSync('powershell.exe', ['-NoProfile', '-Command', s], { encoding: 'utf8' }).trim();
const open = (env = {}) => { const c = spawn('cmd.exe', ['/d', '/s', '/c', `""${file}""`], { windowsHide: true, windowsVerbatimArguments: true, env: { ...process.env, ...env } }); c.text = ''; for (const s of [c.stdout, c.stderr]) s.on('data', d => { c.text += d; }); return c; };
const windows = () => ps("Get-CimInstance Win32_Process -Filter \"Name='cmd.exe'\" | Where-Object {$_.CommandLine -like '*Start-Huddle*'} | ForEach-Object {$_.ProcessId}").split(/\s+/).filter(Boolean);
// The same message Windows sends when someone presses a window's X.
const pressX = pid => { try { ps(`Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool FreeConsole(); [DllImport("kernel32.dll")] public static extern bool AttachConsole(int p); [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, int m, IntPtr a, IntPtr b);'; [void][W.U]::FreeConsole(); [void][W.U]::AttachConsole(${pid}); [void][W.U]::PostMessage([W.U]::GetConsoleWindow(), 16, [IntPtr]::Zero, [IntPtr]::Zero)`); } catch { /* it was attached to the window, so it ends with it */ } };
const close = async () => { await call('quit'); await until('Huddle closed', async () => !(await up()), 20); await wait(1000); };
const problem = async (what, re) => {
  await until(`${what}: the first window ends`, () => c.exitCode !== null, 90); await wait(4000); const w = windows(); assert.equal(w.length, 1, 'a window that says why opens and stays open'); console.log('ok: a window that says why stays open');
  assert.match(read('problem.txt') + read('download.txt'), re); execFileSync('taskkill.exe', ['/pid', w[0], '/T', '/F']);
};
const npm = (dir, what) => execFileSync('cmd.exe', ['/d', '/s', '/c', `"npm install --no-audit --no-fund --loglevel=error ${what}"`], { cwd: dir, stdio: 'inherit', windowsVerbatimArguments: true });
let c;
try {
  // No internet, or a download that fails.
  c = open({ HUDDLE_SOURCE: `${REPO}#nothing-here` }); await problem('a failed download', /npm error/i);

  // Someone who has an older Huddle that is still running.
  for (const old of ['74e4b11', '4ea7b7f']) {
    fs.rmSync(home, { recursive: true, force: true }); fs.mkdirSync(path.dirname(path.dirname(app)), { recursive: true }); npm(path.join(home, 'app'), `${REPO}#${old}`);
    const before = spawn(process.execPath, [bin, '--folder', path.join(user, 'Huddle')], { windowsHide: true }); before.text = ''; before.stdout.on('data', d => { before.text += d; });
    await until(`the older version ${old} runs`, up); await wait(5000);
    c = open(); await until(`the new version takes over from ${old}`, isNew, 180); assert.equal(port(), 4180); assert.match(c.text, /Switching to the new version/); await until('the old one ended', () => before.exitCode !== null, 10);
    await close();
  }
  execFileSync(process.execPath, [bin, 'unlink'], { stdio: 'inherit' });

  let t = Date.now(); c = open(); await until('first open works', up, 180); console.log(`  took ${Math.round((Date.now() - t) / 1000)}s`); assert.match(c.text, /Getting Huddle/);
  await until('icon on the desktop', () => fs.existsSync(icon)); await until('icon is finished', () => fs.existsSync(path.join(home, 'icon')), 30);
  console.log(`  Windows reads the icon as: ${ps(`(New-Object -ComObject WScript.Shell).CreateShortcut('${icon.replaceAll("'", "''")}').TargetPath`)}`);
  await close();
  t = Date.now(); c = open(); await until('second open works', up, 30); console.log(`  took ${Math.round((Date.now() - t) / 1000)}s`); assert.doesNotMatch(c.text, /Getting Huddle/); console.log('ok: nothing is downloaded again');
  const twice = open(); await until('opening it twice uses the one that is running', () => /already running/.test(twice.text), 30);
  await close();

  ps(`Invoke-Item -LiteralPath '${icon.replaceAll("'", "''")}'`); await until('the desktop icon opens it', up, 30);
  const page = new AbortController(); await fetch(`http://127.0.0.1:${port()}/api/live`, { headers: { 'x-huddle-key': read('key') }, signal: page.signal }); page.abort();
  await wait(60000); assert.ok(await up()); console.log('ok: started minimized, it still runs a minute after its page was closed');
  await close();
  ps("Start-Process 'huddle://open'"); await until('the website button opens it', up, 30);
  // Closing the window, like pressing its X.
  for (const w of windows()) pressX(w);
  await until('closing its window closes it', async () => !(await up()), 20); await until('the log says so', () => /its window was closed/.test(read('huddle.log').split('\n').slice(-3).join()), 10);

  // Windows keeps some ports for itself, for example with Hyper-V or WSL.
  execFileSync('netsh', ['int', 'ipv4', 'add', 'excludedportrange', 'protocol=tcp', 'startport=4180', 'numberofports=1'], { stdio: 'inherit' });
  c = open(); await until('a port that Windows keeps for itself is skipped', async () => port() !== 4180 && await up(), 30); assert.match(read('huddle.log'), /EACCES/);
  await close(); execFileSync('netsh', ['int', 'ipv4', 'delete', 'excludedportrange', 'protocol=tcp', 'startport=4180', 'numberofports=1'], { stdio: 'inherit' }); fs.rmSync(path.join(home, 'port'));

  // A broken copy.
  fs.renameSync(path.join(app, 'src'), path.join(app, 'gone')); c = open(); await problem('a broken copy', /couldn't start/); fs.renameSync(path.join(app, 'gone'), path.join(app, 'src'));

  // The update that Huddle does by itself, from a repository on this computer.
  const repo = path.join(user, 'code'), git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...a], { cwd: repo, stdio: 'inherit' });
  fs.cpSync(CODE, repo, { recursive: true, filter: f => !/[\\/](\.git|node_modules)$/.test(f) }); git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'one');
  const plain = path.join(os.tmpdir(), 'plain-code'); execFileSync('cmd.exe', ['/d', '/s', '/c', `"mklink /J "${plain}" "${repo}""`], { stdio: 'inherit', windowsVerbatimArguments: true });
  const env = { HUDDLE_SOURCE: `git+file:///${plain.replaceAll('\\', '/')}` };
  fs.rmSync(path.join(home, 'app'), { recursive: true }); c = open(env); await until('installs from the local repository', up, 120); const first = await isNew(); await close();
  fs.appendFileSync(path.join(repo, 'public', 'style.css'), '\n/* two */\n'); git('commit', '-qam', 'two');
  c = open(env); await until('the update is downloaded while it runs', () => /the saved copy is now/.test(read('huddle.log')), 120); assert.equal(await isNew(), first);
  await until('Restart brings in the update', async () => { const v = await isNew(); if (v === first) await call('update'); return v && v !== first; }, 30);
  await close(); c = open(env); await until('and it stays', async () => { const v = await isNew(); return v && v !== first; }, 30); assert.doesNotMatch(c.text, /Getting Huddle/); await close();

  execFileSync(process.execPath, [bin, 'unlink'], { stdio: 'inherit' });
  assert.ok(!fs.existsSync(icon)); console.log('ok: unlink removes the icon');
  console.log(`--- log ---\n${read('huddle.log')}`); process.exit(0);
} catch (e) {
  console.log(`PROBLEM: ${e.stack}\n--- window ---\n${c?.text}\n--- log ---\n${read('huddle.log')}\n--- files ---\n${read('problem.txt')}${read('download.txt')}`); process.exit(1); }
