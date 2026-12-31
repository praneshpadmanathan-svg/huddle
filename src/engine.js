// Runs one task: plan, work side by side, combine, check, and add more helpers if needed.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PROVIDERS, AI_IDS, runAI, isLimit, isLogin, isModel } from './providers.js';
import { Workspace, checkFolder } from './workspace.js';
import * as say from './prompts.js';

const clamp = (n, lo, hi, d) => (Number.isFinite(+n) && n !== '' && n != null ? Math.min(hi, Math.max(lo, Math.round(+n))) : d);
const MODEL = /^[\w.:/@[\]-]{1,80}$/;

// Turns what the person picked into settings that are safe to use.
export function readOptions(o = {}, ready = []) {
  const mode = ['auto', 'solo', 'team'].includes(o.mode) ? o.mode : 'auto';
  const ais = {};
  for (const id of AI_IDS) {
    const a = o.ais?.[id] || {};
    if (a.model && !MODEL.test(a.model)) throw new Error(`"${a.model}" is not a valid model name.`);
    ais[id] = { on: a.on !== false && ready.includes(id), model: a.model || '', effort: PROVIDERS[id].efforts.includes(a.effort) ? a.effort : '', count: clamp(a.count, 1, 4, 1) };
  }
  const on = AI_IDS.filter(id => ais[id].on);
  if (mode !== 'solo' && !on.length) throw new Error(ready.length ? 'Switch on at least one AI first.' : 'Connect at least one AI first.');
  if (mode === 'solo' && o.solo && !ready.includes(o.solo)) throw new Error(`${PROVIDERS[o.solo]?.name || o.solo} is not connected.`);
  const solo = o.solo || on[0];
  if (!solo) throw new Error('Connect at least one AI first.');
  if (mode === 'solo') ais[solo].on = true;
  return {
    mode, ais, solo, lead: on.includes(o.lead) ? o.lead : on[0] || solo, access: o.access === 'run' ? 'run' : 'edit',
    maxHelpers: clamp(o.maxHelpers, 1, 16, 3), atOnce: clamp(o.atOnce, 1, 8, 4), maxRounds: 2, saver: o.saver !== false, verify: !!o.verify,
  };
}

// A failure in plain words. `kind` tells the page which button would fix it.
const why = (error, { ai, model }) => {
  const name = PROVIDERS[ai].name;
  if (isLimit(error)) return { kind: 'limit', ai, text: `${name} has reached its usage limit.` };
  if (model && isModel(error)) return { kind: 'model', ai, text: `${name} can't use the model "${model}".` };
  if (isLogin(error)) return { kind: 'login', ai, text: `${name} needs you to sign in again.` };
  return { kind: 'other', ai, text: error };
};
// A greeting or a short question doesn't need long thinking.
export const simple = t => t.length < 120 && !/\b(make|build|create|add|fix|write|change|update|remove|design|code|implement|turn|convert|refactor)\b/i.test(t) && (t.trim().endsWith('?') || t.trim().split(/\s+/).length <= 3);
const KEEP = 30, FIELDS = ['status', 'started', 'ended', 'summary', 'answer', 'error', 'files', 'diff', 'fix'];

export class Run extends EventEmitter {
  constructor({ task, folder, options, home, usage, models = {}, from = null }) {
    super();
    this.task = String(task || '').trim();
    if (!this.task) throw new Error('Write what you want done first.');
    this.folder = checkFolder(folder); this.o = options; this.usage = usage; this.models = models;
    this.from = from; this.parent = from?.id;
    if (from) this.before = { task: [from.before?.task, from.task].filter(Boolean).join('\nThen: ').slice(-1200), answer: from.state.answer.slice(0, 800) };
    this.id = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '') + Math.random().toString(36).slice(2, 5);
    this.dir = path.join(home, 'runs', this.id);
    this.ws = new Workspace(this.folder, this.dir);
    this.stopper = new AbortController();
    this.out = {}; this.nodes = []; this.notes = []; this.live = new Map(); this.seq = 0;
    this.state = { status: 'preparing', started: Date.now(), ended: null, summary: '', answer: '', error: '', files: [], diff: '', fix: null };
  }
  // What the AIs are told to do. A follow-up brings a short reminder, not the whole earlier conversation.
  get brief() { const b = this.before; return b ? `${this.task}\n\nThis continues earlier work in this folder.\nAsked before: ${b.task}\nResult: ${b.answer || 'Done.'}` : this.task; }
  view() {
    const { mode, lead } = this.o;
    return { id: this.id, task: this.task, folder: this.folder, mode, lead, before: this.before, parent: this.parent, ...this.state, nodes: this.nodes, notes: this.notes, out: this.out };
  }
  set(p) { Object.assign(this.state, p); this.changed(); }
  changed() { this.emit('change'); }
  stop() { this.stopper.abort(); }

  // Names the lead can hand work to: one per seat for a team, one per AI in auto.
  get seats() {
    return AI_IDS.filter(id => this.o.ais[id].on).flatMap(id => {
      const a = this.o.ais[id], n = this.o.mode === 'team' ? a.count : 1;
      return Array.from({ length: n }, (_, i) => ({ who: PROVIDERS[id].name + (n > 1 ? ` ${i + 1}` : ''), ai: id, ...a }));
    });
  }
  teamText() {
    const limits = this.usage.summary(this.id).limits;
    return this.seats.filter(s => !this.out[s.ai]).map(s => {
      const l = (limits[s.ai] || []).filter(x => x.percent != null).map(x => `${x.label} ${x.percent}% used`).join(', ');
      const m = this.o.mode === 'auto' && !s.model && this.models[s.ai]?.length ? ` Models: ${this.models[s.ai].slice(0, 8).map(([k, d]) => `${k} (${d})`).join('; ')}.` : '';
      return `- ${s.who}${l ? `, ${l}` : ''}.${m}`;
    }).join('\n');
  }
  seatFor(who) {
    const w = String(who || '').toLowerCase().trim();
    return this.seats.find(s => s.who.toLowerCase() === w) || this.seats.find(s => s.ai === w || w.startsWith(s.who.toLowerCase()));
  }
  nextAI(not) { return AI_IDS.find(id => id !== not && this.o.ais[id].on && !this.out[id]); }

  addNode(n) {
    const node = { id: `${++this.seq}`, kind: 'work', status: 'waiting', round: 1, after: [], says: [], files: [], usage: [], started: null, ended: null, report: '', error: '', ...n };
    this.nodes.push(node); this.changed(); return node;
  }

  // Runs one AI for a node. If that AI is out of usage, signed out or keeps failing, another one takes over.
  async ask(node, prompt, cwd, access) {
    const tried = new Set();
    for (;;) {
      node.status = 'working'; node.started ||= Date.now(); tried.add(node.ai); this.changed();
      const r = await runAI({
        ai: node.ai, model: node.model, effort: node.effort || (this.o.saver && ['claude', 'codex'].includes(node.ai) && !/haiku/.test(node.model) ? (access === 'none' || simple(this.task) ? 'low' : 'medium') : ''), access, saver: this.o.saver, cwd, signal: this.stopper.signal,
        prompt: typeof prompt === 'function' ? prompt() : prompt,
        onSay: t => { if (t && t !== node.says.at(-1)) { node.says.push(t); if (node.says.length > 60) node.says.shift(); this.changed(); } },
        onLimit: l => { this.usage.setLimit(node.ai, l); this.changed(); },
      });
      node.usage.push(...r.usage); this.usage.add(this.id, node.ai, r.usage);
      if (r.ok) return r.text;
      if (this.stopper.signal.aborted) throw new Error('Stopped');
      const name = PROVIDERS[node.ai].name;
      if (isLimit(r.error)) this.out[node.ai] = 'Hit its usage limit';
      else if (isLogin(r.error)) this.out[node.ai] = 'Needs you to sign in';
      this.problem = why(r.error, node);
      const next = AI_IDS.find(id => !tried.has(id) && this.o.ais[id].on && !this.out[id]);
      if (this.o.mode === 'solo' || !next) throw new Error(this.problem.text);
      node.says.push(`${name} stopped (${this.problem.text}). ${PROVIDERS[next].name} is taking over.`);
      Object.assign(node, { ai: next, who: `${PROVIDERS[next].name} (for ${node.who.split(' (')[0]})`, model: this.o.ais[next].model, effort: this.o.ais[next].effort });
    }
  }

  async askJson(node, prompt, cwd, field) {
    let text = await this.ask(node, prompt, cwd, 'none');
    let json = say.readJson(text, field);
    if (!json) { text = await this.ask(node, `${prompt}\n\nYour last reply had no usable JSON. Reply with only the JSON.`, cwd, 'none'); json = say.readJson(text, field); }
    return { json, text };
  }

  leadNode(kind, title, round) {
    const ai = this.out[this.o.lead] ? this.nextAI() || this.o.lead : this.o.lead;
    return this.addNode({ kind, title, round, ai, who: PROVIDERS[ai].name, model: this.o.ais[ai].model, effort: this.o.ais[ai].effort });
  }
  finish(node, status, extra = {}) { Object.assign(node, { status, ended: Date.now(), ...extra }); this.changed(); }

  addTasks(list, round, room) {
    const ids = new Map(), made = [];
    for (const t of (Array.isArray(list) ? list : []).slice(0, room)) {
      if (!t || !t.instructions) continue;
      let seat = this.seatFor(t.who);
      if (!seat || this.out[seat.ai]) { const ai = this.nextAI(); if (!ai) break; seat = this.seats.find(s => s.ai === ai); }
      const known = (this.models[seat.ai] || []).some(([k]) => k === t.model);
      const node = this.addNode({ round, title: String(t.title || t.id || 'Work').slice(0, 80), instructions: String(t.instructions), who: seat.who, ai: seat.ai, effort: seat.effort, model: seat.model || (this.o.mode === 'auto' && known ? t.model : ''), wants: t.after });
      if (t.id != null) ids.set(String(t.id), node.id);
      made.push(node);
    }
    // Only wait for tasks listed earlier, so two tasks can never wait for each other.
    made.forEach((n, i) => { const before = new Set(made.slice(0, i).map(x => x.id)); n.after = (Array.isArray(n.wants) ? n.wants : []).map(x => ids.get(String(x))).filter(x => before.has(x)); delete n.wants; });
    return made;
  }

  async work(node) {
    let dir;
    try {
      dir = await this.ws.branch(node.id);
      this.live.set(node, { dir, read: 0 }); this.board();
      const alone = this.o.mode === 'solo' || !!node.first, others = this.seats.filter(x => !this.out[x.ai]);
      const split = node.first && !this.before && this.o.maxHelpers > 1 && { max: this.o.maxHelpers, team: others.map(x => x.who).join(', ') };
      const tasks = this.nodes.filter(n => n.kind === 'work');
      const done = tasks.filter(n => n.status === 'done' || n.status === 'failed');
      const text = await this.ask(node, () => say.helperPrompt({ task: this.brief, me: node, tasks, done, access: this.o.access, alone, split }), dir, this.o.access);
      this.board(); this.live.delete(node);
      // The first AI may hand back a split instead of doing the work. That costs nothing extra when it doesn't.
      const plan = split && say.readJson(text, 'tasks');
      if (plan?.tasks?.length > 1 && !(await this.ws.touched(dir))) {
        this.set({ summary: String(plan.summary || '') }); node.split = plan.tasks;
        return this.finish(node, 'done', { kind: 'plan', title: 'Split up the task', report: this.state.summary });
      }
      node.report = text; node.status = 'combining'; this.changed();
      const r = await this.ws.join(dir, `${node.who}: ${node.title}`, async files => {
        node.says.push('Someone else changed the same lines. Fixing that now.');
        const ai = this.out[node.ai] ? this.nextAI() : node.ai;
        if (!ai) throw new Error('no AI is free to fix the clash');
        const fix = this.addNode({ kind: 'fix', title: 'Fix clashing edits', round: node.round, after: [node.id], ai, who: PROVIDERS[ai].name, model: this.o.ais[ai].model, effort: this.o.ais[ai].effort });
        try { await this.ask(fix, say.clashPrompt(files, node.title), this.ws.main, 'edit'); this.finish(fix, 'done', { files }); }
        catch (e) { this.finish(fix, 'failed', { error: e.message }); throw e; }
      });
      this.finish(node, 'done', { files: r.files });
    } catch (e) {
      this.live.delete(node);
      this.finish(node, this.stopper.signal.aborted ? 'stopped' : 'failed', { error: e.message });
    }
  }

  async workAll(nodes) {
    const busy = new Set(), left = new Set(nodes);
    while (left.size || busy.size) {
      for (const n of [...left]) {
        if (this.stopper.signal.aborted) { left.delete(n); this.finish(n, 'stopped'); continue; }
        const needs = n.after.map(id => this.nodes.find(x => x.id === id));
        if (needs.some(x => ['failed', 'stopped'].includes(x.status))) { left.delete(n); this.finish(n, 'failed', { error: 'A part it needed did not finish' }); continue; }
        if (busy.size >= this.o.atOnce || needs.some(x => x.status !== 'done')) continue;
        left.delete(n);
        const p = this.work(n).finally(() => busy.delete(p));
        busy.add(p);
      }
      if (busy.size) await Promise.race(busy);
    }
  }

  // The live board: collects each helper's notes and shows them to everyone else.
  board() {
    let fresh = false;
    for (const [node, l] of this.live) {
      let text; try { text = fs.readFileSync(path.join(l.dir, '_huddle', 'notes.md'), 'utf8'); } catch { continue; }
      const lines = text.split('\n').map(x => x.replace(/^[-*\s]+/, '').trim()).filter(x => x && !x.startsWith('#'));
      for (const x of lines.slice(l.read)) { this.notes.push({ t: Date.now(), who: node.who, ai: node.ai, text: x.slice(0, 500) }); fresh = true; }
      l.read = Math.max(l.read, lines.length);
    }
    const md = ['# Live board', '', '## Who is doing what', ...this.nodes.filter(n => n.kind === 'work').map(n => `- ${n.who}: ${n.title} (${n.status})`), '', '## Notes', ...(this.notes.length ? this.notes.slice(-60).map(n => `- ${n.who}: ${n.text}`) : ['Nothing yet.']), ''].join('\n');
    for (const l of this.live.values()) if (l.md !== md) { try { fs.writeFileSync(path.join(l.dir, '_huddle', 'board.md'), md); l.md = md; } catch { /* helper just ended */ } }
    if (fresh) this.changed();
  }

  async plan() {
    const room = Math.max(this.o.maxHelpers, this.seats.length);
    this.set({ status: 'planning' });
    const node = this.leadNode('plan', 'Split up the task', 0);
    let nodes = [];
    try {
      const { json } = await this.askJson(node, say.planPrompt({ task: this.brief, team: this.teamText(), list: await this.ws.list() }), this.ws.main, 'tasks');
      nodes = this.addTasks(json?.tasks, 1, room);
      this.set({ summary: String(json?.summary || '') });
      this.finish(node, 'done', { report: this.state.summary });
    } catch (e) { this.finish(node, this.stopper.signal.aborted ? 'stopped' : 'failed', { error: e.message }); throw e; }
    if (!nodes.length) nodes = this.addTasks([{ title: 'Do the task', who: node.ai, instructions: 'The task could not be split, so do all of it.' }], 1, 1);
    const first = [...nodes];
    for (const s of this.seats) {
      if (!this.out[s.ai] && !nodes.some(n => n.who === s.who) && nodes.length < room) {
        const [n] = this.addTasks([{ title: 'Check and fix the work', who: s.who, instructions: 'Read what the others made, check that it fits together and does what was asked, and fix mistakes you find.' }], 1, 1);
        if (n) { n.after = first.map(x => x.id); nodes.push(n); }
      }
    }
    return { nodes, room };
  }

  async go() {
    const timer = setInterval(() => this.board(), 1500);
    try {
      await this.ws.create(this.from?.state.status === 'ready' ? this.from.ws : null, this.stopper.signal); this.from = null; this.keep();
      const works = () => this.nodes.filter(n => n.kind === 'work');
      if (this.o.mode === 'solo') {
        const a = this.o.ais[this.o.solo];
        this.set({ status: 'working' });
        await this.workAll([this.addNode({ title: 'Do the task', who: PROVIDERS[this.o.solo].name, ai: this.o.solo, model: a.model, effort: a.effort })]);
      } else {
        let batch, room;
        if (this.o.mode === 'team') ({ nodes: batch, room } = await this.plan());
        else {
          // Auto: one AI simply starts on it, exactly as if you had asked it yourself.
          const n = this.leadNode('work', 'Do the task', 1); n.first = true; room = this.o.maxHelpers;
          this.set({ status: 'working' }); await this.workAll([n]);
          batch = n.split ? this.addTasks(n.split, 1, room) : [];
        }
        for (let round = 1; batch.length; round++) {
          this.set({ status: 'working' });
          await this.workAll(batch);
          if (this.stopper.signal.aborted || works().every(n => n.status !== 'done')) break;
          // The parts are already combined. Checking them again takes longer than most tasks, so it's a choice.
          if (works().length === 1 || !this.o.verify) break; // one helper was enough, so there is nothing to combine or compare
          this.set({ status: 'checking', files: (await this.ws.diff()).files });
          const left = (this.o.mode === 'team' ? room + this.seats.length : room) - works().length, last = round >= this.o.maxRounds;
          const node = this.leadNode('check', 'Check it all together', round);
          try {
            const { json, text } = await this.askJson(node, say.reviewPrompt({ task: this.brief, tasks: works(), changes: await this.ws.changes(), team: this.teamText(), left, last }), this.ws.main, 'done');
            batch = json && json.done === false && !last ? this.addTasks(json.tasks, round + 1, Math.min(left, 2)) : [];
            this.finish(node, 'done', { report: batch.length ? `Added ${batch.length} more ${batch.length === 1 ? 'helper' : 'helpers'}` : 'Done' });
            this.set({ answer: String(json?.answer || (json ? '' : text)) });
          } catch (e) { this.finish(node, 'failed', { error: e.message }); this.set({ answer: 'The final check could not run, so look over the changes yourself.' }); batch = []; }
        }
      }
      const good = works().filter(n => n.status === 'done'), d = await this.ws.diff();
      const stopped = this.stopper.signal.aborted;
      if (!good.length) return this.set({ status: stopped ? 'stopped' : 'failed', fix: stopped ? null : this.problem, error: stopped ? '' : works().find(n => n.error)?.error || 'No helper finished.' });
      const answer = this.state.answer || (good.length === 1 ? good[0].report : good.map(n => `${n.title}: ${n.report}`).join('\n\n'));
      this.set({ status: d.files.length ? 'ready' : 'answered', answer, files: d.files, diff: d.text, error: stopped ? 'Stopped early. This is what was finished.' : works().filter(n => n.status === 'failed').map(n => `${n.who} didn't finish "${n.title}": ${n.error}`).join(' ') });
    } catch (e) {
      const stopped = this.stopper.signal.aborted;
      this.set({ status: stopped ? 'stopped' : 'failed', fix: stopped ? null : this.problem, error: stopped ? '' : e.message });
    } finally {
      clearInterval(timer);
      this.set({ ended: Date.now() });
      this.keep();
      if (this.state.status === 'ready' || this.state.status === 'answered') await this.ws.tidy().catch(() => {});
    }
  }

  // Saved so a finished task is still there after Huddle is closed and opened again.
  keep() { try { fs.writeFileSync(path.join(this.dir, 'run.json'), JSON.stringify({ ...this.view(), base: this.ws.base, o: this.o, cleared: this.cleared })); } catch { /* history is optional */ } }
  static ids(home) { try { return fs.readdirSync(path.join(home, 'runs')).filter(d => /^\w+$/.test(d) && fs.existsSync(path.join(home, 'runs', d, 'run.json'))).sort().reverse(); } catch { return []; } }
  // The first versions saved less, and a file can be damaged. Those can't be opened again, so they are treated as not there.
  static read(home, id) {
    const v = JSON.parse(fs.readFileSync(path.join(home, 'runs', id, 'run.json'), 'utf8'));
    if (!v?.o?.ais || !Array.isArray(v.nodes) || !Array.isArray(v.files) || typeof v.task !== 'string' || !v.folder) throw new Error('This task was saved by an older Huddle and can\'t be opened.');
    return { ...v, notes: v.notes || [], out: v.out || {}, answer: v.answer || '', diff: v.diff || '', error: v.error || '' };
  }
  static load(home, usage, id) {
    if (!Run.ids(home).includes(id)) throw new Error('That task is no longer saved.');
    const v = Run.read(home, id), run = new Run({ task: v.task, folder: v.folder, options: v.o, home, usage }), dir = path.join(home, 'runs', id);
    Object.assign(run, { id, dir, nodes: v.nodes, notes: v.notes, out: v.out, before: v.before, parent: v.parent, cleared: v.cleared, ws: new Workspace(run.folder, dir) }); run.ws.base = v.base;
    run.state = Object.fromEntries(FIELDS.map(k => [k, v[k]]));
    if (!v.ended) Object.assign(run.state, { status: 'stopped', ended: fs.statSync(path.join(dir, 'run.json')).mtimeMs, error: 'Huddle was closed before this finished.' });
    return run;
  }
  // What to show when Huddle opens: the newest task, unless the person cleared it.
  static last(home, usage) { try { const r = Run.load(home, usage, Run.ids(home)[0]); r.view(); return r.cleared ? null : r; } catch { return null; } }
  static history(home) {
    return Run.ids(home).flatMap(id => { try { const v = Run.read(home, id); return [{ id, task: v.task, started: v.started, status: v.ended ? v.status : 'stopped', files: v.files.length, folder: v.folder }]; } catch { return []; } });
  }
  // Old copies would fill the disk, so only the newest are kept.
  static tidy(home, not) { for (const id of Run.ids(home).slice(KEEP)) if (id !== not) try { fs.rmSync(path.join(home, 'runs', id), { recursive: true, force: true }); } catch { /* next time */ } }

  async apply() {
    if (this.state.status !== 'ready') throw new Error('There is nothing to apply.');
    const r = await this.ws.apply(); if (r.ok) { this.set({ status: 'applied' }); this.keep(); } return r;
  }
  async undo() {
    if (this.state.status !== 'applied') throw new Error('There is nothing to undo.');
    const r = await this.ws.undo(); if (r.ok) { this.set({ status: 'ready' }); this.keep(); } return r;
  }
}
