// Opens Start-Huddle.cmd like a person would, on a real Windows computer. Run by GitHub Actions.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = path.join(os.homedir(), '.huddle'), downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'My Downloads ')), file = path.join(downloads, 'Start-Huddle.cmd');
fs.copyFileSync(new URL('../web/Start-Huddle.cmd', import.meta.url), file);
const up = () => fetch('http://127.0.0.1:4180/').then(r => r.ok, () => false), wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, fn, s = 180) => { for (let i = 0; i < s * 2; i++) { if (await fn()) return console.log(`ok: ${what}`); await wait(500); } throw new Error(`Never happened: ${what}`); };
const ps = s => execFileSync('powershell.exe', ['-NoProfile', '-Command', s], { encoding: 'utf8' }).trim();
const open = () => { const c = spawn('cmd.exe', ['/d', '/c', file], { windowsHide: true }); c.text = ''; c.stdout.on('data', d => { c.text += d; }); c.stderr.on('data', d => { c.text += d; }); return c; };
const close = async () => { ps("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object {$_.CommandLine -like '*huddle-ai*'} | ForEach-Object {Stop-Process -Id $_.ProcessId -Force}"); await until('Huddle closed', async () => !(await up()), 20); };
let c;
try {
  let t = Date.now(); c = open(); await until('first open works', up); console.log(`  took ${Math.round((Date.now() - t) / 1000)}s`); assert.match(c.text, /Getting Huddle/);
  const icon = path.join(ps("[Environment]::GetFolderPath('Desktop')"), 'Huddle.lnk'); await until('icon on the desktop', () => fs.existsSync(icon), 60); await until('icon is finished', () => fs.existsSync(path.join(home, 'icon')), 30);
  await close();
  t = Date.now(); c = open(); await until('second open works', up, 30); console.log(`  took ${Math.round((Date.now() - t) / 1000)}s`); assert.doesNotMatch(c.text, /Getting Huddle/); console.log('ok: nothing is downloaded again');
  const twice = open(); await until('opening it twice uses the one that is running', () => /already running/.test(twice.text), 30);
  await close();
  ps(`Start-Process '${icon}'`); await until('the desktop icon opens it', up, 30); await close();
  ps("Start-Process 'huddle://open'"); await until('the website button opens it', up, 30); await close();
  execFileSync(process.execPath, [path.join(home, 'app', 'node_modules', 'huddle-ai', 'bin', 'huddle.js'), 'unlink'], { stdio: 'inherit' });
  assert.ok(!fs.existsSync(icon)); console.log('ok: unlink removes the icon');
  process.exit(0);
} catch (e) { console.log(`PROBLEM: ${e.message}\n--- window ---\n${c?.text}`); process.exit(1); }
