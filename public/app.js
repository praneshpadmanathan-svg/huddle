'use strict';
const $ = id => document.getElementById(id);
// Builds elements. Text from AIs and files is always added as plain text, never as HTML.
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v == null) continue; if (k === 'c') e.style.setProperty('--c', v); else if (k.startsWith('on') || k in e) e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.flat(9).filter(x => x != null && x !== false)); return e;
};
let key = location.hash.slice(1);
try { if (key) { sessionStorage.setItem('huddle-key', key); history.replaceState(null, '', '/'); } else key = sessionStorage.getItem('huddle-key') || ''; } catch { /* private window */ }

let S = { ais: [], run: null, usage: { run: {}, today: {}, week: {}, limits: {} } }, sig = '', resSig = '', firstFolder = true;
let P = { mode: 'auto', solo: '', lead: '', max: 6, ais: {} };
try { P = { ...P, ...JSON.parse(localStorage.getItem('huddle') || '{}') }; } catch { /* nothing saved */ }
const keep = () => { try { localStorage.setItem('huddle', JSON.stringify(P)); } catch { /* fine without it */ } };
const COLORS = { claude: '#d9653b', codex: '#0e9c78', gemini: '#3b78f0', grok: '#77777f', opencode: '#a34fc4' }, MORE = ['#c98f12', '#d0407e', '#1f9fb3', '#7a5cf0', '#6d8f1f', '#a8583f'];
const color = id => COLORS[id] || MORE[Math.max(0, S.ais.filter(a => a.custom).findIndex(a => a.id === id)) % MORE.length];
const on = () => S.ais.filter(a => a.connected), pick = id => (P.ais[id] ||= {});
const num = n => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1000 ? (n / 1000).toFixed(n >= 1e5 ? 0 : 1) + 'k' : String(n || 0));
const clock = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };

async function call(name, body = {}) {
  let r; try { r = await fetch(`/api/${name}`, { method: 'POST', headers: { 'x-huddle-key': key }, body: JSON.stringify(body) }); } catch { throw new Error('Huddle is closed. Start it again in your terminal.'); }
  const j = await r.json(); if (!r.ok) throw new Error(j.error); return j;
}
const act = (name, body) => call(name, body).catch(e => { $('problem').textContent = e.message; });

function options() {
  const ais = {}; for (const a of on()) { const p = pick(a.id); ais[a.id] = { on: p.on !== false, model: p.model, effort: p.effort, count: p.count }; }
  return { mode: P.mode, solo: P.solo, lead: P.lead, maxHelpers: P.max, access: $('access').value, ais };
}

function drawTeam() {
  const list = on(), solo = P.mode === 'solo';
  if (!list.some(a => a.id === P.solo)) P.solo = list[0]?.id || '';
  $('team').replaceChildren(...(S.ais.some(a => a.checking) ? [h('p', { className: 'soft' }, 'Looking for your AIs…')] : list.length ? list : [h('p', { className: 'soft' }, 'No AI is connected yet. Connect one to begin.')]).map(a => {
    if (a instanceof Element) return a;
    const p = pick(a.id), models = a.models || [], other = p.model && !models.some(m => m[0] === p.model), active = solo ? P.solo === a.id : p.on !== false;
    const set = (k, v) => { p[k] = v; keep(); };
    const model = a.custom && !a.takesModel ? null : other || !models.length
      ? h('input', { id: `model-${a.id}`, value: p.model || '', placeholder: 'Model name', 'aria-label': `${a.name} model`, onchange: e => { set('model', e.target.value.trim()); drawTeam(); } })
      : h('select', { id: `model-${a.id}`, 'aria-label': `${a.name} model`, onchange: e => { if (e.target.value === '?') { const m = prompt(`Model name for ${a.name}`); set('model', m?.trim() || ''); } else set('model', e.target.value); drawTeam(); } },
        h('option', { value: '' }, P.mode === 'auto' ? 'Auto model' : 'Usual model'), models.map(([m]) => h('option', { value: m, selected: m === p.model }, m)), h('option', { value: '?' }, 'Another model…'));
    const effort = a.efforts?.length ? h('select', { id: `effort-${a.id}`, 'aria-label': `${a.name} thinking`, onchange: e => set('effort', e.target.value) }, h('option', { value: '' }, 'Usual thinking'), a.efforts.map(x => h('option', { value: x, selected: x === p.effort }, `${x === 'xhigh' ? 'Extra high' : x[0].toUpperCase() + x.slice(1)} thinking`))) : null;
    const count = P.mode === 'team' ? h('select', { id: `count-${a.id}`, className: 'n', 'aria-label': `How many ${a.name} helpers`, onchange: e => set('count', +e.target.value) }, [1, 2, 3, 4].map(n => h('option', { value: n, selected: n === (p.count || 1) }, `× ${n}`))) : null;
    return h('div', { className: 'ai', c: color(a.id) },
      h('div', { className: 'line' }, h('label', {}, h('input', { id: `on-${a.id}`, type: solo ? 'radio' : 'checkbox', name: solo ? 'solo' : `on-${a.id}`, checked: active, onchange: e => { if (solo) P.solo = a.id; else p.on = e.target.checked; keep(); drawTeam(); } }), h('i', { className: 'dot' }), a.name), active ? count : null),
      active && (model || effort) ? h('div', { className: 'picks' }, model, effort) : null);
  }));
  $('maxrow').hidden = P.mode !== 'auto'; $('leadrow').hidden = solo;
  $('lead').replaceChildren(...list.map(a => h('option', { value: a.id, selected: a.id === P.lead }, a.name)));
}

function drawUsage() {
  const U = S.usage;
  $('usage').replaceChildren(...S.ais.filter(a => a.connected || U.run[a.id]).map(a => {
    const t = u => (u ? u.input + u.output : 0), run = U.run[a.id], day = U.today[a.id], week = U.week[a.id], lim = (U.limits[a.id] || []).filter(l => l.percent != null);
    return h('div', { className: 'use', c: color(a.id) }, h('h3', {}, a.name),
      a.custom ? h('p', {}, "Doesn't report its tokens") : [
        h('div', { className: 'big' }, num(t(S.run ? run : day)), ' ', h('small', {}, S.run ? 'tokens this task' : 'tokens today')),
        h('p', {}, S.run ? `${num(t(day))} today, ${num(t(week))} in 7 days` : `${num(t(week))} in 7 days`),
        day?.cost > 0 ? h('p', { title: 'What this would cost at pay-as-you-go prices, as reported by the app. On a subscription you are not charged this.' }, `About $${day.cost.toFixed(2)} today at API prices`) : null],
      lim.map(l => [h('div', { className: 'lim' }, h('span', {}, l.label), h('span', {}, `${l.percent}% used`)), h('div', { className: 'meter', title: l.resetsAt ? `Resets ${new Date(l.resetsAt * 1000).toLocaleString()}` : null }, Object.assign(h('i'), { style: `width:${Math.min(100, l.percent)}%` }))]),
      S.run?.out[a.id] ? h('p', { className: 'bad' }, S.run.out[a.id]) : null);
  }));
}

const STATUS = { preparing: 'Getting ready', planning: 'Splitting up the task', working: 'Working', checking: 'Checking it all together', ready: 'Finished. Nothing in your folder has changed yet', answered: 'Finished', applied: 'Changes are in your folder', failed: "It didn't work", stopped: 'Stopped' };
function drawRun() {
  const r = S.run, busy = r && !r.ended;
  $('go').disabled = busy || !on().length; $('go').textContent = busy ? 'Working…' : 'Start';
  if (!r) { $('run').replaceChildren(h('div', { className: 'empty' }, h('h2', {}, 'Give your AIs something to do'), h('p', {}, 'They split it up, work at the same time, and tell each other what matters. You see who is doing what here.'), h('p', { className: 'soft' }, 'They work on copies. Your folder only changes when you say so.'))); resSig = ''; return; }
  if (!$('lanes')) $('run').replaceChildren(h('div', { id: 'top' }), h('div', { id: 'lanes' }), h('div', { id: 'notes' }), h('div', { id: 'result' }));
  const now = r.ended || Date.now(), span = Math.max(now - r.started, 8000);
  $('top').replaceChildren(h('div', { className: 'top' }, h('div', {}, h('h2', {}, STATUS[r.status]), h('p', { className: 'soft' }, `${clock(now - r.started)}. ${r.summary || r.task.slice(0, 160)}`), r.error ? h('p', { className: 'bad' }, r.error) : null), busy ? h('button', { onclick: () => act('stop') }, 'Stop') : null));
  $('lanes').replaceChildren(...r.nodes.map(n => {
    const live = ['working', 'combining'].includes(n.status), a = n.started ? (n.started - r.started) / span * 100 : 0, b = n.started ? ((n.ended || now) - n.started) / span * 100 : 0;
    const text = n.error || (n.status === 'waiting' ? 'Waiting for its turn' : n.status === 'combining' ? 'Combining with the rest' : live ? n.says.at(-1) || 'Starting' : n.kind === 'work' ? `${clock(n.ended - n.started)}${n.files.length ? `, ${n.files.length} ${n.files.length === 1 ? 'file' : 'files'}` : ''}` : n.report);
    return h('div', { className: `lane ${n.kind === 'work' ? '' : 'lead'} ${n.status}`, c: color(n.ai) }, h('div', {}, h('b', {}, n.title), h('span', {}, n.who + (n.model ? `, ${n.model}` : ''))),
      h('div', {}, h('div', { className: 'track' }, n.started ? Object.assign(h('i', { className: `bar${live ? ' live' : ''}` }), { style: `left:${a}%;width:${b}%` }) : null), h('div', { className: `now${n.error ? ' bad' : ''}`, title: text }, text)));
  }));
  $('notes').replaceChildren(...(r.notes.length ? [h('div', { className: 'part' }, h('h2', {}, 'What they told each other'), r.notes.slice(-30).map(n => h('div', { className: 'note', c: color(n.ai) }, h('b', {}, h('i', { className: 'dot' }), n.who), h('p', {}, n.text))))] : []));
  const s = r.id + r.status + r.ended; if (s !== resSig) { resSig = s; drawResult(r); }
}

function drawResult(r) {
  if (!r.ended) return $('result').replaceChildren();
  const go = async name => { $('problem').textContent = ''; try { const x = await call(name); if (x.clash) $('clash').textContent = `You changed these files in the meantime, so nothing was written: ${x.clash.join(', ')}`; else if (x.skipped?.length) $('problem').textContent = `Left out for safety: ${x.skipped.join(', ')}`; } catch (e) { $('clash').textContent = e.message; } };
  const chunks = r.diff.split(/^(?=diff --git )/m).filter(c => c.startsWith('diff'));
  $('result').replaceChildren(...[
    r.answer && h('div', { className: 'part' }, h('h2', {}, 'What they made'), h('p', { className: 'answer' }, r.answer)),
    r.files.length ? h('div', { className: 'part' }, h('h2', {}, `${r.files.length} ${r.files.length === 1 ? 'file' : 'files'} changed`),
      h('div', { className: 'acts' }, r.status === 'ready' ? h('button', { className: 'main', onclick: () => go('apply') }, 'Put these in my folder') : r.status === 'applied' ? h('button', { onclick: () => go('undo') }, 'Undo') : null, h('span', { id: 'clash', className: 'bad' })),
      r.files.map((f, i) => h('details', {}, h('summary', {}, f.path, ' ', h('span', { className: 'a' }, `+${f.added}`), ' ', h('span', { className: 'r' }, `-${f.removed}`)), h('pre', {}, (chunks[i] || 'Too long to show here').split('\n').filter(l => !/^(diff|index|---|\+\+\+|new file|deleted file)/.test(l)).slice(0, 1500).map(l => h('i', { className: l[0] === '+' ? 'a' : l[0] === '-' ? 'r' : '' }, l || ' ')))))) : null].filter(Boolean));
}

const box = (...kids) => { $('box').replaceChildren(...kids.flat()); if (!$('box').open) $('box').showModal(); };
const close = () => h('button', { type: 'button', onclick: () => $('box').close() }, 'Close');
function drawConnect(message = '') {
  const go = (name, body) => call(name, body).then(() => setTimeout(() => $('box').open && drawConnect(), 350)).catch(e => { $('addproblem').textContent = e.message; });
  box(h('div', { className: 'top' }, h('h2', {}, 'Connect an AI'), close()),
    h('p', { className: 'soft' }, 'Connect as many as you like. Huddle uses the apps and logins on your computer and never sees your passwords.'),
    S.ais.map(a => h('div', { className: 'row', c: color(a.id) }, h('h3', { className: 'line' }, h('i', { className: 'dot' }), a.name),
      h('p', { className: 'soft' }, a.connected ? 'Connected' : a.can ? a.about || 'Ready to connect' : `${a.about ? a.about + ' ' : ''}${a.installed ? 'Sign in first. In a terminal, run:' : a.custom ? 'Not found on this computer.' : 'Install it first. In a terminal, run:'}`),
      a.can || a.custom ? null : h('code', {}, a.installed ? a.login : a.install),
      a.can ? h('button', { type: 'button', onclick: () => go('connect', { id: a.id, on: !a.connected }) }, a.connected ? 'Disconnect' : 'Connect') : null,
      a.custom ? h('button', { type: 'button', style: 'grid-row:auto', onclick: () => go('remove', { id: a.id }) }, 'Remove') : null)),
    h('div', { className: 'acts' }, h('button', { type: 'button', onclick: e => { e.target.textContent = 'Looking…'; go('check'); } }, 'Look again')),
    h('form', { id: 'add', onsubmit: e => { e.preventDefault(); go('add', { name: $('addname').value, command: $('addcmd').value }); } },
      h('h3', {}, 'Add any other AI'), h('p', { className: 'soft' }, 'For an AI that runs in a terminal. Huddle sends it the task as input. If it needs a file instead, write {prompt_file} where the file goes. Huddle can\'t limit what an AI you add here is allowed to do.'),
      h('label', { htmlFor: 'addname' }, 'Name'), h('input', { id: 'addname', autocomplete: 'off', placeholder: 'Aider' }), h('label', { htmlFor: 'addcmd' }, 'Command'), h('input', { id: 'addcmd', autocomplete: 'off', spellcheck: false, placeholder: 'aider --yes --message-file {prompt_file}' }),
      h('p', { id: 'addproblem', className: 'bad', role: 'alert' }, message), h('button', { className: 'main' }, 'Add')));
}
async function drawFolders(at) {
  let f; try { f = await call('folders', { at }); } catch { if (at) return drawFolders(''); return; }
  box(h('div', { className: 'top' }, h('h2', {}, 'Pick your project folder'), close()), h('code', {}, f.at),
    h('div', { className: 'list' }, h('button', { type: 'button', onclick: () => drawFolders(f.up) }, 'Up one folder'), f.list.map(n => h('button', { type: 'button', onclick: () => drawFolders(`${f.at.replace(/[\\/]$/, '')}${f.at.includes('\\') ? '\\' : '/'}${n}`) }, n))),
    h('button', { type: 'button', className: 'main', onclick: () => { $('folder').value = f.at; $('box').close(); } }, 'Use this folder'));
}

$('connect').onclick = () => drawConnect(); $('browse').onclick = () => drawFolders($('folder').value);
$('modes').onchange = e => { P.mode = e.target.value; keep(); drawTeam(); };
$('max').value = P.max; $('max').onchange = e => { P.max = +e.target.value || 6; keep(); };
$('lead').onchange = e => { P.lead = e.target.value; keep(); }; $('access').onchange = e => { $('warn').hidden = e.target.value !== 'run'; };
document.querySelector(`[name=mode][value=${['auto', 'solo', 'team'].includes(P.mode) ? P.mode : 'auto'}]`).checked = true;
$('ask').onsubmit = e => { e.preventDefault(); $('problem').textContent = ''; act('start', { task: $('task').value, folder: $('folder').value.trim(), options: options() }).then(r => { if (r && innerWidth <= 900) $('run').scrollIntoView(); }); };
$('box').onclick = e => { if (e.target === $('box')) $('box').close(); };

function draw() {
  $('demo').hidden = !S.demo;
  if (firstFolder && S.folder) { $('folder').value = S.folder; firstFolder = false; }
  const s = JSON.stringify(S.ais); if (s !== sig) { sig = s; drawTeam(); }
  drawUsage(); drawRun();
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
listen();
