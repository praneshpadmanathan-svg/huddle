// Makes Huddle something you get once: a copy in ~/.huddle/app that updates itself, a desktop icon,
// and on Windows a huddle:// link for the website's Open Huddle button. `huddle unlink` takes it all away.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { log } from './log.js';
import { quick, which } from './spawn.js';

const WIN = process.platform === 'win32', MAC = process.platform === 'darwin', KEY = 'HKCU\\Software\\Classes\\huddle';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = process.env.HUDDLE_SOURCE || 'github:praneshpadmanathan-svg/huddle';
// Where to ask for the newest version. A source fixed to one version never updates.
const REMOTE = SOURCE.includes('#') ? '' : SOURCE.startsWith('git+') ? SOURCE.slice(4) : `https://github.com/${SOURCE.replace('github:', '')}.git`;
const reg = async (...a) => { const r = await quick('reg.exe', a); if (r.code !== 0) log(`reg ${a[0]} ${a[1]} failed (${r.code}): ${(r.err || r.out).trim()}`); return r; };

export const isCheckout = fs.existsSync(path.join(ROOT, '.git')); // Someone working on Huddle itself
export const appBin = home => path.join(home, 'app', 'node_modules', 'huddle-ai', 'bin', 'huddle.js');
export function installed(home) { try { return JSON.parse(fs.readFileSync(path.join(home, 'app', 'node_modules', '.package-lock.json'), 'utf8')).packages['node_modules/huddle-ai'].resolved.split('#')[1] || ''; } catch { return ''; } }
const inApp = home => { try { return fs.realpathSync(ROOT) === fs.realpathSync(path.join(home, 'app', 'node_modules', 'huddle-ai')); } catch { return false; } };

// The same files give the same version, wherever they came from.
export function version(root = ROOT) {
  const hash = crypto.createHash('sha256');
  for (const dir of ['bin', 'public', 'src', 'web']) for (const f of fs.readdirSync(path.join(root, dir), { recursive: true }).map(f => f.replaceAll('\\', '/')).sort()) { if (dir === 'web' && f !== 'Start-Huddle.cmd') continue; const at = path.join(root, dir, f); if (fs.statSync(at).isFile()) hash.update(`${dir}/${f}\n`).update(fs.readFileSync(at)); }
  return hash.digest('hex').slice(0, 12);
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const READY = 'ok'; // Only a whole copy gets this file. Start-Huddle.cmd downloads again when it's missing.
// Windows can hold a file for a moment (a virus scan, for example), so moving is tried for a while.
async function move(from, to) { for (let i = 0; ; i++) { try { return fs.renameSync(from, to); } catch (e) { if (i > 20) throw e; await wait(500); } } }

// Downloads land in ~/.huddle/new. This puts a finished one in place, so a download that stops halfway never breaks the copy you have.
export async function settle(home) {
  const fresh = path.join(home, 'new'), app = path.join(home, 'app'), old = path.join(home, 'old');
  if (!fs.existsSync(path.join(fresh, 'node_modules', '.package-lock.json')) || !fs.existsSync(path.join(fresh, 'node_modules', 'huddle-ai', 'bin', 'huddle.js'))) throw new Error('The download is not complete. Check your internet, then open Huddle again.');
  fs.writeFileSync(path.join(fresh, READY), ''); fs.rmSync(old, { recursive: true, force: true });
  try {
    if (fs.existsSync(app)) await move(app, old);
    try { await move(fresh, app); } catch (e) { if (fs.existsSync(old)) fs.renameSync(old, app); throw e; }
  } catch (e) { throw new Error(`Another program is using Huddle's files (${e.code}). Close every Huddle window, or restart the computer, then open Huddle again.`); }
  try { fs.rmSync(old, { recursive: true, force: true }); } catch { /* removed next time */ }
}

// Gets the newest version while Huddle runs. Calls ready() when a restart would bring in something new.
export async function update(home, ready = () => {}) {
  const npm = which('npm'), git = which('git'), had = installed(home); if (!npm || !git) return log(`no update: ${npm ? 'Git' : 'npm'} was not found`);
  if (had) {
    if (!REMOTE) return;
    const r = await quick(git, ['ls-remote', REMOTE, 'HEAD'], { timeout: 30000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }), now = r.out.split(/\s/)[0];
    if (!/^[0-9a-f]{40}$/.test(now)) return log(`no update: could not ask for the newest version. ${r.err.trim()}`);
    if (now === had) return;
  }
  const fresh = path.join(home, 'new'), using = inApp(home); fs.rmSync(fresh, { recursive: true, force: true }); fs.mkdirSync(fresh, { recursive: true });
  fs.writeFileSync(path.join(fresh, 'package.json'), '{"private":true}');
  const r = await quick(npm, ['install', '--no-audit', '--no-fund', '--loglevel=error', SOURCE], { cwd: fresh, timeout: 5 * 60e3 });
  if (r.code !== 0) return log(`no update: npm stopped with ${r.code}. ${(r.err || r.out).trim().slice(0, 800)}`);
  await settle(home); log(`the saved copy is now ${installed(home).slice(0, 7)}`);
  if (using && installed(home) !== had) ready();
}

const put = (file, text, mode) => { try { if (fs.readFileSync(file).equals(Buffer.from(text))) return; } catch { /* new */ } fs.writeFileSync(file, text, { mode }); };
const macIcon = () => path.join(os.homedir(), 'Desktop', 'Huddle.command');

// Reads a Windows "User Shell Folders" export. The Desktop is often inside OneDrive, and its name can be in any language.
export function shellFolder(text, name, env = process.env) {
  const line = text.replace(/\\\r?\n\s*/g, '').split(/\r?\n/).find(l => l.startsWith(`"${name}"=`))?.slice(name.length + 3); if (!line) return '';
  const raw = line.startsWith('hex(2):') ? Buffer.from(line.slice(7).split(',').map(h => parseInt(h, 16))).toString('utf16le').replace(/\0+$/, '') : line.slice(1, -1).replaceAll('\\\\', '\\');
  return raw.replace(/%([^%]+)%/g, (all, k) => env[Object.keys(env).find(x => x.toUpperCase() === k.toUpperCase())] ?? all);
}
async function iconPlaces(home) {
  const file = path.join(home, 'folders.reg'); let text = '';
  try { await reg('export', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', file, '/y'); text = fs.readFileSync(file, 'utf16le'); } catch (e) { log(`could not read the Windows folders: ${e.message}`); }
  fs.rmSync(file, { force: true });
  return [[shellFolder(text, 'Desktop'), path.join(os.homedir(), 'Desktop')], [shellFolder(text, 'Programs'), path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs')]].map(list => list.find(d => d && path.isAbsolute(d) && fs.existsSync(d))).filter(Boolean);
}
// A plain text file, the kind games use for their icons. No script has to run to make it.
export const shortcut = ico => { const text = `[InternetShortcut]\r\nURL=huddle://open\r\nIconFile=${ico}\r\nIconIndex=0\r\n`; return /^[\x00-\x7f]*$/.test(text) ? Buffer.from(text) : Buffer.from(`\ufeff${text}`, 'utf16le'); };

// The link only starts Huddle. Whatever a web page puts after huddle:// is ignored.
export async function register(home) {
  const file = path.join(home, 'Start-Huddle.cmd'), ico = path.join(home, 'huddle.ico'), made = path.join(home, 'icon');
  if (inApp(home)) put(path.join(home, 'app', READY), ''); // It's running, so it's whole.
  if (WIN) {
    put(file, fs.readFileSync(path.join(ROOT, 'web', 'Start-Huddle.cmd'))); put(ico, fs.readFileSync(path.join(ROOT, 'public', 'huddle.ico')));
    await reg('add', KEY, '/ve', '/d', 'URL:Huddle', '/f'); await reg('add', KEY, '/v', 'URL Protocol', '/d', '', '/f');
    // Written this way, a user folder with an & or ( in its name works too.
    await reg('add', `${KEY}\\shell\\open\\command`, '/ve', '/d', `cmd.exe /d /c start "Huddle" /min cmd.exe /d /s /c ^""${file}"^"`, '/f');
  } else if (!MAC || !fs.existsSync(appBin(home))) return;
  // Made once. If the person deletes the icon, it stays deleted. One that couldn't be made is tried again next time.
  if (fs.existsSync(made)) return;
  let bad = 0; const make = (where, fn) => { try { fn(); log(`icon made: ${where}`); } catch (e) { bad++; log(`icon failed: ${where}: ${e.message}`); console.log(`  Huddle couldn't add its icon to ${path.dirname(where)}. Use Open Huddle on the website instead.`); } };
  if (WIN) {
    const places = await iconPlaces(home); if (!places.length) { bad++; log('icon failed: no Desktop or Start menu folder was found'); }
    for (const dir of places) make(path.join(dir, 'Huddle.url'), () => { fs.rmSync(path.join(dir, 'Huddle.lnk'), { force: true }); put(path.join(dir, 'Huddle.url'), shortcut(ico)); });
  } else make(macIcon(), () => put(macIcon(), `#!/bin/bash\n# Starts Huddle. Made by Huddle. "huddle unlink" removes it.\nNODE='${process.execPath.replaceAll("'", "'\\''")}'; [ -x "$NODE" ] || NODE=node\nexec "$NODE" "$HOME/.huddle/app/node_modules/huddle-ai/bin/huddle.js" --folder "$HOME/Huddle"\n`, 0o755));
  if (!bad) fs.writeFileSync(made, '');
}
export async function unregister(home) {
  if (WIN) { await reg('delete', KEY, '/f'); for (const dir of await iconPlaces(home)) for (const f of ['Huddle.url', 'Huddle.lnk']) fs.rmSync(path.join(dir, f), { force: true }); }
  if (MAC) fs.rmSync(macIcon(), { force: true });
  for (const f of ['icon', 'app', 'new', 'old']) fs.rmSync(path.join(home, f), { recursive: true, force: true });
}
