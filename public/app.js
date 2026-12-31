'use strict';
const $ = id => document.getElementById(id);
// Builds elements. Text from AIs and files is always added as plain text, never as HTML.
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v == null) continue; if (k === 'c') e.style.setProperty('--c', v); else if (k === 'n') e.style.setProperty('--n', v); else if (k === 's') e.style.setProperty('--s', v); else if (k.startsWith('on') || k in e) e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.flat(9).filter(x => x != null && x !== false)); return e;
};
let key = location.hash.slice(1);
try { if (key) { sessionStorage.setItem('huddle-key', key); history.replaceState(null, '', '/'); } else key = sessionStorage.getItem('huddle-key') || ''; } catch { /* private window */ }

let S = { ais: [], run: null, usage: { run: {}, today: {}, week: {}, limits: {} } }, resSig = '', folder = '', firstFolder = true, seenEnd = null;
let P = { mode: 'auto', solo: '', lead: '', max: 6, access: 'edit', ais: {} };
try { P = { ...P, ...JSON.parse(localStorage.getItem('huddle') || '{}') }; } catch { /* nothing saved */ }
const keep = () => { try { localStorage.setItem('huddle', JSON.stringify(P)); } catch { /* fine without it */ } };

const COLORS = { claude: '#d97757', codex: '#151514', gemini: '#3b83f6', grok: '#151514', opencode: '#7d7d77', deepseek: '#4d6bfe', qwen: '#6156ec', kimi: '#1783ff', mistral: '#fa500f', copilot: '#1f8fd6' };
const LOGOS = ['claude', 'codex', 'gemini', 'grok', 'opencode', 'ollama', 'qwen', 'deepseek', 'kimi', 'mistral', 'copilot', 'cursor'], MORE = ['#c98f12', '#d0407e', '#1f9fb3', '#7a5cf0'];
const byId = id => S.ais.find(a => a.id === id) || { id, name: id };
// An AI the person added themselves gets a logo too when its name or model says what it is.
const brand = (a, model = '') => (LOGOS.includes(a.id) && a.id !== 'opencode' ? a.id : LOGOS.find(l => l !== 'opencode' && `${a.custom ? a.name : ''} ${model}`.toLowerCase().includes(l)) || (LOGOS.includes(a.id) ? a.id : ''));
const color = (a, model) => { const c = COLORS[brand(a, model)] || MORE[Math.max(0, S.ais.filter(x => x.custom).findIndex(x => x.id === a.id)) % MORE.length]; return c === '#151514' ? 'light-dark(#151514,#92928b)' : c; };
const tile = (a, s, model) => { const b = brand(a, model); return h('span', { className: 'tile', s: s ? `${s}px` : null }, b ? h('img', { src: `logos/${b}.svg`, alt: '' }) : (a.name || '?')[0].toUpperCase()); };
const ICONS = { go: 'M9 6l6 6-6 6', check: 'M5 12.5l4.5 4.5L19 7.5', close: 'M6 6l12 12M18 6L6 18' };
const icon = (name, cls = '') => { const NS = 'http://www.w3.org/2000/svg', e = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); e.setAttribute('viewBox', '0 0 24 24'); e.setAttribute('class', `i ${cls}`); e.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONS[name]); e.append(p); return e; };
const on = () => S.ais.filter(a => a.connected), pick = id => (P.ais[id] ||= {}), busy = () => S.run && !S.run.ended;
const active = id => (P.mode === 'solo' ? P.solo === id : pick(id).on !== false);
const num = n => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1000 ? (n / 1000).toFixed(n >= 1e5 ? 0 : 1) + 'k' : String(n || 0));
const sum = u => (u ? u.input + u.output : 0);
const clock = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };

async function call(name, body = {}) {
  if (web) { try { return (await web.call(name, body)) || {}; } finally { S = web.view(); draw(); } }
  let r; try { r = await fetch(`/api/${name}`, { method: 'POST', headers: { 'x-huddle-key': key }, body: JSON.stringify(body) }); } catch { throw new Error('Huddle is closed. Start it again in your terminal.'); }
  const j = await r.json(); if (!r.ok) throw new Error(j.error); return j;
}
const WEB = 'web' in document.body.dataset; let web = null, kit = null;
const problem = t => { $('problem').textContent = t; };

// Rolls each digit to its new value, matching digits from the right so they stay in place.
function roll(el, text) {
  if (el.dataset.v === text) return; el.dataset.v = text; el.setAttribute('aria-label', text); el.setAttribute('role', 'img');
  const old = [...el.children].reverse();
  const cells = [...text].reverse().map((ch, i) => {
    if (!/\d/.test(ch)) return h('span', {}, ch);
    const c = old[i]?.tagName === 'B' ? old[i] : h('b', {}, [...'0123456789'].map(d => h('i', {}, d)));
    requestAnimationFrame(() => requestAnimationFrame(() => { c.style.transform = `translateY(-${ch * 10}%)`; })); return c;
  });
  // Moving a digit in the page would restart its roll, so only rebuild when the shape changes.
  if (cells.length !== old.length || cells.some((c, i) => c !== old[i] && !(c.tagName === 'SPAN' && old[i]?.tagName === 'SPAN' && c.textContent === old[i].textContent))) el.replaceChildren(...cells.reverse());
}

const boxes = new Map();
function makeBox(a, n) {
  const b = { odo: h('span', { className: 'odo' }), unit: h('small'), lims: h('div', { className: 'lims' }), foot: h('button', { type: 'button', className: 'foot', onclick: () => drawSettings(a.id) }), sw: h('input', { id: `on-${a.id}`, type: 'checkbox', 'aria-label': `Use ${a.name}`, onchange: e => { if (P.mode === 'solo') P.solo = a.id; else pick(a.id).on = e.target.checked; keep(); draw(); } }), slot: h('div') };
  b.el = h('article', { className: 'ai box', n }, h('div', { className: 'head' }, b.slot, h('label', { className: 'sw' }, b.sw, h('i'))), h('h3', {}, a.name), h('div', { className: 'num' }, b.odo, b.unit), b.lims, b.foot);
  return b;
}
function drawBoxes() {
  if (S.ais.some(a => a.checking)) return;
  const U = S.usage, r = S.run, list = S.ais.filter(a => a.connected || U.run[a.id]);
  if (!on().some(a => a.id === P.solo)) P.solo = on()[0]?.id || '';
  for (const [id, b] of boxes) if (!list.some(a => a.id === id)) { b.el.remove(); boxes.delete(id); }
  if (!list.length) { if (!$('none')) $('ais').replaceChildren(h('div', { id: 'none', className: 'none box' }, h('div', { className: 'cluster' }, ['claude', 'codex', 'gemini', 'grok'].map(id => tile({ id }))), h('h2', {}, 'Connect your first AI'), h('p', {}, WEB ? 'Use the plans you already have, or pay as you go. Or see the demo first.' : 'Press Set up, sign in, and Huddle uses the plan you already have. No keys needed.'), h('div', { className: 'acts', style: 'margin:0;justify-content:center' }, h('button', { type: 'button', className: 'main', onclick: () => drawConnect() }, 'Connect an AI'), WEB ? h('button', { type: 'button', className: 'quiet', onclick: startDemo }, 'Watch the demo') : null))); return; }
  $('none')?.remove();
  list.forEach((a, n) => {
    let b = boxes.get(a.id); if (!b) { b = makeBox(a, n); boxes.set(a.id, b); $('ais').append(b.el); }
    const p = pick(a.id), mine = r ? r.nodes.filter(x => x.ai === a.id) : [], live = mine.filter(x => ['working', 'combining'].includes(x.status)), out = r?.out[a.id], used = busy() && mine.length;
    if (b.model !== `${p.model}`) { b.model = `${p.model}`; b.slot.replaceChildren(tile(a, 0, p.model)); b.el.style.setProperty('--c', color(a, p.model)); }
    b.el.classList.toggle('on', live.length > 0); b.el.classList.toggle('off', !active(a.id)); b.el.classList.toggle('used', !!used);
    b.sw.checked = active(a.id); b.sw.disabled = busy();
    if (a.custom) { b.odo.textContent = ''; b.unit.textContent = "Doesn't report its usage"; }
    else { roll(b.odo, num(sum(r ? U.run[a.id] : U.today[a.id]))); b.unit.textContent = r ? 'tokens this task' : 'tokens today'; }
    const lim = (U.limits[a.id] || []).filter(l => l.percent != null).slice(0, 2), sig = lim.map(l => l.label).join() || num(sum(U.week[a.id]));
    if (b.sig !== sig) { b.sig = sig; if (!lim.length) b.lims.replaceChildren(...(a.custom ? [] : [h('p', {}, 'Last 7 days', h('b', {}, sig))])); else b.lims.replaceChildren(...lim.map(l => h('div', {}, h('p', {}, l.label, h('b')), h('div', { className: 'meter' }, h('i'))))); }
    lim.forEach((l, i) => { const e = b.lims.children[i]; e.querySelector('b').textContent = `${l.percent}%`; e.querySelector('i').style.width = `${Math.min(100, l.percent)}%`; e.title = l.resetsAt ? `Resets ${new Date(l.resetsAt * 1000).toLocaleString()}` : ''; });
    const last = mine.at(-1), text = out || (live.length ? `${live.at(-1).says.at(-1) || 'Starting'}${live.length > 1 ? ` and ${live.length - 1} more` : ''}` : busy() && last ? (last.status === 'waiting' ? 'Waiting its turn' : last.status === 'done' ? 'Done' : last.error || 'Stopped') : `${p.model || (WEB ? (S.demo ? 'Demo' : (a.usual || '').split('/').pop() || 'Usual model') : P.mode === 'auto' ? 'Auto model' : 'Usual model')}${P.mode === 'team' && p.count > 1 ? `, ${p.count} of them` : ''}`);
    const mark = live.length ? 'dots' : busy() && last?.status === 'done' ? 'check' : 'go';
    if (b.text !== text || b.mark !== mark) { b.text = text; b.foot.title = text; if (b.mark !== mark) { b.mark = mark; b.foot.replaceChildren(h('span'), mark === 'dots' ? h('span', { className: 'dots' }, h('i'), h('i'), h('i')) : icon(mark, mark === 'check' ? 'tick' : '')); } b.foot.firstChild.textContent = text; }
    b.foot.classList.toggle('bad', !!out);
  });
}

const HELP = { auto: 'One AI looks at the task and brings in as many of the others as it needs.', solo: 'One AI does the whole thing. Pick which.', team: 'Everyone switched on works on it together, at the same time.' };
const STATUS = { preparing: 'Getting ready', planning: 'Splitting up the task', working: 'Working on it', checking: 'Checking it all together' };
function ink(first) {
  const m = $('modes'), r = m.getBoundingClientRect(), b = m.querySelector(':checked').parentElement.getBoundingClientRect(), l = b.left - r.left, right = l > (ink.l || 0); ink.l = l;
  const s = $('ink').style; s.setProperty('--tl', first ? '0s' : right ? '.5s' : '.24s'); s.setProperty('--tr', first ? '0s' : right ? '.24s' : '.5s'); s.setProperty('--l', `${l}px`); s.setProperty('--r', `${r.right - b.right}px`);
}

function drawRun() {
  const r = S.run, b = busy();
  document.body.classList.toggle('busy', !!b);
  $('go').firstChild.textContent = b ? 'Stop' : 'Start'; $('go').disabled = !b && !on().length;
  $('modehelp').textContent = b ? `${STATUS[r.status] || 'Working'}, ${clock(Date.now() - r.started)}${r.summary ? `. ${r.summary}` : ''}` : HELP[P.mode];
  document.title = b ? `${STATUS[r.status] || 'Working'} · Huddle` : 'Huddle';
  if (!r) { if ($('res')) { $('run').replaceChildren(); resSig = ''; } return; }
  if (!$('res')) $('run').replaceChildren(h('div', { id: 'res' }), h('div', { id: 'log', className: 'box' }, h('details', {}, h('summary', {}, h('h3', {}, 'What each one did')), h('div', { id: 'lanes' }), h('div', { id: 'notes' }))));
  drawLog(r);
  const s = r.id + r.status + r.ended; if (s !== resSig) { resSig = s; drawResult(r); if (r.ended && seenEnd !== r.id) { if (seenEnd !== null || !drawRun.first) $('res').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); seenEnd = r.id; } }
}
function drawLog(r) {
  if (!$('log').firstChild.open) return;
  const now = r.ended || Date.now(), span = Math.max(now - r.started, 8000);
  $('lanes').replaceChildren(...r.nodes.map(n => {
    const a = byId(n.ai), x = n.started ? (n.started - r.started) / span * 100 : 0, w = n.started ? ((n.ended || now) - n.started) / span * 100 : 0;
    const text = n.error || (n.status === 'waiting' ? 'Waiting its turn' : n.ended ? (n.kind === 'work' ? `${clock(n.ended - n.started)}${n.files.length ? `, ${n.files.join(', ')}` : ''}` : n.report || 'Done') : n.says.at(-1) || 'Starting');
    return h('div', { className: `lane ${n.kind === 'work' ? '' : 'lead'}`, c: color(a, n.model) }, h('div', { className: 'who' }, tile(a, 32, n.model), h('div', {}, h('b', {}, n.title), h('span', {}, n.who + (n.model ? `, ${n.model}` : '')))), h('div', {}, h('div', { className: 'track' }, n.started ? Object.assign(h('i'), { style: `left:${x}%;width:${w}%` }) : null), h('div', { className: `now${n.error ? ' bad' : ''}`, title: text }, text)));
  }));
  $('notes').replaceChildren(...(r.notes.length ? [h('h3', { className: 'sub' }, 'What they told each other'), ...r.notes.slice(-30).map(n => h('div', { className: 'note' }, tile(byId(n.ai), 28), h('p', {}, n.text)))] : []));
}
function drawResult(r) {
  if (!r.ended) return $('res').replaceChildren();
  const T = { ready: 'Finished', answered: 'Finished', applied: "It's in your folder", failed: "It didn't work", stopped: 'Stopped' };
  const say = h('span', { className: 'bad', role: 'alert' });
  const go = async name => { say.textContent = ''; try { const x = await call(name); if (x.clash) say.textContent = `You changed these files in the meantime, so nothing was written: ${x.clash.join(', ')}`; else if (x.skipped?.length) problem(`Left out for safety: ${x.skipped.join(', ')}`); } catch (e) { say.textContent = e.message; } };
  const chunks = r.diff.split(/^(?=diff --git )/m).filter(c => c.startsWith('diff')), n = r.files.length;
  $('res').replaceChildren(h('div', { className: 'res box' }, h('div', { className: 'top' }, h('div', {}, h('h2', {}, T[r.status]), h('p', { className: 'soft' }, `${clock(r.ended - r.started)}${n ? `, ${n} ${n === 1 ? 'file' : 'files'}` : ''}${r.status === 'ready' && !WEB ? '. Your folder has not changed yet.' : ''}`)), h('div', { className: 'cluster' }, [...new Set(r.nodes.filter(x => x.status === 'done').map(x => x.ai))].map(id => tile(byId(id), 40, pick(id).model)))),
    r.error ? h('p', { className: 'bad answer' }, r.error) : null, r.answer ? h('p', { className: 'answer' }, r.answer) : null,
    n && WEB ? h('div', { className: 'acts' }, r.files.some(f => /\.html?$/i.test(f.path)) ? h('button', { type: 'button', className: 'main', onclick: () => openPage(r) }, 'Open it') : null, h('button', { type: 'button', className: r.files.some(f => /\.html?$/i.test(f.path)) ? 'quiet' : 'main', onclick: () => download(r) }, 'Download'), say) : n ? h('div', { className: 'acts' }, r.status === 'ready' ? h('button', { type: 'button', className: 'main', onclick: () => go('apply') }, 'Put it in my folder') : r.status === 'applied' ? h('button', { type: 'button', className: 'quiet', onclick: () => go('undo') }, 'Undo') : null, say) : null,
    r.files.map((f, i) => h('details', {}, h('summary', {}, f.path, WEB ? h('span', { className: 'soft' }, f.changed ? 'Changed' : 'New') : h('span', { className: 'a' }, `+${f.added}`), f.removed && !WEB ? h('span', { className: 'r' }, `-${f.removed}`) : null), WEB ? h('pre', {}, f.text.slice(0, 200000)) : h('pre', {}, (chunks[i] || 'Too long to show here').split('\n').filter(l => !/^(diff|index|---|\+\+\+|new file|deleted file)/.test(l)).slice(0, 1500).map(l => h('i', { className: l[0] === '+' ? 'a' : l[0] === '-' ? 'r' : '' }, l || ' ')))))));
}

const box = (...kids) => { $('box').classList.remove('wide'); delete $('box').dataset.is; $('box').replaceChildren(...kids.flat().filter(Boolean)); if (!$('box').open) $('box').showModal(); };
const closer = () => h('button', { type: 'button', className: 'quiet icon', 'aria-label': 'Close', onclick: () => $('box').close() }, icon('close'));
const field = (id, label, control, small) => { control.id = id; return h('label', { className: 'f', htmlFor: id }, label, control, small ? h('small', {}, small) : null); };
const choose = (list, value, change) => h('select', { onchange: e => change(e.target.value) }, list.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t)));

function drawSettings(id) {
  const a = byId(id), p = pick(id), U = S.usage, models = a.models || [], set = (k, v) => { p[k] = v; keep(); draw(); };
  const other = p.model && !models.some(m => m[0] === p.model), cost = U.week[id]?.cost;
  const typed = h('input', { value: other ? p.model : '', autocomplete: 'off', spellcheck: false, placeholder: 'Type a model name', onchange: e => set('model', e.target.value.trim()) });
  const typing = field(`other-${id}`, 'Model name', typed); typing.hidden = models.length && !other;
  box(h('div', { className: 'top' }, h('div', { className: 'id' }, tile(a, 48, p.model), h('h2', {}, a.name)), closer()),
    a.custom ? h('p', { className: 'soft' }, "This one doesn't report its usage.") : h('div', { className: 'stats' }, [['This task', U.run], ['Today', U.today], ['7 days', U.week]].map(([t, u]) => h('p', {}, h('b', {}, num(sum(u[id]))), t))),
    cost > 0 ? h('p', { className: 'soft' }, `About $${cost.toFixed(2)} in 7 days${WEB ? '.' : ' at pay-as-you-go prices.'} ${WEB ? '' : "On a subscription you aren't charged this."}`) : null,
    models.length ? field(`model-${id}`, 'Model', choose([['', WEB ? `Usual (${a.usual})` : P.mode === 'auto' ? 'Auto, picks the best one for the job' : 'Usual model'], ...models.map(([m]) => [m, m]), ['?', 'Another one']], other ? '?' : p.model || '', v => { typing.hidden = v !== '?'; if (v === '?') typed.focus(); else set('model', v); })) : null,
    (!a.custom || a.takesModel) && !S.demo ? typing : null,
    a.efforts?.length ? field(`effort-${id}`, 'Thinking', choose([['', 'Usual'], ...a.efforts.map(x => [x, x === 'xhigh' ? 'Extra high' : x[0].toUpperCase() + x.slice(1)])], p.effort || '', v => set('effort', v))) : null,
    P.mode === 'team' ? field(`count-${id}`, 'How many', choose([1, 2, 3, 4].map(n => [n, n]), p.count || 1, v => set('count', +v))) : null);
}
function drawOptions() {
  const warn = h('p', { className: 'bad', hidden: P.access !== 'run' }, 'They can run commands on your computer without asking you first. Use this only with projects you trust.');
  box(h('div', { className: 'top' }, h('h2', {}, 'Options'), closer()),
    P.mode !== 'solo' ? field('lead', 'Who plans and checks', choose(on().map(a => [a.id, a.name]), P.lead, v => { P.lead = v; keep(); })) : null,
    P.mode === 'auto' ? field('max', 'Most helpers it may use', h('input', { type: 'number', min: 1, max: 16, value: P.max, onchange: e => { P.max = +e.target.value || 6; keep(); } }), 'More helpers use more of your plans.') : null,
    WEB ? null : field('access', 'What they may do', choose([['edit', 'Edit files'], ['run', 'Edit files and run commands']], P.access, v => { P.access = v; warn.hidden = v !== 'run'; })), WEB ? null : warn,
    WEB && P.mode === 'solo' ? h('p', { className: 'soft' }, 'Nothing to set when one AI works alone.') : null);
}
const startDemo = () => { $('box').close(); if (!$('task').value.trim()) $('task').value = 'Build a study timer'; call('demo').then(() => $('ask').requestSubmit()); };
function drawKeys(message = '') {
  const bad = h('p', { className: 'bad', role: 'alert' }, message), again = () => { if ($('box').open) drawKeys(); };
  const go = (name, body, b) => { bad.textContent = ''; const was = b?.textContent; if (b) { b.disabled = true; b.textContent = 'Checking…'; } return call(name, body).then(again, e => { bad.textContent = e.message; if (b) { b.disabled = false; b.textContent = was; } bad.scrollIntoView({ block: 'nearest' }); }); };
  const row = a => {
    const input = h('input', { type: 'password', id: `key-${a.id}`, autocomplete: 'off', spellcheck: false, placeholder: a.direct?.hint, 'aria-label': `${a.name} key` });
    const form = a.direct ? h('form', { className: 'key', hidden: true, onsubmit: e => { e.preventDefault(); go('key', { id: a.id, key: input.value }, e.submitter); } }, input, h('button', { className: 'main' }, 'Add'), h('p', { className: 'soft' }, h('a', { href: a.direct.key, target: '_blank', rel: 'noreferrer' }, `Get a ${a.name} key`), '. It uses pay-as-you-go credit, not your monthly plan.')) : null;
    return h('div', { className: 'rowbox' }, h('div', { className: 'row', c: color(a) }, tile(a, 44), h('div', {}, h('h3', {}, a.name), h('p', { className: a.bad ? 'bad' : '' }, a.bad || (S.demo ? 'Not connected' : a.can ? (a.via === 'openrouter' ? 'Through OpenRouter' : 'With your key') : 'Not connected'))),
      a.hasKey && !S.demo ? h('button', { type: 'button', className: 'quiet', onclick: () => go('forget', { id: a.id }) }, 'Remove') : a.direct ? h('button', { type: 'button', className: 'quiet', onclick: () => { form.hidden = !form.hidden; if (!form.hidden) input.focus(); } }, 'Use a key') : null,
      a.can && !S.demo ? h('label', { className: 'sw', style: 'margin:0' }, h('input', { type: 'checkbox', checked: a.connected, 'aria-label': `Use ${a.name}`, onchange: e => go('connect', { id: a.id, on: e.target.checked }) }), h('i')) : null), form);
  };
  const list = S.ais.filter(a => !a.checking && (a.direct || S.openrouter));
  const cmd = 'npx --yes github:praneshpadmanathan-svg/huddle', win = /Windows/.test(navigator.userAgent), copy = h('button', { type: 'button', className: win ? 'quiet' : 'main', onclick: async () => { try { await navigator.clipboard.writeText(cmd); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select it and copy'; } } }, 'Copy');
  box(h('div', { className: 'top' }, h('h2', {}, 'Connect your AIs'), closer()), bad,
    h('div', { className: 'one plans' }, h('div', { className: 'cluster' }, ['claude', 'codex', 'gemini', 'grok'].map(id => tile({ id }, 42))), h('h3', {}, 'Use the plans you already have'), h('p', { className: 'soft' }, 'Plans only work through each company\'s own app, so a small program has to run on your computer. You still type everything in the browser, on a page just like this one.'),
      win ? h('a', { className: 'btn main', href: '/Start-Huddle.cmd', download: 'Start-Huddle.cmd' }, 'Download for Windows') : null,
      h('p', { className: 'soft' }, win ? 'Open the file and Huddle opens in your browser. If Windows warns you, press More info, then Run anyway. Or paste this in a terminal:' : 'You need Node.js and Git. Paste this in a terminal and Huddle opens in your browser:'), h('div', { className: 'cmd' }, h('code', {}, cmd), copy)),
    h('h3', { className: 'sub' }, S.openrouter ? 'OpenRouter' : 'Or stay on this page and pay as you go'),
    S.openrouter ? h('div', { className: 'one' }, h('h3', {}, 'Signed in with OpenRouter'), h('p', { className: 'soft' }, S.free ? 'Your account has no credit yet, so the free models are used. Add credit there to use the rest.' : 'Turn on the ones you want. They use your OpenRouter credit.'), h('button', { type: 'button', className: 'quiet', onclick: () => go('forget', { id: 'openrouter' }) }, 'Sign out'))
      : h('div', { className: 'one' }, h('div', { className: 'cluster' }, ['claude', 'codex', 'gemini', 'grok', 'deepseek', 'kimi', 'qwen'].map(id => tile({ id }, 42))), h('h3', {}, 'One sign-in for all of them'), h('p', { className: 'soft' }, 'OpenRouter gives you Claude, ChatGPT, Gemini, Grok, DeepSeek and more from one account. Some models are free. The rest use credit you add there.'), h('button', { type: 'button', className: 'main', onclick: e => go('signin', {}, e.currentTarget) }, 'Sign in with OpenRouter')),
    h('h3', { className: 'sub' }, S.openrouter ? 'Your AIs' : 'Or use your own keys'), list.map(row),
    h('p', { className: 'soft', style: 'margin-top:16px' }, 'Keys are saved in this browser only. ChatGPT and Grok keys pass through this site on the way to them and are not kept.'));
}
const pageOf = r => { const l = r.files.filter(f => /\.html?$/i.test(f.path)); return (l.find(f => /^index\.html?$/i.test(f.path)) || l[0]).path; };
const texts = r => Object.fromEntries(r.files.map(f => [f.path, f.text]));
function openPage(r) {
  const frame = h('iframe', { title: 'What they made', src: '/preview.html', sandbox: 'allow-scripts allow-modals allow-forms' });
  const ready = e => { if (e.source !== frame.contentWindow || e.data !== 'ready') return; removeEventListener('message', ready); frame.contentWindow.postMessage({ html: kit.wholePage(texts(r), pageOf(r)) }, '*'); };
  addEventListener('message', ready); box(h('div', { className: 'top' }, h('h2', {}, pageOf(r)), closer()), frame); $('box').classList.add('wide');
}
function download(r) { const l = r.files, a = h('a', l.length === 1 ? { href: URL.createObjectURL(new Blob([l[0].text])), download: l[0].path.split('/').pop() } : { href: URL.createObjectURL(kit.zip(texts(r))), download: 'huddle.zip' }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
async function attach(list) {
  const out = {}, left = []; let size = 0;
  for (const f of list) { const p = (f.webkitRelativePath || f.name).replace(/^[^/]+\//, m => (f.webkitRelativePath ? '' : m)); if (/(^|\/)(node_modules|\.git|dist|\.venv)\/|(^|\/)\.env/.test(p)) continue; const t = f.size < 200000 ? await f.text() : '\0'; if (t.includes('\0') || size + t.length > 240000) { left.push(p); continue; } size += t.length; out[p] = t; }
  await call('attach', out); const n = Object.keys(out).length; $('foldername').textContent = n ? `${n} ${n === 1 ? 'file' : 'files'}` : 'Add files'; problem(left.length ? `Left out because they are too big or not text: ${left.slice(0, 5).join(', ')}${left.length > 5 ? ` and ${left.length - 5} more` : ''}` : '');
}
function drawAttach() {
  const pickFiles = dir => { const i = h('input', { type: 'file', multiple: true }); if (dir) i.webkitdirectory = true; i.onchange = () => { $('box').close(); attach(i.files); }; i.click(); };
  box(h('div', { className: 'top' }, h('h2', {}, 'Add files'), closer()), h('p', { className: 'soft' }, 'Give them something to work from. Your own copies never change. The files go to the AIs you use.'), h('div', { className: 'acts', style: 'margin-bottom:4px' }, h('button', { type: 'button', className: 'main', onclick: () => pickFiles(false) }, 'Choose files'), h('button', { type: 'button', className: 'quiet', onclick: () => pickFiles(true) }, 'Choose a folder'), S.attached ? h('button', { type: 'button', className: 'quiet', onclick: () => { $('box').close(); attach([]); } }, 'Remove them') : null));
}
function drawConnect() {
  if (WEB) return drawKeys();
  const bad = h('p', { className: 'bad', role: 'alert' });
  const go = (name, body) => call(name, body).then(() => setTimeout(() => $('box').open && drawConnect(), 350)).catch(e => { bad.textContent = e.message; });
  const an = h('input', { autocomplete: 'off', placeholder: 'Aider' }), ac = h('input', { autocomplete: 'off', spellcheck: false, placeholder: 'aider --yes --message-file {prompt_file}' });
  box(h('div', { className: 'top' }, h('h2', {}, 'Connect an AI'), closer()),
    h('p', { className: 'soft', style: 'margin-bottom:14px' }, 'Set up installs that company\'s own app and opens its sign-in page. After that Huddle uses your plan. It never sees your passwords.'),
    S.ais.map(a => h('div', { className: 'row', c: color(a) }, tile(a, 44), h('div', {}, h('h3', {}, a.name), h('p', { className: a.bad ? 'bad' : '' }, a.bad || (a.step === 'install' ? 'Installing its app. This can take a few minutes.' : a.step === 'login' ? 'Finish signing in, in the window that opened.' : a.can && a.connected ? `Connected. ${a.planNote || a.about || ''}` : a.custom && !a.can ? 'Not found on this computer.' : a.planNote || a.about || 'Ready to connect'))),
      !a.can && a.setsUp ? h('button', { type: 'button', className: a.step === 'install' ? 'quiet' : 'main', disabled: a.step === 'install', onclick: () => go('setup', { id: a.id }) }, a.step === 'install' ? 'Installing…' : a.step === 'login' ? 'Open it again' : a.installed ? 'Sign in' : 'Set up') : null,
      a.custom ? h('button', { type: 'button', className: 'quiet', onclick: () => go('remove', { id: a.id }) }, 'Remove') : null,
      a.can ? h('label', { className: 'sw', style: 'margin:0' }, h('input', { type: 'checkbox', checked: a.connected, 'aria-label': `Connect ${a.name}`, onchange: e => go('connect', { id: a.id, on: e.target.checked }) }), h('i')) : null)),
    h('button', { type: 'button', className: 'quiet', style: 'margin:6px 0 20px', onclick: e => { e.target.textContent = 'Looking…'; go('check'); } }, 'Look again'),
    h('details', {}, h('summary', {}, h('h3', {}, 'Add any other AI')), h('form', { onsubmit: e => { e.preventDefault(); go('add', { name: an.value, command: ac.value }); } },
      h('p', { className: 'soft' }, "For an AI that runs in a terminal. Huddle sends it the task as input. If it needs a file instead, write {prompt_file} where the file goes. Huddle can't limit what an AI you add here is allowed to do."),
      field('addname', 'Name', an), field('addcmd', 'Command', ac), h('button', { className: 'main', style: 'margin:18px 0 8px' }, 'Add'))), bad); $('box').dataset.is = 'connect';
}
const setFolder = f => { folder = f; $('foldername').textContent = f ? f.split(/[\\/]/).filter(Boolean).at(-1) || f : 'Pick a folder'; $('browse').title = f; };
async function drawFolders(at) {
  let f; try { f = await call('folders', { at }); } catch (e) { if (at) return drawFolders(''); return problem(e.message); }
  const path = h('input', { value: f.at, autocomplete: 'off', spellcheck: false, onchange: e => drawFolders(e.target.value) });
  box(h('div', { className: 'top' }, h('h2', {}, 'Project folder'), closer()), field('path', 'Where it is', path),
    h('div', { className: 'list' }, f.up !== f.at ? h('button', { type: 'button', onclick: () => drawFolders(f.up) }, 'Up one folder') : null, f.list.map(n => h('button', { type: 'button', onclick: () => drawFolders(`${f.at.replace(/[\\/]$/, '')}${f.at.includes('\\') ? '\\' : '/'}${n}`) }, n))),
    h('button', { type: 'button', className: 'main', onclick: () => { setFolder(f.at); $('box').close(); } }, 'Use this folder'));
}

$('connect').onclick = drawConnect; $('browse').onclick = () => (WEB ? drawAttach() : drawFolders(folder)); $('more').onclick = drawOptions;
document.querySelector(`[name=mode][value=${HELP[P.mode] ? P.mode : 'auto'}]`).checked = true; P.mode = HELP[P.mode] ? P.mode : 'auto'; P.access = 'edit';
$('modes').onchange = e => { P.mode = e.target.value; keep(); ink(); draw(); };
$('task').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !busy()) $('ask').requestSubmit(); };
$('ask').onsubmit = e => {
  e.preventDefault(); problem('');
  if (busy()) return call('stop').catch(x => problem(x.message));
  const ais = {}; for (const a of on()) { const p = pick(a.id); ais[a.id] = { on: p.on !== false, model: p.model, effort: p.effort, count: p.count }; }
  call('start', { task: $('task').value, folder, options: { mode: P.mode, solo: P.solo, lead: P.lead, maxHelpers: P.max, access: P.access, ais } }).catch(x => { problem(x.message); if (WEB && !on().length) drawConnect(); if (!$('task').value.trim()) $('task').focus(); });
};
$('box').onclick = e => { if (e.target === $('box')) $('box').close(); };
new ResizeObserver(() => ink(true)).observe($('modes')); document.fonts?.ready.then(() => ink(true));

function draw() {
  $('demo').hidden = !S.demo; if (WEB) $('leave').hidden = !S.demo;
  if (firstFolder && S.folder) { setFolder(S.folder); firstFolder = false; drawRun.first = !!S.run?.ended; }
  drawBoxes(); drawRun();
  // Keep the connect window up to date while something installs or signs in.
  const step = S.ais.map(a => `${a.id}${a.step || ''}${a.bad || ''}${a.connected}`).join(); if (step !== draw.step) { if (!WEB && draw.step && $('box').open && $('box').dataset.is === 'connect') drawConnect(); draw.step = step; }
}
async function listen() {
  for (;;) {
    try {
      const r = await fetch('/api/live', { headers: { 'x-huddle-key': key } });
      if (r.status === 401) { $('offline').textContent = 'Open Huddle from the link in your terminal.'; $('offline').hidden = false; return; }
      $('offline').hidden = true;
      const read = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
      for (;;) { const { value, done } = await read.read(); if (done) break; buf += value; const parts = buf.split('\n\n'); buf = parts.pop(); if (parts.length) { S = JSON.parse(parts.at(-1).slice(6)); draw(); } }
    } catch { /* try again below */ }
    $('offline').hidden = false; await new Promise(x => setTimeout(x, 2000));
  }
}
setInterval(() => { if (S.run && !S.run.ended) drawRun(); }, 1000);
document.addEventListener('toggle', () => S.run && $('log') && drawLog(S.run), true);
async function browser() {
  const q = new URLSearchParams(location.search); if (q.has('code')) history.replaceState(null, '', '/');
  $('foldername').textContent = 'Add files'; $('browse').title = 'Files to work from'; $('about').hidden = false;
  kit = await import('./web.js'); let queued = false;
  const push = () => { if (queued) return; queued = true; setTimeout(() => { queued = false; S = web.view(); draw(); }, 60); };
  web = kit.createWeb({ store: localStorage, push }); S = web.view(); draw();
  $('leave').onclick = () => call('leave');
  if (q.has('code')) { problem('Finishing the sign-in…'); call('signedin', { code: q.get('code'), state: q.get('state') }).then(() => { problem(''); }, e => problem(e.message)); }
}
addEventListener('beforeunload', e => { if (WEB && busy()) e.preventDefault(); });
if (WEB) browser(); else listen();
