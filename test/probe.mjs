import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { which } from '../src/spawn.js';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login 100% ')), mark = path.join(dir, 'ran.txt'), win = process.platform === 'win32';
const wa = win && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps'); if (win) { try { console.log('WindowsApps', fs.readdirSync(wa)); } catch (e) { console.log(e.message); } for (const n of ['winget', 'python', 'python3']) console.log('alias', n, which(n, { PATH: wa })); }
fs.writeFileSync(path.join(dir, 'codex.cmd'), `@echo %* > "%~dp0ran.txt"\r\n`); process.env.HUDDLE_CODEX_BIN = path.join(dir, 'codex.cmd');
const { login } = await import('../src/setup.js');
if (win) { await login('codex', dir); for (let i = 0; i < 40 && !fs.existsSync(mark); i++) await new Promise(r => setTimeout(r, 500)); console.log('login window ran:', fs.existsSync(mark) && fs.readFileSync(mark, 'utf8')); }
