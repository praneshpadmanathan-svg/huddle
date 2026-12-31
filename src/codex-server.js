// Keeps ChatGPT's app open between tasks. Opening it takes several seconds, and doing that for every helper
// was most of the wait. If this way ever fails before the work starts, providers.js runs the app the ordinary way.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { log } from './log.js';
import { killTree, start } from './spawn.js';

let app = null; // { child, ready, ask(method, params), turns }

// The person's own tool servers start with the app and Huddle never uses them.
export function noServers(file = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml')) {
  try { return [...new Set([...fs.readFileSync(file, 'utf8').matchAll(/^\s*\[mcp_servers\.([\w-]+)\]/gm)].map(m => m[1]))].flatMap(n => ['-c', `mcp_servers.${n}.enabled=false`]); } catch { return []; }
}

export function warm(bin, args, env) {
  if (app) return app.ready;
  const child = start(bin, ['app-server', ...args], { env }), waiting = new Map(), turns = new Map(), me = { child, turns }; let id = 0, buf = '';
  const end = why => { if (app === me) app = null; for (const w of waiting.values()) w.no(new Error(why)); waiting.clear(); for (const t of [...turns.values()]) t.lost(why); turns.clear(); };
  const send = m => { if (child.stdin.writable) child.stdin.write(JSON.stringify(m) + '\n'); };
  me.ask = (method, params, ms = 30000) => new Promise((ok, no) => { const n = ++id, t = setTimeout(() => { waiting.delete(n); no(new Error(`${method} took too long`)); }, ms); waiting.set(n, { ok: v => { clearTimeout(t); ok(v); }, no: e => { clearTimeout(t); no(e); } }); send({ id: n, method, params }); });
  child.on('error', e => end(e.message)); child.on('exit', code => end(`ChatGPT's app closed (code ${code})`));
  child.stderr.resume(); child.unref(); for (const s of [child.stdin, child.stdout, child.stderr]) s.unref?.();
  child.stdout.setEncoding('utf8').on('data', d => {
    const parts = d.split('\n'); parts[0] = buf + parts[0]; buf = parts.pop(); if (buf.length > 5e7) buf = '';
    for (const l of parts) {
      let m; try { m = JSON.parse(l); } catch { continue; } if (!m) continue;
      if (m.method && m.id != null) send({ id: m.id, error: { code: -32601, message: 'Huddle does not answer questions' } });
      else if (m.method) { try { turns.get(m.params?.threadId)?.on(m.method, m.params); } catch { /* a message we don't know */ } }
      else { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w?.no(new Error(m.error.message || 'failed')); else w?.ok(m.result); }
    }
  });
  app = me; const t = Date.now();
  me.ready = me.ask('initialize', { clientInfo: { name: 'huddle', title: 'Huddle', version: '0.1.0' }, capabilities: null }).then(() => { send({ method: 'initialized' }); log(`ChatGPT's app is ready after ${Date.now() - t} ms`); return me; });
  me.ready.catch(e => { log(`ChatGPT's app could not be kept open: ${e.message}`); cool(me); });
  return me.ready;
}
export function cool(which = app) { if (!which) return; if (app === which) app = null; which.child.stdin.end(); killTree(which.child); }
export const isWarm = () => !!app;

// One task for one helper. Throws only when nothing has started yet, so it's safe to try the ordinary way after that.
export async function turn(me, { model, effort, access, rules, prompt, cwd, signal, timeoutMs, onItem }) {
  const look = access === 'none' || access === 'read';
  const { thread, model: used } = await me.ask('thread/start', { model: model || null, cwd, approvalPolicy: 'never', sandbox: look ? 'read-only' : 'workspace-write', baseInstructions: rules, ephemeral: true, config: access === 'none' ? { 'features.shell_tool': false } : null });
  return new Promise((ok, no) => {
    let turnId = '', text = '', usage = null, lastError = '', begun = false, over = false;
    const finish = r => { if (over) return; over = true; clearTimeout(timer); signal?.removeEventListener('abort', stop); me.turns.delete(thread.id); me.ask('thread/unsubscribe', { threadId: thread.id }, 5000).catch(() => {}); ok({ text, usage, model: used, ...r }); };
    const interrupt = error => { if (turnId) me.ask('turn/interrupt', { threadId: thread.id, turnId }, 5000).catch(() => {}); finish({ error }); };
    const stop = () => interrupt('Stopped'), timer = setTimeout(() => interrupt('Took too long and was stopped'), timeoutMs);
    signal?.addEventListener('abort', stop);
    me.turns.set(thread.id, {
      lost: why => { if (begun) finish({ error: why }); else { over = true; clearTimeout(timer); signal?.removeEventListener('abort', stop); no(new Error(why)); } },
      on(method, p) {
        if (method === 'item/started' || method === 'item/completed') { begun = true; const i = p.item || {}; if (i.type === 'agentMessage' && method === 'item/completed') text = i.text; onItem(i, method === 'item/started'); }
        if (method === 'thread/tokenUsage/updated') usage = p.tokenUsage?.total;
        if (method === 'error') lastError = p.error?.message || lastError;
        if (method === 'turn/completed') { const t = p.turn || {}; finish({ error: t.status === 'completed' ? '' : t.error?.message || lastError || 'ChatGPT stopped early' }); }
      },
    });
    me.ask('turn/start', { threadId: thread.id, input: [{ type: 'text', text: prompt, text_elements: [] }], ...(effort && { effort }) }).then(r => { turnId = r.turn?.id || ''; if (signal?.aborted) stop(); }, e => { if (begun) return; over = true; clearTimeout(timer); signal?.removeEventListener('abort', stop); me.turns.delete(thread.id); no(e); });
  });
}
