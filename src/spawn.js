// Finds and starts the AI apps on Windows, Mac and Linux.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WIN = process.platform === 'win32';

export function which(name, env = process.env) { // The first match on PATH
  const exts = WIN ? ['.exe', '.cmd', '.bat'] : [''];
  const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  for (const dir of (env[key] || '').split(path.delimiter).filter(Boolean))
    for (const ext of exts) {
      const file = path.join(dir, name + ext);
      try {
        if (!fs.statSync(file).isFile()) continue;
        if (!WIN) fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch { /* keep looking */ }
    }
  return null;
}

// Everything that reaches a Windows .cmd file goes through cmd.exe, so only plain characters are let through.
const PLAIN = /^[\w.,:/=@[\]*+-]+$/;

// npm's .cmd files only point at the real program. Starting that directly means no quoting problems.
function behindCmd(bin) {
  try {
    for (const m of fs.readFileSync(bin, 'utf8').matchAll(/"%(?:~dp0|dp0%)\\?([^"%]+\.(?:[cm]?js|exe))"/gi)) {
      const f = path.resolve(path.dirname(bin), m[1]); if (!/[\\/]node\.exe$/i.test(f) && fs.existsSync(f)) return f;
    }
  } catch { /* not a file we can read */ }
  return bin;
}

export function start(bin, args, { cwd, env = process.env, input } = {}) {
  if (WIN && /\.cmd$/i.test(bin)) bin = behindCmd(bin);
  let file = bin, argv = args, shell = false;
  if (/\.[cm]?js$/i.test(bin)) { file = process.execPath; argv = [bin, ...args]; }
  else if (WIN && /\.(cmd|bat)$/i.test(bin)) {
    const bad = args.find(a => !PLAIN.test(a));
    if (bad !== undefined) throw new Error(`Unsafe argument: ${bad}`);
    file = `"${bin}"`; shell = true;
  }
  const child = spawn(file, argv, {
    cwd, shell, windowsHide: true, detached: !WIN, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...env, CLAUDECODE: undefined, NO_COLOR: '1' },
  });
  child.stdin.on('error', () => {});
  if (input !== undefined) child.stdin.end(input);
  return child;
}

export function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  if (WIN) { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {}); return; }
  const send = sig => { try { process.kill(-child.pid, sig); } catch { /* already gone */ } };
  send('SIGTERM');
  setTimeout(() => { if (child.exitCode === null && !child.signalCode) send('SIGKILL'); }, 3000).unref();
}

// Runs a short command and returns its output. Never throws.
export function quick(bin, args, { timeout = 15000, cwd, env, input = '' } = {}) {
  return new Promise(resolve => {
    let out = '', err = '', child;
    try { child = start(bin, args, { cwd, env, input }); }
    catch (e) { return resolve({ code: -1, out: '', err: e.message }); }
    const timer = setTimeout(() => killTree(child), timeout);
    child.stdout.setEncoding('utf8').on('data', d => { out += d; });
    child.stderr.setEncoding('utf8').on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}
