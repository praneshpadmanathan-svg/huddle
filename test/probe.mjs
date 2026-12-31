import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { PROVIDERS, findBin, checkOne } from '../src/providers.js'; import { install } from '../src/setup.js'; import { quick } from '../src/spawn.js';
for (const id of ['claude', 'codex']) { await install(id); const t = Date.now(); console.log(id, findBin(id), (await checkOne(id)).signedIn, Date.now() - t, 'ms'); }
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lim ')); void d;
const t = Date.now(); console.log('limits', JSON.stringify(await PROVIDERS.codex.limits(findBin('codex'))), Date.now() - t, 'ms');
