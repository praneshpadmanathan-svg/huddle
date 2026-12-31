'use strict';
const $ = id => document.getElementById(id);
// Builds elements. Text from AIs and files is always added as plain text, never as HTML.
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v == null) continue; if (k === 'c') e.style.setProperty('--c', v); else if (k === 'n') e.style.setProperty('--n', v); else if (k === 's') e.style.setProperty('--s', v); else if (k.startsWith('on') || k in e) e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.flat(9).filter(x => x != null && x !== false)); return e;
};
let key = location.hash.slice(1);
try { if (key) { localStorage.setItem('huddle-key', key); history.replaceState(null, '', '/'); } else key = localStorage.getItem('huddle-key') || ''; } catch { /* private window */ }
// Huddle's full link opened in this tab, or in another one while this tab had no key: start again with the key it brings.
let locked = false;
addEventListener('hashchange', () => location.reload()); addEventListener('storage', e => { if (locked && e.key === 'huddle-key') location.reload(); });

let S = { ais: [], run: null, usage: { run: {}, today: {}, week: {}, limits: {} } }, resSig = '', folder = '', firstFolder = true, seenEnd = null;
let P = { mode: 'auto', solo: '', lead: '', helpers: 3, saver: true, verify: false, access: 'edit', ais: {} };
try { P = { ...P, ...JSON.parse(localStorage.getItem('huddle') || '{}') }; } catch { /* nothing saved */ }
if (!P.ais || typeof P.ais !== 'object') P.ais = {};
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
// New tokens only. What an AI re-reads from its cache costs far less, so it is shown on its own.
const sum = u => (u ? u.input - u.cached + u.output : 0);
const clock = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };

async function call(name, body = {}) {
  let r; try { r = await fetch(`/api/${name}`, { method: 'POST', headers: { 'x-huddle-key': key }, body: JSON.stringify(body) }); } catch { throw new Error('Huddle is closed. Open it again from its desktop icon.'); }
  const j = await r.json(); if (!r.ok) throw new Error(j.error); return j;
}
// The message sits under the task box, so bring it into view when the button was further down.
const problem = t => { $('problem').textContent = t; if (t) $('problem').scrollIntoView({ block: 'nearest' }); };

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
  const b = { odo: h('span', { className: 'odo' }), unit: h('small'), lims: h('div', { className: 'lims' }), foot: h('div', { className: 'foot' }), picks: h('div', { className: 'picks' }), sw: h('input', { id: `on-${a.id}`, type: 'checkbox', 'aria-label': `Use ${a.name}`, onchange: e => { if (P.mode === 'solo') P.solo = a.id; else pick(a.id).on = e.target.checked; keep(); draw(); } }), slot: h('div') };
  b.el = h('article', { className: 'ai box', n }, h('div', { className: 'head' }, b.slot, h('label', { className: 'sw' }, b.sw, h('i'))), h('h3', {}, a.name), h('div', { className: 'num' }, b.odo, b.unit), b.lims, b.picks, b.foot);
  return b;
}
const looking = () => S.ais.some(a => a.checking);
function drawBoxes() {
  if (looking()) return;
  const U = S.usage, r = S.run, list = S.ais.filter(a => a.connected || U.run[a.id]);
  if (!on().some(a => a.id === P.solo)) P.solo = on()[0]?.id || '';
  for (const [id, b] of boxes) if (!list.some(a => a.id === id)) { b.el.remove(); boxes.delete(id); }
  if (!list.length) { if (!$('none')) $('ais').replaceChildren(h('div', { id: 'none', className: 'none box' }, h('div', { className: 'cluster' }, ['claude', 'codex', 'gemini', 'grok'].map(id => tile({ id }))), h('h2', {}, 'Connect your first AI'), h('p', {}, 'Press Set up, sign in, and Huddle uses the plan you already have. No keys needed.'), h('div', { className: 'acts', style: 'margin:0;justify-content:center' }, h('button', { type: 'button', className: 'main', onclick: () => drawConnect() }, 'Connect an AI')))); return; }
  $('none')?.remove();
  list.forEach((a, n) => {
    let b = boxes.get(a.id); if (!b) { b = makeBox(a, n); boxes.set(a.id, b); $('ais').append(b.el); }
    const p = pick(a.id), mine = r ? r.nodes.filter(x => x.ai === a.id) : [], live = mine.filter(x => ['working', 'combining'].includes(x.status)), out = busy() || !r?.fix ? r?.out[a.id] : null, used = busy() && mine.length;
    if (b.model !== `${p.model}`) { b.model = `${p.model}`; b.slot.replaceChildren(tile(a, 0, p.model)); b.el.style.setProperty('--c', color(a, p.model)); }
    b.el.classList.toggle('on', live.length > 0); b.el.classList.toggle('off', !active(a.id)); b.el.classList.toggle('used', !!used);
    b.sw.checked = active(a.id); b.sw.disabled = busy();
    if (a.custom) { b.odo.textContent = ''; b.unit.textContent = "Doesn't report its usage"; }
    else { roll(b.odo, num(sum(r ? U.run[a.id] : U.today[a.id]))); b.unit.textContent = r ? 'tokens this task' : 'tokens today'; }
    const lim = (U.limits[a.id] || []).filter(l => l.percent != null).slice(0, 2), sig = lim.map(l => l.label).join() || num(sum(U.week[a.id]));
    if (b.sig !== sig) { b.sig = sig; if (!lim.length) b.lims.replaceChildren(...(a.custom ? [] : [h('p', {}, 'Last 7 days', h('b', {}, sig))])); else b.lims.replaceChildren(...lim.map(l => h('div', {}, h('p', {}, l.label, h('b')), h('div', { className: 'meter' }, h('i'))))); }
    lim.forEach((l, i) => { const e = b.lims.children[i]; e.querySelector('b').textContent = `${l.percent}%`; e.querySelector('i').style.width = `${Math.min(100, l.percent)}%`; e.title = l.resetsAt ? `Resets ${new Date(l.resetsAt * 1000).toLocaleString()}` : ''; });
    const last = mine.at(-1), text = out || (live.length ? `${live.at(-1).says.at(-1) || 'Starting'}${live.length > 1 ? ` and ${live.length - 1} more` : ''}` : busy() && last ? (last.status === 'waiting' ? 'Waiting its turn' : last.status === 'done' ? 'Done' : last.error || 'Stopped') : '');
    const mark = live.length ? 'dots' : busy() && last?.status === 'done' ? 'check' : 'go';
    if (b.text !== text || b.mark !== mark) { b.text = text; b.foot.title = text; if (b.mark !== mark) { b.mark = mark; b.foot.replaceChildren(h('span'), mark === 'dots' ? h('span', { className: 'dots' }, h('i'), h('i'), h('i')) : icon(mark, mark === 'check' ? 'tick' : '')); } b.foot.firstChild.textContent = text; }
    b.foot.classList.toggle('bad', !!out); b.foot.hidden = !text; b.picks.hidden = !!text && busy();
    const week = U.week[a.id]; b.odo.title = week?.cached ? `New tokens. In 7 days it also re-read ${num(week.cached)} it had already seen, which cost far less.` : '';
    const ps = JSON.stringify([a.models, p.model, p.count, P.mode]); if (b.ps !== ps && !b.picks.contains(document.activeElement?.matches('input') ? document.activeElement : null)) { b.ps = ps; const at = b.picks.contains(document.activeElement) && document.activeElement.id; b.picks.replaceChildren(...drawPicks(a, p)); if (at) $(at)?.focus(); }
  });
}

// The model menu, right on the box. "Another model" turns it into a text box.
function drawPicks(a, p, typing = false) {
  if (a.custom && !a.takesModel) return [];
  const set = (k, v) => { p[k] = v; keep(); draw(); }, list = (a.models || []).map(m => m[0]), other = p.model && !list.includes(p.model);
  const type = () => { const b = boxes.get(a.id); b.picks.replaceChildren(...drawPicks(a, p, true)); b.picks.querySelector('input').focus(); };
  const model = typing
    ? h('input', { id: `model-${a.id}`, value: p.model || '', autocomplete: 'off', spellcheck: false, placeholder: 'Model name', 'aria-label': `${a.name} model name`, onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }, onblur: e => { boxes.get(a.id).ps = ''; set('model', e.target.value.trim()); } })
    : h('select', { id: `model-${a.id}`, 'aria-label': `${a.name} model`, onchange: e => (e.target.value === '?' ? type() : set('model', e.target.value)) }, h('option', { value: '' }, a.usual || 'Usual model'), [...(other ? [p.model] : []), ...list].map(m => h('option', { value: m, selected: m === p.model }, m)), h('option', { value: '?' }, 'Another model…'));
  const count = P.mode === 'team' ? h('select', { id: `count-${a.id}`, className: 'n', 'aria-label': `How many ${a.name} helpers`, onchange: e => set('count', +e.target.value) }, [1, 2, 3, 4].map(n => h('option', { value: n, selected: n === (p.count || 1) }, `× ${n}`))) : null;
  return [model, count].filter(Boolean);
}

const HELP = { auto: 'Uses one AI, and adds more only when it helps.', solo: 'One AI does it all.', team: 'Everyone switched on works together.' };
const STATUS = { preparing: 'Getting ready', planning: 'Splitting up the task', working: 'Working on it', checking: 'Checking it all together' };
function ink(first) {
  const m = $('modes'), r = m.getBoundingClientRect(), b = m.querySelector(':checked').parentElement.getBoundingClientRect(), l = b.left - r.left, right = l > (ink.l || 0); ink.l = l;
  const s = $('ink').style; s.setProperty('--tl', first ? '0s' : right ? '.5s' : '.24s'); s.setProperty('--tr', first ? '0s' : right ? '.24s' : '.5s'); s.setProperty('--l', `${l}px`); s.setProperty('--r', `${r.right - b.right}px`);
}

const ENDED = { ready: 'Finished', answered: 'Finished', applied: "It's in your folder", failed: "It didn't work", stopped: 'Stopped' };
// When a task ends while the page is in the background, the tab says so, and a notification too if they asked for one.
let wasBusy = null, told = '', stopping = '', live = false;
function tell(r) {
  if (!document.hidden) return '';
  if (P.tell && 'Notification' in window && Notification.permission === 'granted') { const n = new Notification(ENDED[r.status], { body: r.task.slice(0, 120), icon: 'logo.svg' }); n.onclick = () => { window.focus(); n.close(); }; }
  return ENDED[r.status];
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && told) { told = ''; draw(); } });

function drawRun() {
  const r = S.run, b = busy();
  document.body.classList.toggle('busy', !!b);
  const halt = b && stopping === r.id;
  $('go').firstChild.textContent = halt ? 'Stopping' : b ? 'Stop' : 'Start'; $('go').disabled = halt || (!b && looking());
  $('modehelp').textContent = !b && looking() ? 'Looking for your AIs. This can take a few seconds.' : b && r.status === 'preparing' && Date.now() - r.started > 6000 ? `Copying your folder, ${clock(Date.now() - r.started)}. A big folder takes longer.` : b ? `${STATUS[r.status] || 'Working'}, ${clock(Date.now() - r.started)}. ${r.summary || 'You can leave this page. The work keeps going.'}` : `${HELP[P.mode]}${P.saver ? ' Token saver is on.' : ''}`;
  if (r && wasBusy === r.id && !b) told = tell(r); wasBusy = b ? r.id : null;
  document.title = b ? `${STATUS[r.status] || 'Working'} · Huddle` : told ? `✓ ${told} · Huddle` : 'Huddle';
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
  const say = h('span', { className: 'bad', role: 'alert' });
  const go = async name => { say.textContent = ''; try { const x = await call(name); if (x.clash) say.textContent = `You changed these files in the meantime, so nothing was written: ${x.clash.join(', ')}`; else if (x.skipped?.length) problem(`Left out for safety: ${x.skipped.join(', ')}`); } catch (e) { say.textContent = e.message; } };
  const chunks = r.diff.split(/^(?=diff --git )/m).filter(c => c.startsWith('diff')), n = r.files.length;
  const typed = drawResult.id === r.id && $('follow')?.value || ''; drawResult.id = r.id;
  const more = h('input', { id: 'follow', value: typed, autocomplete: 'off', placeholder: 'Ask for a change', 'aria-label': 'Ask for a change', oninput: e => { send.disabled = !e.target.value.trim(); } }), send = h('button', { className: 'quiet', disabled: !typed.trim() }, 'Send');
  $('res').replaceChildren(h('div', { className: 'res box' }, h('div', { className: 'top' }, h('div', {}, h('h2', {}, ENDED[r.status]), h('p', { className: 'soft' }, `${clock(r.ended - r.started)}${n ? `, ${n} ${n === 1 ? 'file' : 'files'}` : ''}${r.status === 'ready' ? '. Your folder has not changed yet.' : ''}`)), h('div', { className: 'id' }, h('div', { className: 'cluster' }, [...new Set(r.nodes.filter(x => x.status === 'done').map(x => x.ai))].map(id => tile(byId(id), 40, pick(id).model))), h('button', { type: 'button', className: 'quiet', onclick: () => call('clear').catch(e => problem(e.message)) }, 'Clear'))),
    h('p', { className: 'asked', title: r.task }, r.task),
    r.error ? h('p', { className: 'bad answer' }, r.error) : null, r.answer ? h('p', { className: 'answer' }, r.answer) : null,
    n ? h('div', { className: 'acts' }, r.status === 'ready' ? h('button', { type: 'button', className: 'main', onclick: () => go('apply') }, 'Put it in my folder') : r.status === 'applied' ? h('button', { type: 'button', className: 'quiet', onclick: () => go('undo') }, 'Undo') : null, r.status === 'applied' ? h('button', { type: 'button', className: 'quiet', onclick: () => go('reveal') }, 'Show in folder') : null, say) : null,
    n ? h('div', { id: 'view' }) : null,
    ['failed', 'stopped'].includes(r.status) ? h('div', { className: 'acts' }, fixes(r)) : null,
    r.files.map((f, i) => h('details', {}, h('summary', {}, f.path, h('span', { className: 'a' }, `+${f.added}`), f.removed ? h('span', { className: 'r' }, `-${f.removed}`) : null), h('pre', {}, (chunks[i] || 'Too long to show here').split('\n').filter(l => !/^(diff|index|---|\+\+\+|new file|deleted file)/.test(l)).slice(0, 1500).map(l => h('i', { className: l[0] === '+' ? 'a' : l[0] === '-' ? 'r' : '' }, l || ' '))))),
    ['ready', 'answered', 'applied'].includes(r.status) ? h('form', { className: 'follow', onsubmit: e => { e.preventDefault(); begin({ task: more.value, follow: r.id }); } }, more, send) : null));
  if (n) drawView(r);
}
// What was built, live and usable. Pages the AIs make run at an address of their own, away from this page.
async function drawView(r) {
  let v; try { v = await call('view', { id: r.id }); } catch { return; } const at = $('view'); if (!at || S.run?.id !== r.id) return;
  if (!v.page) return at.replaceChildren(...(v.pictures.length ? [h('div', { className: 'pics' }, v.pictures.map(p => h('a', { href: p.url, target: '_blank', rel: 'noopener', title: p.name }, h('img', { src: p.url, alt: p.name, loading: 'lazy' }))))] : []));
  const frame = h('iframe', { src: v.page, title: `Preview of ${v.name}`, sandbox: 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads' }), wrap = h('div', { className: 'screen' }, frame);
  const size = h('button', { type: 'button', className: 'quiet', 'aria-pressed': 'false', onclick: () => { const on = wrap.classList.toggle('phone'); size.textContent = on ? 'Wide' : 'Phone'; size.setAttribute('aria-pressed', on); } }, 'Phone');
  at.replaceChildren(h('div', { className: 'viewbar' }, h('h3', {}, 'What it built'), size, h('a', { className: 'quiet btn', href: v.page, target: '_blank', rel: 'noopener' }, 'Open full page')), wrap);
}
// The one button that is most likely to help, first.
function fixes(r) {
  const f = r.fix || {}, a = f.ai && byId(f.ai), again = o => () => begin({ again: r.id }, o), b = (text, onclick, main) => h('button', { type: 'button', className: main ? 'main' : 'quiet', onclick }, text);
  if (f.kind === 'login') return [b(`Sign in to ${a.name}`, () => { drawConnect(); call('setup', { id: a.id }).catch(e => problem(e.message)); }, true), b('Try again', again())];
  if (f.kind === 'model') return b(`Use ${a.name}'s usual model`, () => { pick(a.id).model = ''; keep(); again()(); }, true);
  if (f.kind === 'limit') {
    const other = on().find(x => x.id !== a.id && !r.out[x.id]), back = (S.usage.limits[a.id] || []).filter(l => l.percent >= 99 && l.resetsAt).map(l => l.resetsAt).sort().at(-1);
    return [other ? b(`Use ${other.name} instead`, again({ mode: 'solo', solo: other.id }), true) : b('Connect another AI', drawConnect, true), b('Try again', again()), back ? h('span', { className: 'soft' }, `Resets ${new Date(back * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`) : null];
  }
  return b('Try again', again(), true);
}

const box = (...kids) => { $('box').classList.remove('wide'); delete $('box').dataset.is; $('box').replaceChildren(...kids.flat().filter(Boolean)); if (!$('box').open) $('box').showModal(); };
const closer = () => h('button', { type: 'button', className: 'quiet icon', 'aria-label': 'Close', onclick: () => $('box').close() }, icon('close'));
const field = (id, label, control, small) => { control.id = id; return h('label', { className: 'f', htmlFor: id }, label, control, small ? h('small', {}, small) : null); };
const choose = (list, value, change) => h('select', { onchange: e => change(e.target.value) }, list.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t)));

function drawOptions() {
  const warn = h('p', { className: 'bad', hidden: P.access !== 'run' }, 'They can run commands on your computer without asking you first. Use this only with projects you trust.');
  box(h('div', { className: 'top' }, h('h2', {}, 'Options'), closer()),
    h('label', { className: 'row pickrow' }, h('div', {}, h('h3', {}, 'Token saver'), h('p', {}, 'Set up in every AI automatically. Each one starts with only the tools it needs and rules for short, careful work. Off uses your own plugins and settings, and many more tokens.')), h('span', { className: 'sw', style: 'margin:0' }, h('input', { type: 'checkbox', id: 'saver', checked: P.saver, onchange: e => { P.saver = e.target.checked; keep(); draw(); } }), h('i'))),
    'Notification' in window ? h('label', { className: 'row pickrow' }, h('div', {}, h('h3', {}, "Tell me when it's done"), h('p', {}, 'Shows a notification if you are looking at something else.')), h('span', { className: 'sw', style: 'margin:0' }, h('input', { type: 'checkbox', id: 'tell', checked: P.tell && Notification.permission === 'granted', onchange: async e => { const t = e.target; if (t.checked && await Notification.requestPermission() !== 'granted') { t.checked = false; t.closest('label').querySelector('p').textContent = "Your browser is blocking notifications for this page. Allow them in the page's settings."; } P.tell = t.checked; keep(); } }), h('i'))) : null,
    P.mode !== 'solo' ? field('max', 'Most helpers it may use', h('input', { type: 'number', min: 1, max: 16, value: P.helpers, onchange: e => { P.helpers = +e.target.value || 3; keep(); } }), 'More helpers use more of your plans.') : null,
    P.mode !== 'solo' ? h('label', { className: 'row pickrow' }, h('div', {}, h('h3', {}, 'Double-check the result'), h('p', {}, 'When several work on it, one looks over everything at the end. Slower, and uses more tokens.')), h('span', { className: 'sw', style: 'margin:0' }, h('input', { type: 'checkbox', id: 'verify', checked: P.verify, onchange: e => { P.verify = e.target.checked; keep(); } }), h('i'))) : null,
    field('access', 'What they may do', choose([['edit', 'Edit files'], ['run', 'Edit files and run commands']], P.access, v => { P.access = v; warn.hidden = v !== 'run'; })), warn);
}
function drawConnect() {
  // Live updates redraw this window, so keep what was typed and where it was scrolled.
  const old = $('box').open && $('box').dataset.is === 'connect' && { open: $('box').querySelector('details').open, name: $('addname').value, cmd: $('addcmd').value, at: document.activeElement?.id, top: $('box').scrollTop };
  const bad = h('p', { className: 'bad', role: 'alert' });
  const go = (name, body) => call(name, body).then(() => setTimeout(() => $('box').open && $('box').dataset.is === 'connect' && drawConnect(), 350)).catch(e => { bad.textContent = e.message; bad.scrollIntoView({ block: 'nearest' }); });
  const an = h('input', { autocomplete: 'off', placeholder: 'Aider', value: old?.name || '' }), ac = h('input', { autocomplete: 'off', spellcheck: false, placeholder: 'aider --yes --message-file {prompt_file}', value: old?.cmd || '' });
  box(h('div', { className: 'top' }, h('h2', {}, 'Connect an AI'), closer()),
    h('p', { className: 'soft', style: 'margin-bottom:14px' }, 'Set up installs that company\'s own app and opens its sign-in page. After that Huddle uses your plan. It never sees your passwords.'),
    S.ais.map(a => h('div', { className: 'row', c: color(a) }, tile(a, 44), h('div', {}, h('h3', {}, a.name), h('p', { className: a.bad ? 'bad' : '' }, a.bad || (a.step === 'install' ? 'Installing its app. This can take a few minutes.' : a.step === 'login' ? 'Finish signing in, in the window that opened.' : a.can && a.connected ? `Connected. ${a.planNote || a.about || ''}` : a.checking ? 'Looking for it' : a.custom && !a.can ? 'Not found on this computer.' : a.planNote || a.about || 'Ready to connect'))),
      !a.can && a.setsUp ? h('button', { type: 'button', className: a.step === 'install' ? 'quiet' : 'main', disabled: a.step === 'install', onclick: () => go('setup', { id: a.id }) }, a.step === 'install' ? 'Installing…' : a.step === 'login' ? 'Open it again' : a.installed ? 'Sign in' : 'Set up') : null,
      a.custom ? h('button', { type: 'button', className: 'quiet', onclick: () => go('remove', { id: a.id }) }, 'Remove') : null,
      a.can ? h('label', { className: 'sw', style: 'margin:0' }, h('input', { type: 'checkbox', checked: a.connected, 'aria-label': `Connect ${a.name}`, onchange: e => go('connect', { id: a.id, on: e.target.checked }) }), h('i')) : null)),
    h('button', { type: 'button', className: 'quiet', style: 'margin:6px 0 20px', onclick: e => { e.target.textContent = 'Looking…'; go('check').then(() => { e.target.textContent = 'Look again'; }); } }, 'Look again'),
    h('details', { open: !!old?.open }, h('summary', {}, h('h3', {}, 'Add any other AI')), h('form', { onsubmit: e => { e.preventDefault(); const x = { name: an.value, command: ac.value }; go('add', x).then(() => { if (!bad.textContent) $('addname').value = $('addcmd').value = ''; }); } },
      h('p', { className: 'soft' }, "For an AI that runs in a terminal. Huddle sends it the task as input. If it needs a file instead, write {prompt_file} where the file goes. Huddle can't limit what an AI you add here is allowed to do."),
      field('addname', 'Name', an), field('addcmd', 'Command', ac), h('button', { className: 'main', style: 'margin:18px 0 8px' }, 'Add'))), bad); $('box').dataset.is = 'connect';
  if (old) { $('box').scrollTop = old.top; if (old.at) $(old.at)?.focus({ preventScroll: true }); }
}
const setFolder = f => { folder = f; if (!S.demo) { P.folder = f; keep(); } $('foldername').textContent = f ? f.split(/[\\/]/).filter(Boolean).at(-1) || f : 'Pick a folder'; $('browse').title = f; };
async function drawFolders(at, bad = '') {
  let f; try { f = await call('folders', { at }); } catch (e) { if (at) return drawFolders('', e.message); return problem(e.message); }
  const path = h('input', { value: f.at, autocomplete: 'off', spellcheck: false, onchange: e => drawFolders(e.target.value) });
  box(h('div', { className: 'top' }, h('h2', {}, 'Project folder'), closer()), field('path', 'Where it is', path), bad ? h('p', { className: 'bad', role: 'alert', style: 'margin-top:8px' }, bad) : null,
    h('div', { className: 'list' }, f.up !== f.at ? h('button', { type: 'button', onclick: () => drawFolders(f.up) }, 'Up one folder') : null, f.list.map(n => h('button', { type: 'button', onclick: () => drawFolders(`${f.at.replace(/[\\/]$/, '')}${f.at.includes('\\') ? '\\' : '/'}${n}`) }, n))),
    f.no ? h('p', { className: 'soft', style: 'margin-bottom:14px' }, f.no) : null,
    h('button', { type: 'button', className: 'main', disabled: !!f.no, onclick: () => { problem(''); setFolder(f.at); $('box').close(); } }, 'Use this folder'));
}

const when = t => { const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5); return days < 1 ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : days === 1 ? 'Yesterday' : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };
async function drawPast() {
  let list; try { list = await call('history'); } catch (e) { return problem(e.message); }
  const bad = h('p', { className: 'bad', role: 'alert' });
  box(h('div', { className: 'top' }, h('h2', {}, 'Past tasks'), closer()), h('div', { className: 'list past' }, list.map(t => h('button', { type: 'button', title: t.folder, onclick: async () => { try { await call('open', { id: t.id }); $('box').close(); setTimeout(() => $('res')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 400); } catch (e) { bad.textContent = e.message; } } },
    h('b', {}, t.task), h('span', {}, `${when(t.started)}. ${busy() && S.run.id === t.id ? 'Working on it' : ENDED[t.status] || 'Stopped'}${t.files ? `, ${t.files} ${t.files === 1 ? 'file' : 'files'}` : ''}`)))), h('p', { className: 'soft small' }, 'Huddle keeps your last 30.'), bad);
}
$('past').onclick = drawPast; $('update').onclick = e => { e.target.textContent = 'Updating…'; call('update').catch(x => { e.target.textContent = 'Update'; problem(x.message); }); }; $('connect').onclick = drawConnect; $('browse').onclick = () => drawFolders(folder); $('more').onclick = drawOptions;
document.querySelector(`[name=mode][value=${HELP[P.mode] ? P.mode : 'auto'}]`).checked = true; P.mode = HELP[P.mode] ? P.mode : 'auto'; P.access = 'edit';
$('modes').onchange = e => { P.mode = e.target.value; keep(); ink(); draw(); };
// Enter starts, Shift and Enter makes a new line. Enter that finishes a word in Japanese or Chinese typing doesn't start anything.
$('task').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy()) $('ask').requestSubmit(); } };
async function begin(what, over = {}) {
  problem(''); if (looking()) return problem('Huddle is still looking for your AIs. Try again in a moment.'); if (S.ais.length && !on().length) return drawConnect(); const ais = {}; for (const a of on()) { const p = pick(a.id); ais[a.id] = { on: p.on !== false, model: p.model, count: p.count }; }
  return call('start', { ...what, options: { mode: P.mode, solo: P.solo, lead: P.lead, maxHelpers: P.helpers, saver: P.saver, verify: P.verify, access: P.access, ais, ...over } }).catch(x => problem(x.message));
}
$('ask').onsubmit = e => {
  e.preventDefault(); problem('');
  if (busy()) { stopping = S.run.id; drawRun(); return call('stop').catch(x => { stopping = ''; problem(x.message); }); }
  begin({ task: $('task').value, folder }).then(() => { if (!$('task').value.trim() && !$('box').open) $('task').focus(); });
};
$('box').onclick = e => { if (e.target === $('box')) $('box').close(); };
new ResizeObserver(() => ink(true)).observe($('modes')); document.fonts?.ready.then(() => ink(true));

function draw() {
  $('demo').hidden = !S.demo; $('past').hidden = !S.past; $('update').hidden = !S.update || busy();
  // Huddle was started again, maybe as a newer version, so load the page that belongs to it.
  if (draw.boot && draw.boot !== S.boot) return location.reload(); draw.boot = S.boot;
  if (firstFolder && S.folder) { setFolder(P.from === S.folder && P.folder ? P.folder : S.folder); P.from = S.folder; keep(); firstFolder = false; drawRun.first = !!S.run?.ended; }
  drawBoxes(); drawRun();
  // Keep the connect window up to date while something installs or signs in.
  const step = S.ais.map(a => `${a.id}${a.step || ''}${a.bad || ''}${a.connected}`).join(); if (step !== draw.step) { if (draw.step && $('box').open && $('box').dataset.is === 'connect') drawConnect(); draw.step = step; }
}
// Resolves when this tab is the one being looked at.
const looked = () => new Promise(ok => { const see = () => { if (document.hidden || !document.hasFocus()) return; removeEventListener('focus', see); document.removeEventListener('visibilitychange', see); ok(); }; addEventListener('focus', see); document.addEventListener('visibilitychange', see); see(); });
async function listen() {
  for (;;) {
    try {
      const r = await fetch('/api/live', { headers: { 'x-huddle-key': key } });
      if (r.status === 401) { locked = true; $('ask').hidden = $('connect').hidden = true; $('offline').textContent = 'Open Huddle from its desktop icon once, and this page will work again.'; $('offline').hidden = false; return; }
      $('offline').hidden = true;
      const read = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '', rest = false;
      for (;;) { const { value, done } = await read.read(); if (done) break; buf += value; const parts = buf.split('\n\n'); buf = parts.pop(); if (!parts.length) continue; const x = JSON.parse(parts.at(-1).slice(6)); if (x.rest) { rest = true; break; } S = x; live = true; draw(); }
      live = false; if (rest) { document.title = 'Huddle'; await new Promise(x => setTimeout(x, 1000)); await looked(); continue; }
    } catch { /* try again below */ }
    live = false; $('offline').hidden = false; await new Promise(x => setTimeout(x, 2000));
  }
}
setInterval(() => { if (live && S.run && !S.run.ended) drawRun(); }, 1000);
document.addEventListener('toggle', () => S.run && $('log') && drawLog(S.run), true);
$('task').value = P.task || ''; $('task').oninput = e => { P.task = e.target.value; keep(); };
listen();
