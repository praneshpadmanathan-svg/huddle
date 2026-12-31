// Windows only: keeps a copy of Huddle in ~/.huddle/app so it starts fast, and lets the website's
// Open Huddle button start it (huddle:// links). `huddle unlink` takes both away.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { quick, which } from './spawn.js';

const KEY = 'HKCU\\Software\\Classes\\huddle', SOURCE = 'github:praneshpadmanathan-svg/huddle';
const reg = (...a) => quick('reg.exe', a);

// The link only starts Huddle. Whatever a web page puts after huddle:// is ignored.
export async function register(home) {
  const file = path.join(home, 'Start-Huddle.cmd');
  fs.copyFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'Start-Huddle.cmd'), file);
  await reg('add', KEY, '/ve', '/d', 'URL:Huddle', '/f'); await reg('add', KEY, '/v', 'URL Protocol', '/d', '', '/f');
  await reg('add', `${KEY}\\shell\\open\\command`, '/ve', '/d', `cmd.exe /d /c start "Huddle" /min "${file}"`, '/f');
}
export const unregister = () => reg('delete', KEY, '/f');

// Installs or refreshes the copy, at most once a day, while Huddle is already running.
export async function keepFresh(home) {
  const app = path.join(home, 'app'), stamp = path.join(app, 'updated');
  try { if (Date.now() - fs.statSync(stamp).mtimeMs < 864e5) return; } catch { /* first time */ }
  const npm = which('npm'); if (!npm) return;
  fs.mkdirSync(app, { recursive: true }); if (!fs.existsSync(path.join(app, 'package.json'))) fs.writeFileSync(path.join(app, 'package.json'), '{"private":true}');
  const r = await quick(npm, ['install', '--no-audit', '--no-fund', '--loglevel=error', SOURCE], { cwd: app, timeout: 5 * 60e3 });
  if (r.code === 0) fs.writeFileSync(stamp, '');
}
