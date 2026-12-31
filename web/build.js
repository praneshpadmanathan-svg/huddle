// Puts the website together in dist/. Vercel runs this.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const at = (...p) => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', ...p);
fs.rmSync(at('dist'), { recursive: true, force: true });
fs.cpSync(at('site'), at('dist'), { recursive: true });
fs.copyFileSync(at('web', 'Start-Huddle.cmd'), at('dist', 'Start-Huddle.cmd'));
