// Shows what was built. It runs at an address of its own, so a page the AIs made can't reach Huddle's page or its key.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TYPES = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', pdf: 'application/pdf', wasm: 'application/wasm', txt: 'text/plain', md: 'text/plain', csv: 'text/plain' };
const ext = f => path.extname(f).slice(1).toLowerCase(), page = f => /\.html?$/i.test(f), depth = f => f.split('/').length;
const best = list => list.filter(page).sort((a, b) => depth(a) - depth(b) || !/(^|\/)index\.html?$/i.test(a) - !/(^|\/)index\.html?$/i.test(b) || a.localeCompare(b))[0];

// The page to open first: one that was made or changed, or the project's own page when only its styles or code changed.
export function firstPage(root, files) {
  const there = files.filter(f => fs.existsSync(path.join(root, f))), made = best(there);
  if (made) { const home = path.posix.join(path.posix.dirname(made), 'index.html'); return fs.existsSync(path.join(root, home)) ? home : made; }
  if (!there.some(f => /\.(css|m?js|svg|png|jpe?g|webp|gif|json)$/i.test(f))) return '';
  return ['index.html', 'public/index.html', 'src/index.html', 'docs/index.html'].find(f => fs.existsSync(path.join(root, f))) || '';
}
export const pictures = (root, files) => files.filter(f => /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(f) && fs.existsSync(path.join(root, f))).slice(0, 12);

export class Preview {
  constructor() { this.key = crypto.randomBytes(18).toString('hex'); this.roots = new Map(); }
  async listen() {
    this.server = http.createServer((q, s) => { try { this.answer(q, s); } catch { s.writeHead(500); s.end(); } });
    await new Promise((ok, no) => { this.server.once('error', no); this.server.listen(0, '127.0.0.1', ok); }); this.server.unref();
    this.port = this.server.address().port; this.at = `http://127.0.0.1:${this.port}`; return this;
  }
  // Every task gets its own private address. The first visit swaps the key in it for a cookie, so links inside the page work as usual.
  open(id, root) { this.roots.set(id, root); return `${this.at}/_open/${this.key}/${id}/`; }
  answer(q, s) {
    const no = (code, text) => { s.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); s.end(text); };
    if (q.headers.host !== `127.0.0.1:${this.port}`) return no(403, 'Not allowed'); if (q.method !== 'GET' && q.method !== 'HEAD') return no(405, 'This is a preview, so nothing can be sent to it.');
    let at; try { at = decodeURIComponent(q.url.split(/[?#]/)[0]); } catch { return no(400, 'Not found'); }
    const m = at.match(/^\/_open\/(\w+)\/(\w+)\/(.*)$/);
    if (m && m[1] === this.key && this.roots.has(m[2])) { s.writeHead(302, { location: `/${m[3].split('/').map(encodeURIComponent).join('/')}`, 'set-cookie': `huddle_view=${this.key}.${m[2]}; HttpOnly; SameSite=Strict; Path=/`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); return s.end(); }
    const [k, id] = (/(?:^|;\s*)huddle_view=(\w+)\.(\w+)/.exec(q.headers.cookie || '') || []).slice(1), root = k === this.key && this.roots.get(id);
    if (!root) return no(403, 'Open this from Huddle.');
    if (at.split(/[\\/]/).some(x => x === '_huddle' || (x.startsWith('.') && x !== '.'))) return no(404, 'Not found');
    let file = path.join(root, at); if (at.includes('\0') || !fs.existsSync(file)) return no(404, `There is no ${at.slice(1)} in what was built.`);
    if (fs.statSync(file).isDirectory()) { if (!at.endsWith('/')) { s.writeHead(302, { location: `${encodeURI(at).replace(/^\/+/, '/')}/` }); return s.end(); } file = path.join(file, 'index.html'); if (!fs.existsSync(file)) return no(404, 'There is no page here.'); }
    const real = fs.realpathSync(file), inside = path.relative(fs.realpathSync(root), real); if (inside.startsWith('..') || path.isAbsolute(inside)) return no(404, 'Not found');
    const type = TYPES[ext(file)] || 'text/plain'; s.writeHead(200, { 'content-type': /^text|javascript|json/.test(type) ? `${type}; charset=utf-8` : type, 'content-length': fs.statSync(real).size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    if (q.method === 'HEAD') return s.end(); fs.createReadStream(real).on('error', () => s.destroy()).pipe(s);
  }
  stop() { this.server?.close(); this.server?.closeAllConnections(); }
}
