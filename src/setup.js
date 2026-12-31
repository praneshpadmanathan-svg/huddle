// Installs an AI's own app and opens its own sign-in, so nobody has to type commands.
// Apps from npm go in ~/.huddle/apps, which needs no admin rights and is easy to delete.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { APPS, PROVIDERS, findBin } from './providers.js';
import { quick, which } from './spawn.js';

const WIN = process.platform === 'win32';

export async function install(id) {
  const p = PROVIDERS[id]; let r;
  if (p.pkg) {
    const npm = which('npm') || which('npm', { PATH: path.dirname(process.execPath) }); if (!npm) throw new Error('npm is missing. Install Node.js again from nodejs.org.');
    fs.mkdirSync(APPS, { recursive: true });
    if (!fs.existsSync(path.join(APPS, 'package.json'))) fs.writeFileSync(path.join(APPS, 'package.json'), '{"private":true}');
    r = await quick(npm, ['install', '--no-audit', '--no-fund', '--loglevel=error', `${p.pkg}@latest`], { cwd: APPS, timeout: 10 * 60e3 });
  } else if (p.script) r = WIN ? await quick('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', p.script.win], { timeout: 10 * 60e3 }) : await quick('/bin/bash', ['-c', p.script.unix], { timeout: 10 * 60e3 });
  else throw new Error('Huddle can\'t install this one.');
  if (!findBin(id)) throw new Error(`It didn't install. ${(r.err || r.out).trim().split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300)}`);
}

// What the sign-in window runs. It is a visible window because some apps show a code to copy.
export function loginScript(name, bin, args, win = WIN) {
  // `call` reads the line twice, so a % in a folder name has to be written four times.
  if (win) { const q = s => s.replaceAll('%', '%%%%'); return `@echo off\r\nchcp 65001 >nul\r\ntitle Sign in to ${name}\r\necho Sign in to ${name} in the browser page that opens.\r\necho.\r\ncall "${q(bin)}" ${args.join(' ')}\r\necho.\r\necho Done. You can close this window and go back to Huddle.\r\npause >nul\r\n`; }
  const q = s => `'${s.replaceAll("'", "'\\''")}'`;
  return `#!/bin/bash\necho ${q(`Sign in to ${name} in the browser page that opens.`)}\n${q(bin)} ${args.map(q).join(' ')}\necho\necho 'Done. You can close this window and go back to Huddle.'\nread -r\n`;
}

export function login(id, home) {
  const p = PROVIDERS[id], bin = findBin(id); if (!bin) throw new Error('Install it first.');
  const file = path.join(home, `sign-in-${id}.${WIN ? 'cmd' : 'command'}`);
  fs.writeFileSync(file, loginScript(p.name, bin, p.login), { mode: 0o700 });
  const go = (cmd, args, more) => new Promise((ok, no) => { const c = spawn(cmd, args, { detached: true, stdio: 'ignore', ...more }); c.once('error', no); c.once('spawn', () => { c.unref(); ok(); }); });
  if (WIN) return go('cmd.exe', ['/d', '/s', '/c', `"start "Huddle" "${file}""`], { windowsVerbatimArguments: true });
  if (process.platform === 'darwin') return go('open', [file]);
  const term = ['x-terminal-emulator', 'gnome-terminal', 'konsole', 'xterm'].map(t => which(t)).find(Boolean);
  if (!term) throw new Error(`Open a terminal and run: ${bin} ${p.login.join(' ')}`);
  return go(term, term.endsWith('gnome-terminal') ? ['--', file] : ['-e', file]);
}
