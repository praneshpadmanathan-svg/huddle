import assert from 'node:assert/strict';
import test from 'node:test';
import { bestModel, createWeb, readFiles, wholePage, zip } from '../web/web.js';
import { GET, POST } from '../api/relay.js';

const sse = list => new Response(list.map(x => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n');
const talk = {
  anthropic: t => sse([{ type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 5 } } }, { type: 'content_block_delta', delta: { type: 'text_delta', text: t } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } }]),
  google: t => sse([{ candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: t }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 4, thoughtsTokenCount: 3 } }]),
  chat: (t, cut) => sse([{ choices: [{ delta: { content: t }, finish_reason: cut ? 'length' : 'stop' }] }, { choices: [], usage: { prompt_tokens: 15, completion_tokens: 7, cost: 0.01 } }]),
};
const LISTS = { anthropic: { data: [{ id: 'claude-sonnet-5-6' }] }, google: { models: [{ name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] }] }, openai: { data: [{ id: 'gpt-6.2-sol', created: 2 }, { id: 'whisper-1' }] }, xai: { data: [{ id: 'grok-4.6' }] } };
const which = u => (u.includes('anthropic.com') ? 'anthropic' : u.includes('googleapis') ? 'google' : u.includes('to=openai') ? 'openai' : u.includes('to=xai') ? 'xai' : 'openrouter');
const mem = () => { const m = {}; return { m, getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = v; } }; };
const promptOf = b => (b.messages ? b.messages.at(-1).content : b.contents.at(-1).parts[0].text);
// Stand-in AI servers. `brain(prompt, who, body)` returns the reply text or a Response.
function make(brain, store = mem()) {
  const seen = [];
  const fetch = async (url, o = {}) => {
    const who = which(url), H = new Headers(o.headers), key = H.get('x-api-key') || H.get('x-goog-api-key') || H.get('x-key') || H.get('authorization')?.slice(7);
    if (key === 'bad-key-123') return Response.json({ error: { message: 'invalid x-api-key' } }, { status: 401 });
    if (url.endsWith('/key')) return Response.json({ data: { is_free_tier: key === 'free-key-123' } });
    if (o.method !== 'POST') return Response.json(who === 'openrouter' ? { data: ['anthropic/claude-sonnet-5.6', 'openai/gpt-6.2-sol', 'google/gemini-3.5-flash', 'x-ai/grok-4.6', 'deepseek/deepseek-v4.1', 'deepseek/deepseek-v4.1:free', 'qwen/qwen4-coder:free'].map(id => ({ id })) } : LISTS[who]);
    const b = JSON.parse(o.body), r = await brain(promptOf(b), who, b); seen.push({ who, b, key });
    return r instanceof Response ? r : (talk[who] || talk.chat)(r);
  };
  return { web: createWeb({ store, push() {}, fetch }), seen, store };
}
const go = async (web, options, task = 'Make a page') => { await web.call('start', { task, options }); await web.run.done; return web.view().run; };
const file = (f, t) => `<<<FILE ${f}\n${t}\n>>>END\n`;
const team = p => (p.includes('Split it up.') ? '```json\n' + JSON.stringify({ summary: 's', tasks: [...p.matchAll(/^- (.+)$/gm)].map((m, i) => ({ id: i, title: `Part ${i}`, who: m[1], instructions: 'x' })) }) + '\n```' : p.includes('Check their combined work') ? '{"done":true,"answer":"All good","tasks":[]}' : `${file(`${p.match(/## Your part: Part (\d)/)?.[1] ?? 'only'}.html`, '<p>hi</p>')}Made it.`);

test('each AI: add a key, run it, read its files and usage', async () => {
  for (const [id, who] of [['claude', 'anthropic'], ['codex', 'openai'], ['gemini', 'google'], ['grok', 'xai']]) {
    const { web, seen } = make(() => file('index.html', '<p>hi</p>') + 'Done here.');
    await web.call('key', { id, key: 'good-key-123' });
    const r = await go(web, { mode: 'auto' });
    assert.equal(r.status, 'ready', r.error); assert.equal(seen.at(-1).who, who); assert.equal(seen.at(-1).key, 'good-key-123');
    assert.deepEqual(r.files.map(f => [f.path, f.text]), [['index.html', '<p>hi</p>\n']]);
    const u = web.view().usage.today[id]; assert.equal(u.input / 15, u.output / 7); assert.ok(u.input >= 15);
  }
});

test('all four together, one part each', async () => {
  const { web } = make(team);
  for (const id of ['claude', 'codex', 'gemini', 'grok']) await web.call('key', { id, key: 'good-key-123' });
  const r = await go(web, { mode: 'team' });
  assert.equal(r.status, 'ready', r.error); assert.equal(r.answer, 'All good'); assert.equal(r.files.length, 4);
  assert.deepEqual([...new Set(r.nodes.filter(n => n.kind === 'work').map(n => n.ai))].sort(), ['claude', 'codex', 'gemini', 'grok']);
});

test('a wrong key is refused and not saved; a good one survives a reload and can be removed', async () => {
  const { web, store } = make(team);
  await assert.rejects(web.call('key', { id: 'claude', key: 'bad-key-123' }), /didn't work/); assert.equal(store.m['huddle-keys'], undefined);
  await assert.rejects(web.call('key', { id: 'claude', key: 'hi' }), /look like a key/);
  await web.call('key', { id: 'claude', key: 'good-key-123' });
  const again = make(team, store).web; await new Promise(r => setTimeout(r, 20));
  assert.ok(again.view().ais.find(a => a.id === 'claude').connected);
  await again.call('forget', { id: 'claude' }); assert.equal(store.m['huddle-keys'], '{}');
});

test('OpenRouter sign-in: everything with credit, free models without', async () => {
  for (const [key, want] of [['paid-key-123', ['claude', 'codex', 'gemini', 'grok']], ['free-key-123', ['deepseek', 'qwen']]]) {
    const store = mem(); store.setItem('huddle-keys', JSON.stringify({ openrouter: key }));
    const { web, seen } = make(team, store); await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(web.view().ais.filter(a => a.connected).map(a => a.id).sort(), want);
    const r = await go(web, { mode: 'team' }); assert.equal(r.status, 'ready', r.error); assert.ok(web.view().usage.today[want[0]].cost > 0);
    if (key[0] === 'f') assert.ok(seen.every(x => x.b.model.endsWith(':free')));
  }
});

test('a limit hands the work to another AI; a cut-off reply is continued', async () => {
  const { web } = make((p, who) => (who === 'anthropic' ? Response.json({ error: { message: 'rate limit' } }, { status: 429 }) : team(p)));
  await web.call('key', { id: 'claude', key: 'good-key-123' }); await web.call('key', { id: 'grok', key: 'good-key-123' });
  const r = await go(web, { mode: 'auto' }); assert.equal(r.status, 'ready', r.error); assert.ok(r.out.claude);
  const two = make((p, who, b) => (b.messages.length === 1 ? talk.chat('<<<FILE a.txt\none\ntw', true) : 'o\n>>>END\nok')).web;
  await two.call('key', { id: 'grok', key: 'good-key-123' });
  assert.equal((await go(two, { mode: 'solo' })).files[0].text, 'one\ntwo\n');
});

test('two helpers changing one file get combined; stop works', async () => {
  const { web } = make(p => (p.startsWith('Two helpers changed') ? file('a.txt', 'both') : p.includes('Split it up.') || p.includes('Check their') ? team(p) : file('a.txt', p.match(/Part \d/)[0])));
  await web.call('key', { id: 'claude', key: 'good-key-123' }); await web.call('key', { id: 'grok', key: 'good-key-123' });
  assert.equal((await go(web, { mode: 'team' })).files[0].text, 'both\n');
  await web.call('demo'); await web.call('start', { task: 'x', options: { mode: 'auto' } }); setTimeout(() => web.call('stop'), 100); await web.run.done; assert.equal(web.view().run.status, 'stopped');
});

test('reads files safely, picks sensible models, inlines pages, zips', async () => {
  assert.deepEqual(Object.keys(readFiles(file('../up.txt', 'x') + file('/a/b.js', '```js\n1\n```') + file('C:\\x', '1')).files), ['a/b.js']);
  assert.equal(readFiles(file('a.js', '```js\n1\n```')).files['a.js'], '1\n');
  assert.equal(bestModel('codex', ['gpt-6.1-sol', 'gpt-6.2-sol', 'gpt-6-luna', 'gpt-audio']), 'gpt-6.2-sol'); assert.equal(bestModel('claude', ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-sonnet-4-6']), 'claude-sonnet-5-6'); assert.equal(bestModel('gemini', ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite']), 'gemini-3.5-flash');
  const page = wholePage({ 'index.html': '<link rel="stylesheet" href="a.css"><script src="./a.js"></script>', 'a.css': 'b{}', 'a.js': "x='$&'" }, 'index.html');
  assert.equal(page, "<style>b{}</style><script>x='$&'</script>");
  const z = new Uint8Array(await zip({ 'a/b.txt': 'héllo' }).arrayBuffer()); assert.equal(z[0], 0x50); 
  const { execFileSync } = await import('node:child_process'), fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  if (process.platform === 'linux') { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'z')), 'a.zip'); fs.writeFileSync(f, z); assert.equal(execFileSync('unzip', ['-p', f, 'a/b.txt'], { encoding: 'utf8' }), 'héllo'); }
});

test('the relay only goes to its two AIs, for this site, with a key', async () => {
  const R = (q, h = {}, m = 'GET') => new Request(`https://x.test/api/relay?${q}`, { method: m, headers: h, ...(m === 'POST' && { body: '{}' }) });
  assert.equal((await GET(R('to=evil&path=models', { 'x-key': 'k' }))).status, 404); assert.equal((await GET(R('to=openai&path=files', { 'x-key': 'k' }))).status, 404);
  assert.equal((await GET(R('to=openai&path=models'))).status, 401); assert.equal((await GET(R('to=openai&path=models', { 'x-key': 'k', 'sec-fetch-site': 'cross-site' }))).status, 403);
  const real = globalThis.fetch; let got; globalThis.fetch = async (u, o) => { got = [u, o.headers.authorization, o.body]; return new Response('ok'); };
  try { assert.equal(await (await POST(R('to=xai&path=chat/completions', { 'x-key': 'k' }, 'POST'))).text(), 'ok'); assert.deepEqual(got, ['https://api.x.ai/v1/chat/completions', 'Bearer k', '{}']); } finally { globalThis.fetch = real; }
});
