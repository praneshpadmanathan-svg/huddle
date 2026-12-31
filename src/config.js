// Which AIs are connected, and any extra ones the person added. Kept in ~/.huddle/ais.json.
import fs from 'node:fs';
import path from 'node:path';
import { PROVIDERS, AI_IDS, customAI } from './providers.js';

export class Config {
  constructor(home) {
    this.file = path.join(home, 'ais.json'); this.on = {}; this.custom = [];
    try { const c = JSON.parse(fs.readFileSync(this.file, 'utf8')); this.on = c.on || {}; for (const x of c.custom || []) this.register(x); } catch { /* nothing saved yet */ }
  }
  register(c) {
    const ai = customAI(c);
    if (PROVIDERS[ai.id]) throw new Error(`There is already an AI called ${c.name}.`);
    PROVIDERS[ai.id] = ai; AI_IDS.push(ai.id); this.custom.push({ name: c.name, command: c.command }); return ai.id;
  }
  save() { fs.writeFileSync(this.file, JSON.stringify({ on: this.on, custom: this.custom }, null, 2)); }
  add(c) { const id = this.register(c); this.on[id] = true; this.save(); return id; }
  remove(id) {
    if (!PROVIDERS[id]?.custom) throw new Error('Only AIs you added yourself can be removed.');
    this.custom = this.custom.filter(c => c.name !== PROVIDERS[id].name);
    delete PROVIDERS[id]; delete this.on[id]; AI_IDS.splice(AI_IDS.indexOf(id), 1); this.save();
  }
  connect(id, on) { if (!PROVIDERS[id]) throw new Error('Unknown AI.'); this.on[id] = !!on; this.save(); }
  isOn(id) { return this.on[id] ?? !PROVIDERS[id].optIn; }
  mark(a) { const can = a.installed && a.signedIn !== false; return { ...a, custom: !!PROVIDERS[a.id].custom, connected: can && this.isOn(a.id), can }; }
}
