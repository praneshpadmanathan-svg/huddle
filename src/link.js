// Makes Huddle something you get once: a copy in ~/.huddle/app that updates itself, a desktop icon,
// and on Windows a huddle:// link for the website's Open Huddle button. `huddle unlink` takes it all away.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { quick, which } from './spawn.js';

const WIN = process.platform === 'win32', MAC = process.platform === 'darwin', KEY = 'HKCU\\Software\\Classes\\huddle';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = process.env.HUDDLE_SOURCE || 'github:praneshpadmanathan-svg/huddle';
// Where to ask for the newest version. A source fixed to one version never updates.
const REMOTE = SOURCE.includes('#') ? '' : SOURCE.startsWith('git+') ? SOURCE.slice(4) : `https://github.com/${SOURCE.replace('github:', '')}.git`;
const reg = (...a) => quick('reg.exe', a);

export const isCheckout = fs.existsSync(path.join(ROOT, '.git')); // Someone working on Huddle itself
export const appBin = home => path.join(home, 'app', 'node_modules', 'huddle-ai', 'bin', 'huddle.js');
export function installed(home) { try { return JSON.parse(fs.readFileSync(path.join(home, 'app', 'node_modules', '.package-lock.json'), 'utf8')).packages['node_modules/huddle-ai'].resolved.split('#')[1] || ''; } catch { return ''; } }
const inApp = home => { try { return fs.realpathSync(ROOT) === fs.realpathSync(path.join(home, 'app', 'node_modules', 'huddle-ai')); } catch { return false; } };

// Gets the newest version while Huddle runs. Calls ready() when a restart would bring in something new.
export async function update(home, ready = () => {}) {
  const npm = which('npm'), git = which('git'), had = installed(home); if (!npm || !git) return;
  if (had) {
    if (!REMOTE) return;
    const now = (await quick(git, ['ls-remote', REMOTE, 'HEAD'], { timeout: 30000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })).out.split(/\s/)[0];
    if (!/^[0-9a-f]{40}$/.test(now) || now === had) return;
  }
  const app = path.join(home, 'app'), using = inApp(home); fs.mkdirSync(app, { recursive: true });
  if (!fs.existsSync(path.join(app, 'package.json'))) fs.writeFileSync(path.join(app, 'package.json'), '{"private":true}');
  await quick(npm, ['install', '--no-audit', '--no-fund', '--loglevel=error', SOURCE], { cwd: app, timeout: 5 * 60e3 });
  if (using && installed(home) !== had && fs.existsSync(appBin(home))) ready();
}

const put = (file, text, mode) => { try { if (fs.readFileSync(file).equals(Buffer.from(text))) return; } catch { /* new */ } fs.writeFileSync(file, text, { mode }); };
const powershell = (script, env) => quick('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ProgressPreference='SilentlyContinue';${script}`, 'utf16le').toString('base64')], { timeout: 60000, env: { ...process.env, ...env } });
const PLACES = "$places=@([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('Programs')) | Where-Object {$_} | ForEach-Object {Join-Path $_ 'Huddle.lnk'};";
const macIcon = () => path.join(os.homedir(), 'Desktop', 'Huddle.command');

// The link only starts Huddle. Whatever a web page puts after huddle:// is ignored.
export async function register(home) {
  const file = path.join(home, 'Start-Huddle.cmd'), ico = path.join(home, 'huddle.ico'), made = path.join(home, 'icon');
  if (WIN) {
    put(file, fs.readFileSync(path.join(ROOT, 'web', 'Start-Huddle.cmd'))); put(ico, fs.readFileSync(path.join(ROOT, 'public', 'huddle.ico')));
    await reg('add', KEY, '/ve', '/d', 'URL:Huddle', '/f'); await reg('add', KEY, '/v', 'URL Protocol', '/d', '', '/f');
    await reg('add', `${KEY}\\shell\\open\\command`, '/ve', '/d', `cmd.exe /d /c start "Huddle" /min "${file}"`, '/f');
  } else if (!MAC || !fs.existsSync(appBin(home))) return;
  // Made once. If the person deletes the icon, it stays deleted.
  if (fs.existsSync(made)) return;
  if (WIN) { const r = await powershell(`${PLACES}$w=New-Object -ComObject WScript.Shell;foreach($p in $places){$s=$w.CreateShortcut($p);$s.TargetPath=$env:HUDDLE_CMD;$s.IconLocation=$env:HUDDLE_ICO;$s.WindowStyle=7;$s.Description='All your AIs, one task';$s.Save()}`, { HUDDLE_CMD: file, HUDDLE_ICO: ico }); if (r.code !== 0) return; }
  else put(macIcon(), `#!/bin/bash\n# Starts Huddle. Made by Huddle. "huddle unlink" removes it.\nNODE='${process.execPath.replaceAll("'", "'\\''")}'; [ -x "$NODE" ] || NODE=node\nexec "$NODE" "$HOME/.huddle/app/node_modules/huddle-ai/bin/huddle.js" --folder "$HOME/Huddle"\n`, 0o755);
  fs.writeFileSync(made, '');
}
export async function unregister(home) {
  if (WIN) { await reg('delete', KEY, '/f'); await powershell(`${PLACES}foreach($p in $places){if(Test-Path -LiteralPath $p){Remove-Item -LiteralPath $p}}`); }
  if (MAC) fs.rmSync(macIcon(), { force: true });
  fs.rmSync(path.join(home, 'icon'), { force: true });
}
