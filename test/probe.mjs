import { PROVIDERS, findBin, planEnv, checkOne } from '../src/providers.js'; import { install } from '../src/setup.js'; import { quick } from '../src/spawn.js';
for (const [id, list] of [['gemini', [['--help'], ['login', '--help'], ['login', '--status'], ['models'], ['login']]], ['grok', [['models']]]]) {
  try { if (!findBin(id)) await install(id); } catch (e) { console.log(id, e.message); continue; }
  console.log(id, findBin(id));
  for (const a of list) { const t = Date.now(), r = await quick(findBin(id), a, { env: planEnv() }); console.log(`--- ${a.join(' ')}: code ${r.code}, ${Date.now() - t} ms\n${r.out.slice(0, 6000)}\n[err] ${r.err.slice(0, 1500)}`); }
}
for (const id of ['claude', 'codex', 'gemini', 'grok']) { const t = Date.now(); console.log(id, (await checkOne(id)).signedIn, Date.now() - t, 'ms'); }
