// A small log in ~/.huddle/huddle.log, so a start that goes wrong can be explained afterwards.
// It never holds the page's key or what you asked the AIs to do.
import fs from 'node:fs';
import path from 'node:path';

const MAX = 64 * 1024; let file = null;

export const logTo = home => { file = path.join(home, 'huddle.log'); };
export function log(text) {
  if (!file) return;
  try {
    let old = 0; try { old = fs.statSync(file).size; } catch { /* first line */ }
    if (old > MAX) fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(-MAX / 2).replace(/^.*\n/, ''));
    fs.appendFileSync(file, `${new Date().toISOString()} [${process.pid}] ${String(text).replace(/[0-9a-f]{48}/g, '(key)').slice(0, 1500)}\n`, { mode: 0o600 });
  } catch { /* a full or locked disk must not stop Huddle */ }
}
// What went wrong and where. Text in double quotes may come from a task, so it's left out.
export const describe = e => [`${e?.code || e?.name || 'Error'}: ${String(e?.message ?? e).split('\n')[0].replace(/"[^"]*"?/g, '"..."').slice(0, 300)}`, ...String(e?.stack || '').split('\n').filter(l => /^\s+at /.test(l)).slice(0, 4).map(l => l.trim())].join(' | ');
