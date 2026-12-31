// Installs each real app and runs it signed out. The only complaint allowed is about signing in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROVIDERS, checkOne, findBin, isLogin, runAI } from '../src/providers.js';
import { install } from '../src/setup.js';
import { quick } from '../src/spawn.js';

let bad = 0;
for (const ai of process.argv[2]?.split(',') || ['claude', 'codex', 'gemini', 'grok']) {
  try {
    if (!findBin(ai)) await install(ai);
    const c = await checkOne(ai); console.log(`${ai}: installed ${c.installed}, signed in ${c.signedIn}, ${(await quick(findBin(ai), ['--version'])).out.trim().split('\n')[0]}`);
    for (const access of ['read', 'edit', 'run']) {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'huddle app '));
      const r = await runAI({ ai, access, model: '', effort: PROVIDERS[ai].efforts[0], prompt: 'Say hi', cwd, timeoutMs: 60000 });
      const fine = !r.ok && isLogin(r.error); if (!fine) bad++;
      console.log(`  ${access}: ${fine ? 'ok' : 'PROBLEM'}: ${r.error || r.text}`);
    }
  } catch (e) { bad++; console.log(`${ai}: PROBLEM: ${e.message}`); }
}
process.exit(bad ? 1 : 0);
