// Huddle in the browser. It does the same job as the program on your computer, but talks to each
// AI with the person's own key or OpenRouter sign-in. Keys stay in this browser.
import { readJson } from '../src/prompts.js';

const OR = 'https://openrouter.ai/api/v1/';
const DIRECT = {
  claude: { via: 'anthropic', key: 'https://console.anthropic.com/settings/keys', hint: 'sk-ant-…' },
  codex: { via: 'openai', key: 'https://platform.openai.com/api-keys', hint: 'sk-…' },
  gemini: { via: 'google', key: 'https://aistudio.google.com/apikey', hint: 'AIza…' },
  grok: { via: 'xai', key: 'https://console.x.ai', hint: 'xai-…' },
};
const NAMES = { claude: 'Claude', codex: 'ChatGPT', gemini: 'Gemini', grok: 'Grok', deepseek: 'DeepSeek', kimi: 'Kimi', qwen: 'Qwen', mistral: 'Mistral' };
const MAKER = { claude: 'anthropic/', codex: 'openai/', gemini: 'google/gemini', grok: 'x-ai/', deepseek: 'deepseek/', kimi: 'moonshotai/', qwen: 'qwen/', mistral: 'mistralai/' };
const LIKES = { claude: /sonnet/, codex: /sol$|^(openai\/)?gpt-[\d.]+$/, gemini: /[\d.]+-flash$/, grok: /grok-[\d.]+$/, deepseek: /chat|v[\d.]+/, kimi: /k[\d.]+/, qwen: /max|plus|coder/, mistral: /large|medium/ };
const ODD = /audio|image|realtime|search|transcri|tts|embed|moderat|instruct|vision|guard|live|robot|computer|veo|imagen|lyria|aqa|whisper|dall|sora|codex|-pro$|preview|latest|\d{4}-\d\d-\d\d|-\d{4}$/i;
const version = s => (s.match(/\d+(\.\d+)?/) || [0])[0] * 1;

// The model used unless the person picks one: a solid everyday one, newest first.
export function bestModel(id, models, freeOnly) {
  const list = freeOnly ? models.filter(m => m.endsWith(':free')) : models.filter(m => !m.endsWith(':free'));
  const clean = m => m.replace(/:free$/, ''), newest = l => [...l].sort((a, b) => version(clean(b).split('/').pop()) - version(clean(a).split('/').pop()))[0];
  return newest(list.filter(m => !ODD.test(clean(m)) && LIKES[id].test(clean(m)))) || newest(list.filter(m => !ODD.test(clean(m)))) || list[0] || '';
}

const FILES = /^<<<FILE[ \t]+(.+?)[ \t]*\r?\n([\s\S]*?)\r?\n?^>>>END[ \t]*$/gm;
export function readFiles(text) {
  const files = {}, notes = [];
  let rest = text.replace(FILES, (_, p, body) => {
    p = p.replace(/^[`"']|[`"']$/g, '').replace(/^\.?\//, '');
    if (p && p.length < 200 && !p.split(/[\\/]/).includes('..') && !/^[a-z]:|^\\/i.test(p)) files[p] = body.replace(/^```[\w-]*\r?\n([\s\S]*?)\r?\n```\s*$/, '$1') + '\n';
    return '';
  });
  rest = rest.replace(/^<<<NOTE[ \t]+(.+)$/gm, (_, n) => { notes.push(n.slice(0, 500)); return ''; });
  return { files, notes, report: rest.replace(/\n{3,}/g, '\n\n').trim() };
}

export const isLimit = (m, status) => [402, 429].includes(status) || /rate.?limit|quota|credit|billing|exhausted|too many requests/i.test(m || '');

// Reads a streamed reply line by line, whichever AI it comes from.
async function* events(res) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
  for (;;) {
    const { value, done } = await reader.read(); buf += done ? '\n' : value;
    const lines = buf.split('\n'); buf = lines.pop();
    for (const l of lines) if (l.startsWith('data:')) { const d = l.slice(5).trim(); if (d && d !== '[DONE]') { try { yield JSON.parse(d); } catch { /* part of a keep-alive */ } } }
    if (done) return;
  }
}

export function createWeb({ store, push, fetch: go = (...a) => fetch(...a), relay = '/api/relay' }) {
  const load = (k, d) => { try { return JSON.parse(store.getItem(`huddle-${k}`)) ?? d; } catch { return d; } }, save = (k, v) => { try { store.setItem(`huddle-${k}`, JSON.stringify(v)); } catch { /* private window */ } };
  let keys = load('keys', {}), off = load('off', {}), rows = load('usage', []), direct = {}, open = null, free = false, checking = Object.keys(keys).length > 0, demo = false, run = null, files = {}, bad = {};

  const where = id => (demo ? 'demo' : keys[id] && direct[id] ? DIRECT[id].via : open?.[id]?.length ? 'openrouter' : null);
  const modelsOf = id => (demo ? [] : where(id) === 'openrouter' ? open[id] : direct[id] || []);
  const usual = id => bestModel(id, modelsOf(id), where(id) === 'openrouter' && free);
  // With OpenRouter every AI becomes possible at once, so the four best known start switched on.
  const isOn = id => !!where(id) && (demo ? !off[`demo-${id}`] : off[id] === undefined ? where(id) !== 'openrouter' || (free ? !!usual(id) : id in DIRECT) : !off[id]);
  const list = () => (checking ? [{ id: 'claude', checking: true }] : Object.keys(NAMES).filter(id => !demo || id in DIRECT).map(id => ({
    id, name: NAMES[id], can: !!where(id), connected: isOn(id), via: where(id), direct: DIRECT[id], hasKey: !!keys[id], bad: bad[id], efforts: [], models: modelsOf(id).slice(0, 80).map(m => [m, '']), usual: usual(id),
  })));
  const total = f => { const o = {}; for (const r of rows) if (f(r)) { const a = o[r.ai] ||= { input: 0, cached: 0, output: 0, cost: null }; a.input += r.input; a.output += r.output; if (r.cost != null) a.cost = (a.cost || 0) + r.cost; } return o; };
  const view = () => { const day = new Date().setHours(0, 0, 0, 0), mine = r => !!r.demo === demo; return { web: true, demo, openrouter: !!keys.openrouter, free, attached: Object.keys(files).length, ais: list(), run: run?.view() || null, usage: { run: total(r => run && r.run === run.id), today: total(r => mine(r) && r.t >= day), week: total(r => mine(r) && r.t > Date.now() - 7 * 864e5), limits: {} } }; };

  const fail = async r => { let m = ''; try { const j = await r.json(); const e = (Array.isArray(j) ? j[0] : j).error; m = e?.message || (typeof e === 'string' ? e : ''); } catch { /* no details */ } const e = new Error(r.status === 401 || /api.?key.*(invalid|not valid|incorrect)|incorrect api key/i.test(m) ? "That key didn't work. Check that you copied all of it." : m || `It answered with an error (${r.status})`); e.status = r.status; return e; };
  const get = async (url, headers) => { let r; try { r = await go(url, { headers }); } catch { throw new Error("Couldn't reach it. Check your internet connection."); } if (!r.ok) throw await fail(r); return r.json(); };
  const claudeHeaders = k => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' });

  // Asking for the list of models is also the test that a key works.
  async function lookup(id, key) {
    const via = DIRECT[id].via; let m;
    if (via === 'anthropic') m = (await get('https://api.anthropic.com/v1/models?limit=100', claudeHeaders(key))).data.map(x => x.id);
    else if (via === 'google') m = (await get('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': key })).models.filter(x => x.supportedGenerationMethods?.includes('generateContent')).map(x => x.name.replace('models/', '')).filter(x => x.startsWith('gemini') && !/image|tts|audio|live|embed|robot|computer/.test(x));
    else m = (await get(`${relay}?to=${via}&path=models`, { 'x-key': key })).data.sort((a, b) => (b.created || 0) - (a.created || 0)).map(x => x.id).filter(x => (via === 'openai' ? /^(gpt-|o\d)/ : /^grok/).test(x) && !/audio|image|realtime|search|transcri|tts|instruct|embed/.test(x));
    if (!m.length) throw new Error('That key works, but it has no chat models.');
    direct[id] = m;
  }
  async function lookupOpen(key) {
    const me = (await get(`${OR}key`, { authorization: `Bearer ${key}` })).data; free = !!me?.is_free_tier;
    const all = (await get(`${OR}models`, {})).data.filter(m => !m.architecture?.output_modalities || m.architecture.output_modalities.includes('text')).map(m => m.id);
    open = Object.fromEntries(Object.entries(MAKER).map(([id, p]) => [id, all.filter(m => m.startsWith(p) && !/image|audio|guard|embed/.test(m))]));
  }
  async function check() {
    bad = {};
    await Promise.all(Object.entries(keys).map(([id, k]) => (id === 'openrouter' ? lookupOpen(k) : lookup(id, k)).catch(e => { bad[id] = e.message; })));
    checking = false; push();
  }

  // One question to one AI, streamed. Returns the text, and what it used.
  async function stream(id, model, messages, signal, onText) {
    if (demo) return pretend(id, messages, signal, onText);
    const via = where(id), post = (url, headers, body) => go(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const u = { model, input: 0, cached: 0, output: 0, cost: null }; let text = '', cut = false, r;
    const add = t => { if (t) { text += t; onText(text); } };
    try {
      if (via === 'anthropic') r = await post('https://api.anthropic.com/v1/messages', claudeHeaders(keys[id]), { model, max_tokens: 16000, stream: true, messages });
      else if (via === 'google') r = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, { 'x-goog-api-key': keys[id] }, { contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })) });
      else if (via === 'openrouter') r = await post(`${OR}chat/completions`, { authorization: `Bearer ${keys.openrouter}`, 'x-title': 'Huddle' }, { model, messages, stream: true, max_tokens: 16000, usage: { include: true } });
      else r = await post(`${relay}?to=${via}&path=chat/completions`, { 'x-key': keys[id] }, { model, messages, stream: true, stream_options: { include_usage: true } });
      if (!r.ok) throw await fail(r);
      for await (const e of events(r)) {
        if (e.error) { const x = new Error(e.error.message || 'It stopped with an error'); x.status = +e.error.code || 0; throw x; }
        if (via === 'anthropic') {
          const a = e.message?.usage; if (a) { u.cached = a.cache_read_input_tokens || 0; u.input = (a.input_tokens || 0) + u.cached + (a.cache_creation_input_tokens || 0); }
          add(e.delta?.text); if (e.usage) u.output = e.usage.output_tokens || u.output; if (e.delta?.stop_reason === 'max_tokens') cut = true;
        } else if (via === 'google') {
          const c = e.candidates?.[0]; for (const p of c?.content?.parts || []) if (!p.thought) add(p.text);
          if (c?.finishReason === 'MAX_TOKENS') cut = true; const m = e.usageMetadata; if (m) { u.input = m.promptTokenCount || 0; u.cached = m.cachedContentTokenCount || 0; u.output = (m.candidatesTokenCount || 0) + (m.thoughtsTokenCount || 0); }
        } else {
          const c = e.choices?.[0]; add(c?.delta?.content); if (c?.finish_reason === 'length') cut = true;
          if (e.usage) { u.input = e.usage.prompt_tokens || 0; u.output = e.usage.completion_tokens || 0; u.cached = e.usage.prompt_tokens_details?.cached_tokens || 0; if (e.usage.cost != null) u.cost = e.usage.cost; }
        }
      }
      if (!text) throw new Error('It sent back an empty reply');
      return { text, cut, usage: u };
    } catch (e) { e.usage = u; if (e instanceof TypeError) e.message = 'The connection dropped'; throw e; }
  }

  class Run {
    constructor(task, o) {
      Object.assign(this, { id: `${Date.now()}`, task, o, nodes: [], notes: [], out: {}, files: { ...files }, stopper: new AbortController(), was: { ...files } });
      this.state = { status: 'planning', started: Date.now(), ended: null, summary: '', answer: '', error: '', diff: '' };
    }
    view() { const now = this.files; return { id: this.id, task: this.task, ...this.state, nodes: this.nodes, notes: this.notes, out: this.out, files: Object.keys(now).filter(f => now[f] !== this.was[f]).sort().map(f => { const a = (this.was[f] || '').split('\n').length - 1, b = now[f].split('\n').length - 1; return { path: f, text: now[f], added: this.was[f] === undefined ? b : Math.max(1, b - a), removed: Math.max(0, a - b), changed: this.was[f] !== undefined }; }) }; }
    get seats() { return this.o.ais.flatMap(a => { const n = this.o.mode === 'team' ? a.count : 1; return Array.from({ length: n }, (_, i) => ({ ...a, who: NAMES[a.id] + (n > 1 ? ` ${i + 1}` : '') })); }); }
    free() { return this.o.ais.find(a => !this.out[a.id]); }
    node(n) { const x = { id: `${this.nodes.length + 1}`, kind: 'work', status: 'waiting', after: [], says: [], files: [], started: null, ended: null, report: '', error: '', ...n }; this.nodes.push(x); push(); return x; }
    end(n, status, more) { Object.assign(n, { status, ended: Date.now(), ...more }); push(); }
    async ask(n, prompt) {
      const tried = new Set();
      for (;;) {
        n.status = 'working'; n.started ||= Date.now(); tried.add(n.ai); n.says.push('Thinking'); push();
        let all = '';
        try {
          const messages = [{ role: 'user', content: typeof prompt === 'function' ? prompt() : prompt }];
          for (let turn = 0; ; turn++) {
            const r = await stream(n.ai, n.model || usual(n.ai), messages, this.stopper.signal, t => { const f = [...(all + t).matchAll(/^<<<FILE[ \t]+(.+?)[ \t]*$/gm)].at(-1)?.[1], say = f ? `Writing ${f}` : 'Writing'; if (n.says.at(-1) !== say) { n.says.push(say); push(); } });
            this.count(n.ai, r.usage); all += r.text;
            if (!r.cut) return all;
            if (turn === 3) throw new Error('The reply was too long to finish');
            messages.push({ role: 'assistant', content: r.text }, { role: 'user', content: 'You were cut off. Continue from exactly where you stopped, with no introduction and nothing repeated.' });
          }
        } catch (e) {
          if (e.usage) this.count(n.ai, e.usage);
          if (this.stopper.signal.aborted) throw new Error('Stopped');
          if (isLimit(e.message, e.status)) this.out[n.ai] = 'Hit its limit or is out of credit'; else if (e.status === 401) this.out[n.ai] = 'Its key stopped working';
          const next = this.o.mode !== 'solo' && this.o.ais.find(a => !tried.has(a.id) && !this.out[a.id]);
          if (!next) throw e;
          n.says.push(`${NAMES[n.ai]} stopped. ${NAMES[next.id]} is taking over.`); Object.assign(n, { ai: next.id, model: next.model, who: `${NAMES[next.id]} (for ${n.who.split(' (')[0]})` });
        }
      }
    }
    count(ai, u) { if (!u.input && !u.output) return; rows.push({ t: Date.now(), run: this.id, ai, demo: demo || undefined, ...u }); if (rows.length > 3000) rows = rows.slice(-2500); save('usage', rows); push(); }
    async json(n, prompt, field) { let j = readJson(await this.ask(n, prompt), field); if (!j) j = readJson(await this.ask(n, `${prompt}\n\nReply with only the JSON.`), field); return j; }
    lead(kind, title) { const a = this.o.ais.find(x => x.id === this.o.lead && !this.out[x.id]) || this.free() || this.o.ais[0]; return this.node({ kind, title, ai: a.id, who: NAMES[a.id], model: a.model }); }
    project(limit = 240000) { let left = limit; return Object.entries(this.files).map(([f, t]) => { if (t.length > left) return `(${f} is left out because it is too long to show)`; left -= t.length; return `<<<FILE ${f}\n${t.replace(/\n$/, '')}\n>>>END`; }).join('\n\n') || 'There are no files yet.'; }
    tasks(items, room) {
      const ids = new Map(), made = [];
      for (const t of (Array.isArray(items) ? items : []).slice(0, room)) {
        if (!t?.instructions) continue;
        const w = String(t.who || '').toLowerCase().trim(); let s = this.seats.find(x => x.who.toLowerCase() === w) || this.seats.find(x => w.startsWith(x.who.toLowerCase()));
        if (!s || this.out[s.id]) { const a = this.free(); if (!a) break; s = this.seats.find(x => x.id === a.id); }
        const n = this.node({ title: String(t.title || 'Work').slice(0, 80), instructions: String(t.instructions), who: s.who, ai: s.id, model: s.model });
        n.after = (Array.isArray(t.after) ? t.after : []).map(x => ids.get(String(x))).filter(Boolean); if (t.id != null) ids.set(String(t.id), n.id); made.push(n);
      }
      return made;
    }
    helper(n) {
      const works = this.nodes.filter(x => x.kind === 'work'), alone = this.o.mode === 'solo', done = works.filter(x => x.status === 'done');
      return `${alone ? 'Do this task completely.' : `You are ${n.who}, one of several AI helpers working on the same task at the same time.`}\n\n## The ${alone ? '' : 'whole '}task\n${this.task}\n\n${alone ? '' : `## Your part: ${n.title}\n${n.instructions}\n\n## Who is doing what\n${works.map(x => `- ${x.who}: ${x.title}`).join('\n')}\n\n${done.length ? `## What has been finished\n${done.map(x => `${x.title}: ${x.report.slice(0, 1500)}`).join('\n\n')}\n\n` : ''}${this.notes.length ? `## Notes from the others\n${this.notes.map(x => `- ${x.who}: ${x.text}`).join('\n')}\n\n` : ''}`}## The files so far\n${this.project()}\n\n## How to answer\n- Write every file you make or change in full, exactly like this, starting at the beginning of a line:\n<<<FILE path/name.ext\nthe whole file\n>>>END\n- Never shorten a file or leave out parts with a comment.${alone ? '' : '\n- Do only your part. Don\'t write files that belong to someone else.\n- To tell the others something they need, write a line like: <<<NOTE the button is #start'}\n- Web pages must work when opened directly, with no build step and nothing loaded from the internet, unless the task says otherwise.\n- You can't run code, so don't say you tested it.\n- Nobody can answer questions, so make sensible choices.\n- If the task is a question, answer it and write no files.\n- After any files, end with a short, plain message about what you did.`;
    }
    async work(n) {
      const before = { ...this.files };
      try {
        const { files: made, notes, report } = readFiles(await this.ask(n, () => this.helper(n)));
        for (const t of notes) this.notes.push({ t: Date.now(), who: n.who, ai: n.ai, text: t });
        for (const [f, text] of Object.entries(made)) {
          const now = this.files[f];
          if (now !== undefined && now !== before[f] && now !== text) {
            const x = this.node({ kind: 'fix', title: `Combine ${f}`, ai: n.ai, who: n.who, model: n.model });
            try { const b = readFiles(await this.ask(x, `Two helpers changed the same file. Combine them so both changes work together.\n\n## Version one\n<<<FILE ${f}\n${now}>>>END\n\n## Version two\n<<<FILE ${f}\n${text}>>>END\n\nReply with only the combined file, in full, in the same form.`)).files; if (!Object.keys(b).length) throw new Error(`Could not combine ${f}`); this.files[f] = Object.values(b)[0]; this.end(x, 'done', { files: [f] }); } catch (e) { this.end(x, 'failed', { error: e.message }); throw e; }
          } else this.files[f] = text;
        }
        this.end(n, 'done', { report, files: Object.keys(made) });
      } catch (e) { this.end(n, this.stopper.signal.aborted ? 'stopped' : 'failed', { error: e.message }); }
    }
    async all(list) {
      const left = new Set(list), busy = new Set();
      while (left.size || busy.size) {
        for (const n of [...left]) {
          if (this.stopper.signal.aborted) { left.delete(n); this.end(n, 'stopped'); continue; }
          const need = n.after.map(id => this.nodes.find(x => x.id === id));
          if (need.some(x => ['failed', 'stopped'].includes(x.status))) { left.delete(n); this.end(n, 'failed', { error: 'A part it needed did not finish' }); continue; }
          if (busy.size >= 6 || need.some(x => x.status !== 'done')) continue;
          left.delete(n); const p = this.work(n).finally(() => busy.delete(p)); busy.add(p);
        }
        if (busy.size) await Promise.race(busy);
      }
    }
    async go() {
      const S = this.state, works = () => this.nodes.filter(n => n.kind === 'work'), stopped = () => this.stopper.signal.aborted;
      try {
        if (this.o.mode === 'solo') { S.status = 'working'; const a = this.o.ais[0]; await this.all([this.node({ title: 'Do the task', who: NAMES[a.id], ai: a.id, model: a.model })]); }
        else {
          const team = this.o.mode === 'team', room = team ? Math.max(this.o.max, this.seats.length) : this.o.max, p = this.lead('plan', 'Split up the task');
          let batch;
          try {
            const j = await this.json(p, `You are the lead of a small team of AI helpers sharing one task. Split it up. Do not do it yourself.\n\n## The task\n${this.task}\n\n## Who you can use\n${this.seats.map(s => `- ${s.who}`).join('\n')}\n\n## The files so far\n${this.project(80000)}\n\n## How to split it\n${team ? 'The person chose this team and wants everyone working together. Give every name at least one task, and let as many as possible start at the same time.' : `Decide how many helpers this needs, from 1 to ${room}. A small task needs exactly 1. Each one costs the person money, so add one only where parts can really be done at the same time. The same AI can take several tasks.`}\nHelpers can't talk while they work, so give each its own files, and write the exact names, ids, formats and file paths that connect two parts into both sets of instructions. If the task is a question, helpers answer in words.\n\nReply with only this JSON:\n{ "summary": "one short sentence", "tasks": [ { "id": "short-id", "title": "3 to 6 words", "who": "a name from the list", "after": ["ids that must finish first"], "instructions": "everything this helper needs" } ] }`, 'tasks');
            S.summary = String(j?.summary || ''); batch = this.tasks(j?.tasks, room); this.end(p, 'done', { report: S.summary });
          } catch (e) { this.end(p, stopped() ? 'stopped' : 'failed', { error: e.message }); throw e; }
          if (!batch.length) batch = this.tasks([{ title: 'Do the task', who: p.who, instructions: 'Do all of it.' }], 1);
          if (team) { const first = batch.map(n => n.id); for (const s of this.seats) if (!this.out[s.id] && !batch.some(n => n.who === s.who)) { const [n] = this.tasks([{ title: 'Check and fix the work', who: s.who, instructions: 'Read what the others made and fix mistakes.' }], 1); if (n) { n.after = first; batch.push(n); } } }
          for (let round = 1; batch.length; round++) {
            S.status = 'working'; push(); await this.all(batch);
            if (stopped() || !works().some(n => n.status === 'done') || works().length === 1) break;
            S.status = 'checking'; const left = (team ? room + this.seats.length : room) - works().length, last = round === 3 || left < 1, c = this.lead('check', 'Check it all together');
            try {
              const j = await this.json(c, `You are the lead of a team of AI helpers. Check their combined work against the task.\n\n## The task\n${this.task}\n\n## What they reported\n${works().map(n => `- ${n.who}, ${n.title} (${n.status}): ${(n.report || n.error).slice(0, 1500)}`).join('\n')}\n\n## The files now\n${this.project()}\n\nLook for parts that don't fit together, missing pieces and mistakes.\n${last ? 'No more helpers can be added, so set "done" to true and be plain about anything unfinished.' : `If something important is wrong or missing, set "done" to false and add up to ${left} tasks. Don't add tasks for polish. You can use: ${this.seats.filter(s => !this.out[s.id]).map(s => s.who).join(', ')}.`}\n\nReply with only this JSON:\n{ "done": true, "answer": "for the person, in plain language: the answer, or what was made and how to use it, and anything unfinished or untested", "tasks": [] }\nTasks use: { "id", "title", "who", "after": [], "instructions" }`, 'done');
              batch = j && j.done === false && !last ? this.tasks(j.tasks, left) : []; S.answer = String(j?.answer || ''); this.end(c, 'done', { report: batch.length ? `Added ${batch.length} more ${batch.length === 1 ? 'helper' : 'helpers'}` : 'Done' });
            } catch (e) { this.end(c, 'failed', { error: e.message }); S.answer = 'The final check could not run, so look over the result yourself.'; batch = []; }
          }
        }
        const good = works().filter(n => n.status === 'done');
        if (!good.length) { S.status = stopped() ? 'stopped' : 'failed'; S.error = stopped() ? '' : works().find(n => n.error)?.error || 'No helper finished.'; } else { S.answer ||= good.length === 1 ? good[0].report : good.map(n => `${n.title}: ${n.report}`).join('\n\n'); if (stopped()) S.error = 'Stopped early. This is what was finished.'; S.status = this.view().files.length ? 'ready' : 'answered'; }
      } catch (e) { S.status = stopped() ? 'stopped' : 'failed'; S.error = stopped() ? '' : e.message; }
      S.ended = Date.now(); push();
    }
  }

  // The demo. No AI is called.
  async function pretend(id, messages, signal, onText) {
    const wait = s => new Promise((ok, no) => { const t = setTimeout(ok, s * 1000); signal.addEventListener('abort', () => { clearTimeout(t); no(new Error('Stopped')); }, { once: true }); });
    const p = messages[0].content, file = (f, t) => `<<<FILE ${f}\n${t}\n>>>END\n`, job = p.match(/## Your part: (.+)/)?.[1] || '';
    const page = file('index.html', '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width">\n<title>Study timer</title>\n<link rel="stylesheet" href="style.css">\n</head>\n<body>\n<main>\n<h1>Study timer</h1>\n<p id="time">25:00</p>\n<button id="start">Start</button>\n</main>\n<script src="timer.js"></script>\n</body>\n</html>');
    const js = file('timer.js', "const time = document.querySelector('#time'), start = document.querySelector('#start');\nlet left = 25 * 60, tick;\nconst show = () => { time.textContent = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`; };\nstart.onclick = () => {\n  if (tick) { clearInterval(tick); tick = null; start.textContent = 'Start'; return; }\n  start.textContent = 'Pause';\n  tick = setInterval(() => { if (left > 0) left--; else { clearInterval(tick); tick = null; } show(); }, 1000);\n};\nshow();");
    const css = file('style.css', 'body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: system-ui; background: #f6d55c; color: #151514; }\nmain { text-align: center; }\n#time { font-size: clamp(72px, 24vw, 200px); font-weight: 700; margin: 0; font-variant-numeric: tabular-nums; }\nbutton { font: inherit; font-size: 20px; padding: 14px 40px; border: 0; border-radius: 12px; background: #151514; color: #fff; cursor: pointer; }'), guide = file('README.md', '# Study timer\n\nOpen index.html and press Start.');
    let t;
    if (p.includes('Split it up.')) { await wait(1.8); const who = [...p.matchAll(/^- (.+)$/gm)].map(m => m[1]), at = i => who[i % who.length]; t = JSON.stringify({ summary: 'Four parts that can be built at the same time.', tasks: ['Build the page', 'Write the timer', 'Design the look', 'Write the guide'].map((title, i) => ({ id: `${i}`, title, who: at(i), instructions: title })) }); }
    else if (p.includes('Check their combined work')) { await wait(2); t = JSON.stringify({ done: true, answer: 'This is a demo, so no real AI was used. It made a small study timer. Press Open it to try the timer, or connect your own AIs to do real work.', tasks: [] }); }
    else {
      const [body, say] = /page/i.test(job) ? [`<<<NOTE The clock is #time and the button is #start\n${page}`, 'Built the page.'] : /timer/i.test(job) ? [js, 'Wrote the timer.'] : /look/i.test(job) ? [css, 'Styled it.'] : /guide/i.test(job) ? [guide, 'Wrote the guide.'] : /Check and fix/i.test(job) ? ['', 'Everything fits together.'] : [page + js + css + guide, 'Built a study timer.'];
      await wait(1 + Math.random()); onText(body); await wait(2.5 + Math.random() * 2.5); t = `${body}\n${say}`;
    }
    return { text: t, cut: false, usage: { model: 'demo', input: 4000 + p.length * 3, cached: 0, output: 600 + t.length, cost: null } };
  }

  const busy = () => run && !run.state.ended, b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const real = () => { if (demo) { demo = false; run = null; } };
  const calls = {
    check,
    async demo() { if (busy()) return; demo = true; run = null; push(); },
    async leave() { if (busy()) run.stopper.abort(); real(); push(); },
    async key({ id, key }) { if (busy()) throw new Error('Wait for the task to finish first.'); key = String(key || '').trim(); if (!DIRECT[id] || !/^[\x21-\x7e]{8,300}$/.test(key)) throw new Error("That doesn't look like a key. Copy it again."); real(); await lookup(id, key); keys[id] = key; delete off[id]; delete bad[id]; save('keys', keys); save('off', off); push(); },
    async forget({ id }) { if (busy()) throw new Error('Wait for the task to finish first.'); delete keys[id]; delete direct[id]; delete bad[id]; if (id === 'openrouter') open = null; save('keys', keys); push(); },
    async connect({ id, on }) { off[demo ? `demo-${id}` : id] = !on; save('off', off); push(); },
    // Sign in with OpenRouter: a one-time secret stays here, and only its fingerprint is sent.
    async signin() {
      const v = b64(crypto.getRandomValues(new Uint8Array(32))), state = b64(crypto.getRandomValues(new Uint8Array(16)));
      sessionStorage.setItem('huddle-signin', JSON.stringify({ v, state }));
      const back = `${location.origin}/?state=${state}`, c = b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
      location.href = `https://openrouter.ai/auth?callback_url=${encodeURIComponent(back)}&code_challenge=${c}&code_challenge_method=S256`;
    },
    async signedin({ code, state }) {
      let s; try { s = JSON.parse(sessionStorage.getItem('huddle-signin')); sessionStorage.removeItem('huddle-signin'); } catch { /* handled below */ }
      if (!s || s.state !== state) throw new Error("That sign-in didn't start here. Try again.");
      const r = await go(`${OR}auth/keys`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, code_verifier: s.v, code_challenge_method: 'S256' }) });
      if (!r.ok) throw new Error("OpenRouter didn't finish the sign-in. Try again."); const { key } = await r.json(); await lookupOpen(key); keys.openrouter = key; save('keys', keys); push();
    },
    async attach(list) { files = list; push(); },
    async start({ task, options: o }) {
      if (busy()) throw new Error('A task is already running. Stop it first.');
      if (!String(task || '').trim()) throw new Error('Write what you want done first.');
      const has = Object.keys(NAMES).filter(isOn), take = id => { const a = o.ais?.[id] || {}; return { id, model: demo ? '' : a.model && a.model.includes('/') === (where(id) === 'openrouter') ? a.model : usual(id), count: Math.min(4, Math.max(1, +a.count || 1)) }; };
      const ais = o.mode === 'solo' ? has.filter(id => id === (o.solo || has[0])).map(take) : has.filter(id => o.ais?.[id]?.on !== false).map(take);
      if (!ais.length) throw new Error('Connect at least one AI first.');
      run = new Run(String(task).trim(), { mode: ['solo', 'team'].includes(o.mode) ? o.mode : 'auto', ais, lead: o.lead, max: Math.min(16, Math.max(1, +o.maxHelpers || 6)) });
      run.done = run.go(); push();
    },
    async stop() { run?.stopper.abort(); },
  };
  if (checking) check();
  return { view, call: (name, body) => { if (!Object.hasOwn(calls, name)) throw new Error('That only works in the downloaded version.'); return calls[name](body || {}); }, get run() { return run; } };
}

// Opens a page the AIs made on its own: pulls its styles, scripts and pictures in from the other files.
export function wholePage(files, name) {
  const dir = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '', find = p => { const u = new URL(p, `http://x/${dir}`); return u.host === 'x' ? files[decodeURIComponent(u.pathname.slice(1))] : undefined; };
  return files[name].replace(/<link\b[^>]*?href=["']([^"']+)["'][^>]*>/gi, (m, p) => { const t = /stylesheet/i.test(m) && find(p); return t ? `<style>${t.replace(/<\/style/gi, '<\\/style')}</style>` : m; })
    .replace(/<script\b([^>]*?)\ssrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (m, a, p, b) => { const t = find(p); if (t === undefined) return m; const code = t.replace(/<\/script/gi, '<\\/script'), late = /\bdefer\b/.test(a + b) && !/module/.test(a + b); return `<script${(a + b).replace(/\b(defer|async)\b/g, '')}>${late ? `addEventListener('DOMContentLoaded',()=>{${code}\n})` : code}</script>`; })
    .replace(/(<img\b[^>]*?src=["'])([^"']+\.svg)(["'])/gi, (m, a, p, b) => { const t = find(p); return t ? `${a}data:image/svg+xml,${encodeURIComponent(t)}${b}` : m; });
}

const TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function zip(files) {
  const enc = new TextEncoder(), parts = [], dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name), d = enc.encode(text); let c = ~0; for (const b of d) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); c = ~c >>> 0;
    const head = (sig, size, extra) => { const v = new DataView(new ArrayBuffer(size)); v.setUint32(0, sig, true); const o = extra ? 2 : 0; if (extra) v.setUint16(4, 20, true); v.setUint16(4 + o, 20, true); v.setUint16(6 + o, 0x800, true); v.setUint16(12 + o, 0x5c21, true); v.setUint32(14 + o, c, true); v.setUint32(18 + o, d.length, true); v.setUint32(22 + o, d.length, true); v.setUint16(26 + o, n.length, true); if (extra) v.setUint32(42, at, true); return new Uint8Array(v.buffer); };
    dir.push(head(0x02014b50, 46, true), n); parts.push(head(0x04034b50, 30), n, d); at += 30 + n.length + d.length;
  }
  const size = dir.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22)), k = Object.keys(files).length;
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, k, true); e.setUint16(10, k, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
  return new Blob([...parts, ...dir, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
