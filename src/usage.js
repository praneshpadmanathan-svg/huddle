// A running record of tokens per AI, kept in ~/.huddle/usage.jsonl on this computer.
import fs from 'node:fs';
import path from 'node:path';

export class Usage {
  constructor(home) {
    this.file = path.join(home, 'usage.jsonl'); this.rows = []; this.limits = {};
    try { this.rows = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch { /* first run */ }
  }
  add(run, ai, usage) {
    for (const u of usage) { const r = { t: Date.now(), run, ai, ...u }; this.rows.push(r); fs.appendFileSync(this.file, JSON.stringify(r) + '\n'); }
  }
  setLimit(ai, l) { (this.limits[ai] ||= {})[l.label] = { ...l, seen: Date.now() }; }
  total(filter) {
    const out = {};
    for (const r of this.rows) if (filter(r)) {
      const o = out[r.ai] ||= { input: 0, cached: 0, output: 0, cost: null, models: {} };
      o.input += r.input; o.cached += r.cached; o.output += r.output;
      if (r.cost != null) o.cost = (o.cost || 0) + r.cost;
      o.models[r.model] = (o.models[r.model] || 0) + r.input - r.cached + r.output;
    }
    return out;
  }
  summary(run) {
    const day = new Date(); day.setHours(0, 0, 0, 0);
    const now = Date.now() / 1000, limits = {};
    for (const [ai, l] of Object.entries(this.limits)) limits[ai] = Object.values(l).filter(x => !x.resetsAt || x.resetsAt > now);
    return { run: this.total(r => r.run === run), today: this.total(r => r.t >= +day), week: this.total(r => r.t >= Date.now() - 7 * 864e5), limits };
  }
}
