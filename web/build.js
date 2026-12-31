// Puts the browser version together in dist/. Vercel runs this.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), at = (...p) => path.join(root, ...p);
fs.rmSync(at('dist'), { recursive: true, force: true });
fs.cpSync(at('public'), at('dist'), { recursive: true });
fs.cpSync(at('site'), at('dist', 'about'), { recursive: true });
fs.copyFileSync(at('src', 'prompts.js'), at('dist', 'prompts.js'));
fs.copyFileSync(at('web', 'Start-Huddle.cmd'), at('dist', 'Start-Huddle.cmd'));
fs.copyFileSync(at('web', 'preview.html'), at('dist', 'preview.html'));
const swap = (from, to, a, b) => { const s = fs.readFileSync(from, 'utf8'); if (!s.includes(a)) throw new Error(`${from} changed: ${a} is missing`); fs.writeFileSync(to, s.replaceAll(a, b)); };
swap(at('web', 'web.js'), at('dist', 'web.js'), '../src/prompts.js', './prompts.js');
swap(at('public', 'index.html'), at('dist', 'index.html'), '<body>', '<body data-web>');
swap(at('dist', 'about', 'index.html'), at('dist', 'about', 'index.html'), '<html lang="en">', '<html lang="en" data-web>');
// The page is served at /about, without a slash at the end, so its files need full addresses.
for (const p of ['logos/', 'logo.svg', 'onest.woff2']) for (const q of ['"', '(']) { const f = at('dist', 'about', 'index.html'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replaceAll(q + p, `${q}/about/${p}`)); }
