// Keeps the real project safe. The helpers work in private copies held in ~/.huddle;
// nothing in the project folder changes until the person presses Apply.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NOT_NOTES = ['--', '.', ':(exclude)_huddle'];
const SKIP = ['node_modules/', '.venv/', 'venv/', '__pycache__/', '.next/', '.DS_Store', '.env', '.env.*', '!.env.example', '*.pem', '*.key'];

function git(args, { cwd, raw = false, okCodes = [0], signal } = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  const set = ['core.hooksPath=/dev/null', 'user.name=Huddle', 'user.email=huddle@localhost', 'commit.gpgsign=false', 'core.autocrlf=false', 'core.safecrlf=false', 'core.longpaths=true', 'core.quotepath=false', 'gc.auto=0'];
  return new Promise((resolve, reject) => execFile('git', [...set.flatMap(s => ['-c', s]), ...args],
    { cwd, env, signal, maxBuffer: 256 * 1024 * 1024, encoding: raw ? 'buffer' : 'utf8', windowsHide: true },
    (e, out, err) => {
      const code = e ? e.code : 0;
      if (code === 'ENOENT') return reject(new Error('Git is needed. Install it from https://git-scm.com and try again.'));
      if (!okCodes.includes(code)) return reject(new Error(String(err || e.message).trim().split('\n').slice(-3).join(' ')));
      resolve(raw ? out : out.trimEnd());
    }));
}

export function checkFolder(folder) {
  if (!folder || !path.isAbsolute(folder)) throw new Error('Pick a project folder first.');
  const real = fs.existsSync(folder) && fs.statSync(folder).isDirectory() && fs.realpathSync(folder);
  if (!real) throw new Error(`There is no folder at ${folder}`);
  if (real === fs.realpathSync(os.homedir()) || real === path.parse(real).root) throw new Error('Pick one project folder, not your whole home folder or drive.');
  return real;
}

const JUNK = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|composer\.lock)|\.(min\.(js|css)|map|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|pdf|zip|mp[34]|csv)(\s|$)/i;

const blobSha = buf => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

export class Workspace {
  constructor(folder, dir) {
    Object.assign(this, { folder, dir, store: path.join(dir, 'store.git'), main: path.join(dir, 'result') });
    this.lock = Promise.resolve();
  }
  g(...args) { return git([`--git-dir=${this.store}`, ...args]); }
  copy(...args) { return git([`--git-dir=${this.store}`, 'worktree', 'add', '-q', ...args], { signal: this.signal }); }

  // A follow-up starts from the earlier result, so nothing has to be put in the folder first.
  // Copying a big folder can take minutes, so `signal` can stop it.
  async create(from, signal) {
    this.signal = signal;
    fs.mkdirSync(this.dir, { recursive: true });
    await git(['init', '-q', '--bare', '--object-format=sha1', this.store]);
    fs.mkdirSync(path.join(this.store, 'info'), { recursive: true });
    fs.writeFileSync(path.join(this.store, 'info', 'exclude'), SKIP.join('\n') + '\n');
    fs.writeFileSync(path.join(this.store, 'info', 'attributes'), '* -text -filter -ident -working-tree-encoding\n');
    if (from) {
      await this.g('fetch', '-q', '--no-tags', from.store, 'result:refs/heads/result'); this.base = from.base;
      await this.copy(this.main, 'result'); return;
    }
    const w = [`--git-dir=${this.store}`, `--work-tree=${this.folder}`];
    await git([...w, 'add', '-A'], { cwd: this.folder, signal });
    const tree = await git([...w, 'write-tree'], { cwd: this.folder });
    this.base = await this.g('commit-tree', tree, '-m', 'Start');
    await this.copy('-b', 'result', this.main, this.base);
  }

  async branch(id) {
    const dir = path.join(this.dir, 'helpers', id);
    await this.serial(() => this.copy('-f', '-B', `helper-${id}`, dir, 'result'));
    fs.mkdirSync(path.join(dir, '_huddle'), { recursive: true });
    return dir;
  }

  // Git work on the shared result happens one step at a time.
  serial(fn) { const p = this.lock.then(fn, fn); this.lock = p.catch(() => {}); return p; }

  async touched(dir) { return !!(await git(['status', '--porcelain', ...NOT_NOTES], { cwd: dir })); }

  async save(dir, message) {
    await git(['add', '-A', ...NOT_NOTES], { cwd: dir });
    if (await git(['diff', '--cached', '--name-only'], { cwd: dir })) await git(['commit', '-q', '-m', message.slice(0, 200)], { cwd: dir });
    return git(['rev-parse', 'HEAD'], { cwd: dir });
  }

  // Joins a helper's work into the result. `resolve(files)` is called when two helpers changed the same lines.
  join(dir, message, resolve) {
    return this.serial(async () => {
      const from = await git(['merge-base', 'result', await this.save(dir, message)], { cwd: dir });
      const head = await git(['rev-parse', 'HEAD'], { cwd: dir });
      const files = (await git(['diff', '--name-only', from, head], { cwd: dir })).split('\n').filter(Boolean);
      if (!files.length) return { files, conflict: false };
      const cwd = this.main;
      const failed = await git(['merge', '-q', '--no-ff', '-m', message.slice(0, 200), head], { cwd }).then(() => null, e => e);
      if (!failed) return { files, conflict: false };
      const clash = (await git(['diff', '--name-only', '--diff-filter=U'], { cwd })).split('\n').filter(Boolean);
      try {
        if (!clash.length) throw failed;
        await resolve(clash);
        for (const f of clash) {
          const p = path.join(cwd, f);
          if (fs.existsSync(p) && /^(<{7}|>{7}) /m.test(fs.readFileSync(p, 'utf8'))) throw new Error(`${f} still has clashing edits`);
        }
        await git(['add', '-A', ...NOT_NOTES], { cwd });
        await git(['commit', '-q', '--no-edit'], { cwd });
        return { files, conflict: true };
      } catch (e) {
        await git(['merge', '--abort'], { cwd }).catch(() => git(['reset', '-q', '--hard', 'result'], { cwd }));
        await git(['clean', '-fdq', '-e', '_huddle'], { cwd });
        throw new Error(`Could not combine this work: ${e.message}`);
      }
    });
  }

  // A short list of what is in the project, so the planning AI doesn't have to go looking.
  async list(limit = 5000) {
    const all = (await this.g('ls-tree', '-r', '--name-only', 'result')).split('\n').filter(f => f && !JUNK.test(f)); let out = '', n = 0;
    for (const f of all) { if (out.length + f.length > limit) break; out += `${f}\n`; n++; }
    return all.length ? out + (n < all.length ? `and ${all.length - n} more files` : '') : 'The folder is empty.';
  }

  // The changes as text for the checking AI, without lock files and other noise.
  async changes(limit = 24000) {
    const text = (await this.diff()).text.split(/^(?=diff --git )/m).filter(c => !JUNK.test(c.slice(0, c.indexOf('\n')))).join('');
    return text.length > limit ? `${text.slice(0, limit)}\n(The rest is cut off. Say in your answer that it wasn't checked.)` : text;
  }

  // The helpers' own copies aren't needed once their work is combined.
  async tidy() { fs.rmSync(path.join(this.dir, 'helpers'), { recursive: true, force: true, maxRetries: 3 }); await this.g('worktree', 'prune'); }

  async diff() {
    const nums = await this.g('diff', '--numstat', '--no-renames', '-z', this.base, 'result');
    const files = nums.split('\0').filter(Boolean).map(l => { const [a, d, ...p] = l.split('\t'); return { path: p.join('\t'), added: +a || 0, removed: +d || 0, binary: a === '-' }; });
    const text = await this.g('diff', '--no-color', '--no-ext-diff', '--no-renames', this.base, 'result');
    return { files, text: text.length > 600000 ? text.slice(0, 600000) + '\n… the rest is too long to show here' : text };
  }

  // Copies the changes between two saved points into the project. If the person edited one of
  // those files in the meantime, nothing is written and the clashing files are returned.
  async write(from, to) {
    const names = (await this.g('diff', '--name-only', '--no-renames', '-z', from, to)).split('\0').filter(Boolean);
    const entry = async (ref, f) => { const l = await this.g('ls-tree', '-z', ref, '--', `:(literal)${f}`); const m = l.match(/^(\d+) (\w+) ([0-9a-f]+)\t/); return m && { mode: m[1], sha: m[3] }; };
    const root = fs.realpathSync(this.folder), plan = [], clash = [], skipped = [];
    for (const f of names) {
      const file = path.join(root, f), a = await entry(from, f), b = await entry(to, f);
      if ([a, b].some(x => x && !x.mode.startsWith('100'))) { skipped.push(f); continue; }
      let up = path.dirname(file); while (!fs.existsSync(up)) up = path.dirname(up);
      const inside = path.relative(root, fs.realpathSync(up));
      if (inside.startsWith('..') || path.isAbsolute(inside)) { skipped.push(f); continue; }
      const st = fs.lstatSync(file, { throwIfNoEntry: false });
      const now = st ? (st.isFile() ? blobSha(fs.readFileSync(file)) : 'other') : undefined;
      if (now === b?.sha) continue;
      if (now !== a?.sha) { clash.push(f); continue; }
      plan.push({ file, b });
    }
    if (clash.length) return { ok: false, clash };
    for (const { file, b } of plan) {
      if (!b) { fs.unlinkSync(file); continue; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, await git([`--git-dir=${this.store}`, 'cat-file', 'blob', b.sha], { raw: true }));
      if (b.mode === '100755') fs.chmodSync(file, 0o755);
    }
    return { ok: true, count: plan.length, skipped };
  }
  apply() { return this.write(this.base, 'result'); }
  undo() { return this.write('result', this.base); }
}
