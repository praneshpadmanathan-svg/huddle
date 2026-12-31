// The local dashboard. It listens on this computer only and every request needs a one-time key.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Config } from './config.js';
import { describe, log } from './log.js';
import { Preview, firstPage, pictures } from './preview.js';
import { AI_IDS, PROVIDERS, checkOne, coolDown, readLimits, warmUp } from './providers.js';
import { Run, readOptions } from './engine.js';
import { install, login } from './setup.js';
import { Usage } from './usage.js';
import { checkFolder } from './workspace.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/onest.woff2': ['onest.woff2', 'font/woff2'], '/huddle.ico': ['huddle.ico', 'image/x-icon'], '/logo.svg': ['logo.svg', 'image/svg+xml'] };
for (const f of fs.readdirSync(path.join(PUBLIC, 'logos'))) FILES[`/logos/${f}`] = [`logos/${f}`, 'image/svg+xml'];

// Kept in memory, so an update in the background can't mix old and new files.
const READ = Object.fromEntries(Object.values(FILES).map(([f]) => [f, fs.readFileSync(path.join(PUBLIC, f))]));

const LIVE = 3; // How many tabs get live updates. The others catch up when you go back to them.

// The page's key stays the same between runs, so a bookmark or an open tab keeps working. Only you can read the file.
export function readKey(home) {
  const f = path.join(home, 'key'); try { const k = fs.readFileSync(f, 'utf8').trim(); if (/^[0-9a-f]{48}$/.test(k)) return k; } catch { /* first run */ }
  const k = crypto.randomBytes(24).toString('hex'); fs.writeFileSync(f, k, { mode: 0o600 }); return k;
}

export async function serve({ home, folder, port = 4180, demo = false, version = '', quit = null }) {
  const config = new Config(home);
  const key = readKey(home), usage = new Usage(home), listeners = new Set(), watching = {};
  let ais = AI_IDS.map(id => ({ id, name: PROVIDERS[id].name, checking: true })), run = demo ? null : Run.last(home, usage), queued = false, past = Run.history(home).length > 0, restart = null; const boot = crypto.randomUUID(); const setup = {};

  const snapshot = () => JSON.stringify({ demo, folder, past, boot, update: !!restart, ais: ais.map(a => ({ ...a, ...setup[a.id] })), run: run?.view() || null, usage: usage.summary(run?.id) });
  const push = () => { if (queued) return; queued = true; setTimeout(() => { queued = false; const s = `data: ${snapshot()}\n\n`; for (const r of listeners) r.write(s); }, 200); };
  const limits = id => readLimits(id).then(l => { l.forEach(x => usage.setLimit(id, x)); push(); }).catch(() => {});
  // One AI app that can't be checked must not hide the others.
  const looked = id => checkOne(id).catch(e => { log(`checking ${id} failed: ${describe(e)}`); const p = PROVIDERS[id]; return { id, name: p.name, app: p.app, installed: false, signedIn: false, models: p.models, efforts: p.efforts, about: p.about, setsUp: !!(p.pkg || p.script) }; });
  const check = async () => { ais = (await Promise.all(AI_IDS.map(looked))).map(a => config.mark(a)); push(); ready(); ais.filter(a => a.connected).forEach(a => limits(a.id)); return ais; };
  const preview = await new Preview().listen();
  // Opening ChatGPT's app takes seconds, so it's opened before the first task.
  const ready = () => { if (ais.some(a => a.id === 'codex' && a.connected)) Promise.resolve(warmUp()).catch(() => {}); };
  run?.on('change', () => push());
  const active = () => run && !run.state.ended;

  const api = {
    'POST /api/ping': async () => ({ huddle: true, version }),
    // A newer Huddle asks this one to make room.
    'POST /api/quit': async () => { if (!quit) throw new Error('This Huddle can\'t be closed from here.'); if (active()) throw new Error('Wait for the task to finish first.'); setTimeout(quit, 100); return {}; },
    'POST /api/clear': async () => { if (active()) throw new Error('Stop the task first.'); if (run) { run.cleared = true; run.keep(); } run = null; push(); return {}; },
    'POST /api/update': async () => { if (!restart) throw new Error('Huddle is up to date.'); if (active()) throw new Error('Wait for the task to finish first.'); setTimeout(restart, 200); return {}; },
    // What was built: the page to show, or pictures. The files come from Huddle's copy, so it works before anything is in the folder.
    'POST /api/view': async b => {
      if (!run || run.id !== b.id) throw new Error('Open that task again first.');
      const root = run.ws.main, files = run.state.files.map(f => f.path); if (!fs.existsSync(root)) return { page: '', pictures: [] };
      const page = firstPage(root, files), url = preview.open(run.id, root), to = f => url + f.split('/').map(encodeURIComponent).join('/');
      return { name: page, page: page && to(page), pictures: page ? [] : pictures(root, files).map(f => ({ name: f, url: to(f) })) };
    },
    'POST /api/reveal': async () => {
      if (!run || !fs.existsSync(run.folder)) throw new Error('That folder is gone.');
      const [bin, args] = process.platform === 'win32' ? ['explorer.exe', [run.folder]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [run.folder]];
      spawn(bin, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); return {};
    },
    'POST /api/history': async () => Run.history(home),
    'POST /api/open': async b => {
      if (active()) throw new Error('Wait for the task to finish, or stop it first.');
      if (b.id !== run?.id) { const r = Run.load(home, usage, String(b.id)); r.cleared = false; r.on('change', push); run = r; }
      push(); return {};
    },
    'POST /api/check': check,
    'POST /api/start': async b => {
      if (active()) throw new Error('A task is already running. Stop it first.');
      const ready = ais.filter(a => a.connected).map(a => a.id);
      // A follow-up builds on the open result. Trying again starts from the same place the first try did.
      if ((b.follow || b.again) && run?.id !== (b.follow || b.again)) throw new Error('Open that task again first.');
      const old = run, from = b.follow ? old : b.again && old.parent ? Run.load(home, usage, old.parent) : null;
      run = new Run({ task: b.again ? old.task : b.task, from, folder: b.follow || b.again ? old.folder : b.folder, options: readOptions(b.options, ready), home, usage, models: Object.fromEntries(ais.map(a => [a.id, a.models || []])) });
      folder = run.folder; past = true; run.on('change', push);
      const mine = run; mine.go().then(() => { new Set(mine.nodes.map(n => n.ai)).forEach(limits); Run.tidy(home, mine.id); }).catch(e => { log(`after a task: ${describe(e)}`); push(); }); push();
      return { id: run.id };
    },
    'POST /api/connect': async b => { config.connect(b.id, b.on); ais = ais.map(a => config.mark(a)); if (b.on) { ready(); limits(b.id); } push(); return {}; },
    'POST /api/add': async b => { if (demo) throw new Error('This is the demo. Start Huddle normally to add your own.'); config.add(b); await check(); return {}; },
    'POST /api/remove': async b => { if (active()) throw new Error('Wait for the task to finish first.'); config.remove(b.id); ais = ais.filter(a => a.id !== b.id); push(); return {}; },
    // Install, then sign in, then watch until the sign-in is finished.
    'POST /api/setup': async b => {
      const a = ais.find(x => x.id === b.id); if (demo) throw new Error('This is the demo. Start Huddle normally to use your plans.');
      if (!a?.setsUp) throw new Error('Huddle can\'t set this one up.'); if (setup[a.id]?.step === 'install') return {};
      const say = (step, bad = '') => { setup[a.id] = { step, bad }; push(); }, ticket = {}; watching[a.id] = ticket;
      const again = async () => { const n = config.mark(await checkOne(a.id)); ais = ais.map(x => (x.id === a.id ? n : x)); return n; };
      (async () => {
        let now = await again();
        if (!now.installed) { say('install'); await install(a.id); now = await again(); }
        if (now.signedIn !== true) {
          say('login'); await login(a.id, home);
          for (let i = 0; i < 200 && now.signedIn !== true; i++) { await new Promise(r => setTimeout(r, 3000)); if (watching[a.id] !== ticket) return; now = await again(); }
          if (now.signedIn !== true) throw new Error('The sign-in wasn\'t finished. Try again.');
        }
        config.connect(a.id, true); await again(); say(''); limits(a.id);
      })().catch(e => { if (watching[a.id] === ticket) say('', e.message); });
      return {};
    },
    'POST /api/stop': async () => { run?.stop(); return {}; },
    'POST /api/apply': async () => { if (!run) throw new Error('There is nothing to apply.'); return run.apply(); },
    'POST /api/undo': async () => { if (!run) throw new Error('There is nothing to undo.'); return run.undo(); },
    'POST /api/folders': async b => {
      const at = path.resolve(b.at || (fs.existsSync(folder) ? folder : os.homedir()));
      let all, no = ''; try { all = fs.readdirSync(at, { withFileTypes: true }); } catch (e) { throw new Error(e.code === 'ENOENT' ? `There is no folder at ${at}` : `Huddle can't open ${at}`); }
      try { checkFolder(at); } catch (e) { no = e.message; }
      const list = all.filter(d => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules').map(d => d.name).sort((x, y) => x.localeCompare(y));
      return { at, up: path.dirname(at), list, no };
    },
  };

  const server = http.createServer(async (req, res) => {
    const port = server.address()?.port, host = `127.0.0.1:${port}`, url = { pathname: req.url.split('?')[0] };
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type.startsWith('font') ? type : `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': `default-src 'self'; style-src 'self' 'unsafe-inline'; frame-src ${preview.at}; img-src 'self' ${preview.at}; frame-ancestors 'none'` }); res.end(body); };
    // Typed as localhost? The page and its key live at 127.0.0.1.
    if (req.method === 'GET' && url.pathname === '/' && req.headers.host === `localhost:${port}`) { res.writeHead(302, { location: `http://${host}/`, 'cache-control': 'no-store' }); return res.end(); }
    // A web page you visit must not be able to reach this server, whatever name it uses for it.
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`)) return send(403, '{"error":"Not allowed"}');
    if (req.method === 'GET' && Object.hasOwn(FILES, url.pathname)) { const [f, t] = FILES[url.pathname]; return send(200, READ[f] ||= fs.readFileSync(path.join(PUBLIC, f)), t); }
    if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    const given = Buffer.from(String(req.headers['x-huddle-key'] || '')), real = Buffer.from(key);
    if (given.length !== real.length || !crypto.timingSafeEqual(given, real)) return send(401, '{"error":"Open Huddle again from its desktop icon."}');
    if (req.method === 'GET' && url.pathname === '/api/live') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      // A browser allows six connections to one address, shared by all its tabs. With one open per tab, a seventh tab would never load.
      if (listeners.size >= LIVE) { const old = listeners.values().next().value; listeners.delete(old); old.end('data: {"rest":true}\n\n'); }
      res.write(`data: ${snapshot()}\n\n`); listeners.add(res); res.on('close', () => listeners.delete(res)); return;
    }
    const fn = api[`${req.method} ${url.pathname}`];
    if (!fn) return send(404, '{"error":"Not found"}');
    try {
      req.setEncoding('utf8'); let body = ''; for await (const c of req) { body += c; if (body.length > 1e6) throw new Error('That is too long.'); }
      send(200, JSON.stringify(await fn(body ? JSON.parse(body) : {})));
    } catch (e) { send(400, JSON.stringify({ error: e.message })); }
  });
  // Another app may use the port, and Windows sometimes keeps a range of ports for itself (EACCES). Then any free one will do.
  const listen = n => new Promise((ok, no) => { server.once('error', no); server.listen(n, '127.0.0.1', () => { server.off('error', no); ok(); }); });
  await listen(port).catch(e => { if (!['EADDRINUSE', 'EACCES'].includes(e.code)) throw e; log(`port ${port} can't be used (${e.code}), using another one`); return listen(0); });
  server.on('error', e => log(`server: ${describe(e)}`));
  check().catch(e => log(`checking the AIs failed: ${describe(e)}`));
  return { url: `http://127.0.0.1:${server.address().port}/#${key}`, key, server, check, updated: fn => { restart = fn; push(); }, stop: done => { run?.stop(); preview.stop(); coolDown(); server.close(done); server.closeAllConnections(); } };
}
