// Finds a Huddle that is already running, and makes room for a newer one.
import { quick } from './spawn.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
const post = (at, key, what, ms = 1500) => fetch(`${at}${what}`, { method: 'POST', headers: { 'x-huddle-key': key }, signal: AbortSignal.timeout(ms) }).then(async r => (r.ok ? await r.json() : null)).catch(() => null);

// Another app may use the same port and answer anything, so only Huddle's own answer counts.
export async function ping(at, key) { const r = await post(at, key, '/api/ping'); return r?.huddle === true ? r : null; }

// true: a task is running. false: it isn't. null: it can't be told.
export async function busy(at, key) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 4000);
  try {
    let text = ''; const r = await fetch(`${at}/api/live`, { headers: { 'x-huddle-key': key }, signal: stop.signal }), read = new TextDecoder();
    for await (const part of r.body) { text += read.decode(part, { stream: true }); if (text.includes('\n\n')) break; }
    const { run } = JSON.parse(text.split('\n\n')[0].replace(/^data: /, '')); return !!run && !run.ended;
  } catch { return null; } finally { clearTimeout(timer); stop.abort(); }
}

export const pidIn = (netstat, port) => Number(netstat.split('\n').map(l => l.trim().split(/\s+/)).find(c => c[1] === `127.0.0.1:${port}` && /^0\.0\.0\.0:0$/.test(c[2]))?.at(-1)) || 0;
async function pidOn(port) {
  if (process.platform === 'win32') return pidIn((await quick('netstat.exe', ['-ano', '-p', 'TCP'])).out, port);
  return Number((await quick('lsof', ['-nP', '-t', `-iTCP@127.0.0.1:${port}`, '-sTCP:LISTEN'])).out.trim().split('\n')[0]) || 0;
}

// Only for a Huddle that answered with your key and isn't working on anything. Says whether it's gone.
export async function stopRunning(at, key) {
  const gone = async () => { for (let i = 0; i < 20; i++) { if (!await ping(at, key)) return true; await wait(150); } return false; };
  if (await post(at, key, '/api/quit')) return gone();
  // Versions from before /api/quit can only be ended from outside.
  const pid = await pidOn(new URL(at).port); if (!pid || pid === process.pid) return false;
  if (process.platform === 'win32') await quick('taskkill.exe', ['/pid', String(pid), '/T', '/F']); else try { process.kill(pid, 'SIGINT'); } catch { return false; }
  return gone();
}
