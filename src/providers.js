// One adapter per AI: how to find it, start it, read its output and read its usage.
// To add another AI, add an entry here with the same fields.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as open from './codex-server.js';
import { log } from './log.js';
import { rulesFor } from './saver.js';
import { which, start, killTree, quick, ended } from './spawn.js';

// The point is to use the person's plans. An API key left in the environment would be billed instead, so it is hidden from these apps.
const KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'XAI_API_KEY'];
export const planEnv = () => { const e = { ...process.env }; if (!process.env.HUDDLE_USE_KEYS) for (const k of Object.keys(e)) if (KEYS.includes(k.toUpperCase())) delete e[k]; return e; };

const short = (s, n = 110) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const base = p => String(p || '').split(/[\\/]/).slice(-2).join('/');
const toolText = (name, a = {}) => {
  const file = a.file_path || a.path || a.absolute_path || a.target_file || a.notebook_path;
  if (file) return `${/write|edit|replace|create/i.test(name) ? 'Editing' : 'Reading'} ${base(file)}`;
  if (a.command) return `Running ${short(a.command, 80)}`;
  if (a.query || a.pattern) return `Searching for ${short(a.query || a.pattern, 70)}`;
  return `Using ${name}`;
};
const yesNo = r => (r.code === null || r.code === -1 ? null : r.code === 0); // null: it didn't answer, so we don't know
const row = (model, input, cached, output, cost = null) => ({ model, input: input || 0, cached: cached || 0, output: output || 0, cost });
const pct = u => (u == null ? null : Math.round(u <= 1 ? u * 100 : u));
const WINDOW = { five_hour: '5-hour limit', seven_day: 'Weekly limit', seven_day_opus: 'Weekly Opus limit', seven_day_sonnet: 'Weekly Sonnet limit', overage: 'Extra usage' };

// Parts of Codex that Huddle never uses.
const EXTRAS = ['apps', 'plugins', 'goals', 'browser_use', 'computer_use', 'image_generation', 'multi_agent', 'tool_suggest', 'collaboration_modes', 'view_image', 'in_app_browser', 'sleep_tool'];

// On Windows, Codex can only look and never write until one of its two sandboxes is chosen. This one needs no admin rights.
// Someone who already chose one keeps it.
const CODEX_HOME = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
export function codexSandbox(win = process.platform === 'win32') {
  if (!win) return [];
  try { if (/^\s*windows\.sandbox\s*=|^\s*\[windows\][^[]*^\s*sandbox\s*=/m.test(fs.readFileSync(path.join(CODEX_HOME(), 'config.toml'), 'utf8'))) return []; } catch { /* no settings yet */ }
  return ['-c', 'windows.sandbox=unelevated'];
}

// The same for a kept-open app and an ordinary run.
const CODEX_LEAN = () => ['-c', 'agents.enabled=false', '-c', 'web_search=disabled', ...EXTRAS.flatMap(f => ['--disable', f]), '-c', 'skills.bundled.enabled=false', '-c', 'include_permissions_instructions=false', ...open.noServers(path.join(CODEX_HOME(), 'config.toml'))];
// Opens ChatGPT's app ahead of time, so the first task doesn't wait for it. Costs no tokens.
export const warmUp = () => { const bin = findBin('codex'); return bin && !process.env.HUDDLE_FAKE ? open.warm(bin, [...codexSandbox(), ...CODEX_LEAN()], planEnv()) : null; };
export const coolDown = () => open.cool();

export const PROVIDERS = {
  claude: {
    name: 'Claude', app: 'Claude Code', bin: 'claude', final: true, pkg: '@anthropic-ai/claude-code', update: 'claude update', login: ['auth', 'login'], planNote: 'Uses your Claude plan. Needs a paid one',
    efforts: ['low', 'medium', 'high', 'max'],
    models: [['haiku', 'fastest and lightest'], ['sonnet', 'everyday work'], ['opus', 'hard problems'], ['fable', 'hardest problems, uses the most']],
    args({ model, effort, access, rules }) {
      const a = ['-p', '--output-format', 'stream-json', '--verbose'], tools = { none: '', read: 'Read,Glob,Grep', edit: 'Read,Edit,Write,Glob,Grep', run: 'Read,Edit,Write,Glob,Grep,Bash,PowerShell' }[access];
      if (rules) a.push('--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--system-prompt-file', rules);
      if (rules || access === 'none' || access === 'read') a.push(`--tools=${tools}`);
      if (rules && access === 'run') a.push('--allowedTools', 'Bash,PowerShell');
      if (rules) model ||= 'sonnet';
      if (access === 'edit' || access === 'run') a.push('--permission-mode', 'acceptEdits', ...(rules ? [] : ['--allowedTools', access === 'run' ? 'WebSearch,WebFetch,Bash,PowerShell' : 'WebSearch,WebFetch']));
      if (model) a.push('--model', model);
      if (effort) a.push('--effort', effort);
      return a;
    },
    parse(e, s) {
      if (e.type === 'assistant') for (const c of e.message?.content || []) {
        if (c.type === 'text' && c.text.trim()) { s.text = c.text; s.say(c.text); }
        if (c.type === 'tool_use') s.say(toolText(c.name, c.input));
      }
      if (e.type === 'rate_limit_event' && e.rate_limit_info) {
        const r = e.rate_limit_info;
        s.limit({ label: WINDOW[r.rateLimitType] || 'Plan limit', percent: r.status === 'rejected' ? 100 : pct(r.utilization), resetsAt: r.resetsAt || null });
      }
      if (e.type === 'result') {
        if (e.result) s.text = e.result;
        if (e.is_error) s.error = e.result || e.errors?.join('; ') || e.subtype;
        const m = Object.entries(e.modelUsage || {});
        s.usage = m.map(([k, u]) => row(k, u.inputTokens + (u.cacheReadInputTokens || 0) + (u.cacheCreationInputTokens || 0), u.cacheReadInputTokens, u.outputTokens, u.costUSD ?? null));
        s.done = true;
      }
    },
    async signedIn(bin) { const r = await quick(bin, ['auth', 'status'], { env: planEnv() }); const m = /"loggedIn"\s*:\s*(true|false)/.exec(r.out); return m ? m[1] === 'true' : null; },
  },

  codex: {
    name: 'ChatGPT', app: 'Codex', bin: 'codex', final: true, pkg: '@openai/codex', update: 'codex update', login: ['login'], planNote: 'Uses your ChatGPT plan, free or paid',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    models: [],
    args({ model, effort, access, rules }) {
      const a = ['exec', '--json', '--skip-git-repo-check', '--sandbox', access === 'read' || access === 'none' ? 'read-only' : 'workspace-write', ...codexSandbox()];
      if (rules) a.push(...CODEX_LEAN(), ...(access === 'none' ? ['--disable', 'shell_tool'] : []), '-c', `model_instructions_file=${rules.replaceAll('\\', '/')}`);
      if (model) a.push('--model', model);
      if (effort) a.push('-c', `model_reasoning_effort=${effort}`); // --effort is newer than many installed copies
      return [...a, '-'];
    },
    parse(e, s) {
      const i = e.item || {};
      if (e.type === 'item.started' && i.type === 'command_execution') s.say(`Running ${short(i.command, 80)}`);
      if (e.type === 'item.completed') {
        if (i.type === 'agent_message') { s.text = i.text; s.say(i.text); }
        if (i.type === 'file_change') s.say(`Editing ${(i.changes || []).map(c => base(c.path)).join(', ')}`);
        if (i.type === 'web_search') s.say(`Searching for ${short(i.query, 70)}`);
      }
      if (e.type === 'turn.completed') { const u = e.usage || {}; s.usage = [row(s.model || 'default', u.input_tokens, u.cached_input_tokens, u.output_tokens)]; s.done = true; }
      if (e.type === 'turn.failed') s.error = e.error?.message || 'The turn failed';
      if (e.type === 'error') s.lastError = e.message;
    },
    async signedIn(bin) { return yesNo(await quick(bin, ['login', 'status'], { env: planEnv() })); },
    async listModels(bin) {
      const r = await quick(bin, ['debug', 'models']);
      try { return JSON.parse(r.out).models.filter(m => m.visibility === 'list').map(m => [m.slug, m.description || '']); } catch { return []; }
    },
    // Codex answers this over its local app server.
    async limits(bin) {
      const read = r => [r?.primary, r?.secondary].filter(Boolean).map(w => ({ label: w.windowDurationMins >= 10080 ? 'Weekly limit' : w.windowDurationMins ? `${Math.round(w.windowDurationMins / 60)}-hour limit` : 'Plan limit', percent: w.usedPercent, resetsAt: w.resetsAt || null }));
      if (open.isWarm()) try { return read((await (await warmUp()).ask('account/rateLimits/read', undefined, 12000)).rateLimits); } catch { /* ask the ordinary way */ }
      return new Promise(resolve => {
        let child, buf = '';
        try { child = start(bin, ['app-server'], { env: planEnv() }); } catch { return resolve([]); }
        const end = v => { clearTimeout(t); killTree(child); resolve(v); };
        const t = setTimeout(() => end([]), 12000);
        const send = m => child.stdin.write(JSON.stringify(m) + '\n');
        child.on('error', () => end([])); ended(child, () => end([]), 1000);
        child.stdout.setEncoding('utf8').on('data', d => {
          buf += d; let n; if (buf.length > 1e6) return end([]);
          while ((n = buf.indexOf('\n')) >= 0) {
            let m; try { m = JSON.parse(buf.slice(0, n)); } catch { /* not a reply */ }
            buf = buf.slice(n + 1); if (!m) continue;
            if (m.id === 1) { send({ method: 'initialized' }); send({ id: 2, method: 'account/rateLimits/read' }); }
            if (m.id === 2) {
              const r = m.result?.rateLimits || {};
              end([r.primary, r.secondary].filter(Boolean).map(w => ({
                label: w.windowDurationMins >= 10080 ? 'Weekly limit' : w.windowDurationMins ? `${Math.round(w.windowDurationMins / 60)}-hour limit` : 'Plan limit',
                percent: w.usedPercent, resetsAt: w.resetsAt || null,
              })));
            }
          }
        });
        send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'huddle', version: '0.1.0' } } });
      });
    },
  },

  // Google moved its plans from Gemini CLI to Antigravity CLI (agy) in June 2026.
  gemini: {
    name: 'Gemini', app: 'Antigravity CLI', bin: 'agy', final: true, script: { win: 'irm https://antigravity.google/cli/install.ps1 | iex', unix: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' }, login: ['login'],
    planNote: 'Uses your Google account, free or paid',
    efforts: ['low', 'medium', 'high'],
    models: [],
    rulesInPrompt: true, // it has no option for replacing its own instructions
    input: prompt => JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n',
    args({ model, effort, access, rules }) {
      const a = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', access === 'read' || access === 'none' ? 'plan' : 'accept-edits'];
      if (rules) a.push('--disable-slash-commands');
      if (access === 'run') a.push('--dangerously-skip-permissions');
      if (model) a.push('--model', model);
      if (effort) a.push('--effort', effort);
      return a;
    },
    parse(e, s) {
      const u = e.step_update, r = e.result;
      if (u?.text_delta) { s.live = (s.live || '') + u.text_delta; s.say(s.live.slice(-160)); }
      if (u?.step_type === 'tool' && u.state === 'ACTIVE') s.say(toolText(u.tool_name || 'a tool', u.tool_info?.args || u.tool_info || {}));
      if (r) {
        s.text = r.response || s.live || '';
        if (r.status && r.status !== 'SUCCESS') s.error = (typeof r.error === 'string' ? r.error : r.error?.message) || `Gemini stopped (${r.status.toLowerCase()})`;
        const t = r.usage; if (t) s.usage = [row(s.model || 'default', t.input_tokens, t.cache_read_tokens, (t.output_tokens || 0) + (t.thinking_tokens || 0))];
        s.done = true;
      }
    },
    async signedIn(bin) { return yesNo(await quick(bin, ['login', '--status'], { env: planEnv() })); },
    async listModels(bin) { const r = await quick(bin, ['models'], { env: planEnv() }); return r.out.split('\n').map(l => l.trim().split(/\s+/).find(w => /^[a-z]+-[\w.-]*\d[\w.-]*$/i.test(w))).filter(Boolean).map(m => [m, '']); },
  },

  grok: {
    name: 'Grok', app: 'Grok Build', bin: 'grok', final: true, pkg: '@xai-official/grok', update: 'grok update', login: ['login', '--oauth'], planNote: 'Uses your Grok or X plan. Free has a small limit',
    efforts: ['low', 'medium', 'high'],
    models: [['grok-4.6', 'main model'], ['grok-4.5', 'previous model']],
    promptFile: '_huddle/prompt.md',
    // It would send one more message just to sum up the answer. With the saver, it also leaves out what it borrows from your Claude, Cursor and Codex setups.
    env: (access, rules) => ({ GROK_TURN_SUMMARY: '0', ...(rules && Object.fromEntries(['CLAUDE', 'CURSOR', 'CODEX'].flatMap(a => ['RULES', 'SKILLS', 'AGENTS', 'MCPS'].map(w => [`GROK_${a}_${w}_ENABLED`, '0'])))) }),
    args({ model, effort, access, rules }) {
      const a = ['--prompt-file', '_huddle/prompt.md', '--output-format', 'streaming-json'], look = access === 'read' || access === 'none';
      if (rules) a.push('--no-subagents', '--no-memory', '--no-plan', '--disable-web-search', '--system-prompt-file', rules);
      if (look) a.push('--tools', access === 'none' ? 'list_dir' : 'read_file,grep,list_dir');
      else if (rules) a.push('--tools', `read_file,search_replace,write,grep,list_dir${access === 'run' ? ',run_terminal_cmd' : ''}`);
      if (!look) a.push('--permission-mode', ...(access === 'run' ? ['bypassPermissions'] : ['acceptEdits', '--allow', 'Edit(./**)'])); // on its own, acceptEdits still asks, and nobody is there to answer
      if (process.platform === 'darwin' || (process.platform === 'linux' && which('bwrap'))) a.push('--sandbox', look ? 'read-only' : 'workspace'); // Grok's sandbox is for Mac and Linux
      if (model) a.push('--model', model);
      if (effort) a.push('--reasoning-effort', effort);
      return a;
    },
    parse(e, s) {
      if (e.type === 'text') { s.text = (s.text || '') + e.data; s.say(s.text.slice(-160)); }
      if (e.type === 'tool_call') s.say(toolText(e.toolName || e.title, e.rawInput || {}));
      if (e.type === 'error') s.error = e.message;
      if (e.stopReason === 'cancelled') s.error = 'Grok stopped because it wasn\'t allowed to do something';
      if (e.type === 'end' || e.type === 'error') {
        s.usage = Object.entries(e.modelUsage || {}).map(([k, u]) => row(k, (u.inputTokens || 0) + (u.cacheReadInputTokens || 0), u.cacheReadInputTokens, u.outputTokens, u.costUSD ?? null));
        s.done = true;
      }
    },
    async signedIn(bin) { const r = await quick(bin, ['models'], { env: planEnv() }); return yesNo(r) === null ? null : !/not authenticated/i.test(r.out + r.err); },
  },

  // OpenCode is the way in to most other models: DeepSeek, Kimi, Qwen, GitHub Copilot, OpenRouter, local ones through Ollama...
  opencode: {
    name: 'OpenCode', app: 'OpenCode', bin: 'opencode', pkg: 'opencode-ai', login: ['auth', 'login'], optIn: true, keys: true,
    about: 'Brings in most other models: DeepSeek, Kimi, Qwen, Copilot, OpenRouter, or ones running on your own computer.',
    efforts: ['low', 'medium', 'high'],
    models: [],
    rulesInPrompt: true,
    env: access => ({ OPENCODE_PERMISSION: JSON.stringify({ edit: access === 'read' || access === 'none' ? 'deny' : 'allow', bash: access === 'run' ? 'allow' : 'deny', external_directory: 'deny' }) }),
    args({ model, effort }) {
      const a = ['run', '--format', 'json', '--title', 'Huddle']; // without a title it asks the AI for one
      if (model) a.push('--model', model);
      if (effort) a.push('--variant', effort);
      return a;
    },
    parse(e, s) {
      const p = e.part || {};
      if (e.type === 'text' && p.text) { s.text = p.text; s.say(p.text); }
      if (e.type === 'tool_use') s.say(toolText(p.tool, { ...p.state?.input, file_path: p.state?.input?.filePath }));
      if (e.type === 'error') s.error = e.error?.data?.message || e.error?.name || 'OpenCode stopped with an error';
      if (e.type === 'step_finish') {
        const t = p.tokens || {}, c = t.cache || {};
        const u = s.usage[0] ||= row(s.model || 'default', 0, 0, 0, 0);
        u.input += (t.input || 0) + (c.read || 0) + (c.write || 0); u.cached += c.read || 0; u.output += (t.output || 0) + (t.reasoning || 0); u.cost += p.cost || 0;
        s.done = true;
      }
    },
    async signedIn(bin) { return (await this.listModels(bin)).length > 0; },
    async listModels(bin) { const r = await quick(bin, ['models'], { timeout: 30000 }); return r.out.split('\n').map(l => l.trim()).filter(l => /^[\w.-]+\/\S+$/.test(l)).map(l => [l, '']); },
  },
};

export const AI_IDS = Object.keys(PROVIDERS);
// Where Huddle's own installs and the official installers put things, in case this window's PATH is older than they are.
export const APPS = path.join(process.env.HUDDLE_HOME || path.join(os.homedir(), '.huddle'), 'apps');
const PLACES = [path.join(APPS, 'node_modules', '.bin'), path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.grok', 'bin'), path.join(os.homedir(), '.bun', 'bin'), path.join(os.homedir(), '.opencode', 'bin'), ...(process.env.LOCALAPPDATA ? [['agy', 'bin'], ['Programs', 'OpenAI', 'Codex', 'bin'], ['Microsoft', 'WinGet', 'Links']].map(p => path.join(process.env.LOCALAPPDATA, ...p)) : []), process.env.APPDATA && path.join(process.env.APPDATA, 'npm')].filter(Boolean);
const PRETEND = ['claude', 'codex', 'gemini', 'grok'];

// Any other command-line AI. It gets the prompt as input (or as a file, with {prompt_file}) and prints its answer.
export function customAI({ name, command }) {
  name = String(name || '').trim();
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,29}$/u.test(name)) throw new Error('Give it a short name, using letters and numbers.');
  const parts = [...String(command || '').matchAll(/"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2]);
  if (!parts.length) throw new Error('Write the command that starts it.');
  const [bin, ...rest] = parts, usesFile = rest.some(a => a.includes('{prompt_file}'));
  return {
    id: `my-${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')}`, name, app: name, bin, custom: true, plain: true, efforts: [], models: [], takesModel: rest.some(a => a.includes('{model}')),
    promptFile: usesFile ? '_huddle/prompt.md' : undefined,
    args({ model }) {
      if (this.takesModel && !model) throw new Error(`Pick a model for ${name}`);
      return rest.map(a => a.replaceAll('{prompt_file}', '_huddle/prompt.md').replaceAll('{model}', model || ''));
    },
    async signedIn() { return null; },
  };
}

export function findBin(id) {
  if (process.env.HUDDLE_FAKE && !PROVIDERS[id].custom) return PRETEND.includes(id) ? process.env.HUDDLE_FAKE : null;
  if (PROVIDERS[id].custom) { const b = PROVIDERS[id].bin; return /[\\/]/.test(b) ? (fs.existsSync(b) ? b : null) : which(b); }
  return process.env[`HUDDLE_${id.toUpperCase()}_BIN`] || which(PROVIDERS[id].bin) || which(PROVIDERS[id].bin, { PATH: PLACES.join(path.delimiter) });
}

export async function checkOne(id) {
  const p = PROVIDERS[id], bin = findBin(id);
  const info = { id, name: p.name, app: p.app, installed: !!bin, signedIn: false, models: p.models, efforts: p.efforts, about: p.about, planNote: p.planNote, takesModel: p.takesModel, setsUp: !!(p.pkg || p.script) };
  if (!bin) return info;
  if (process.env.HUDDLE_FAKE && !p.custom) return { ...info, signedIn: true, models: p.models.length ? p.models : [['gpt-6.2-sol', 'demo'], ['gpt-6-luna', 'demo']] };
  const [signedIn, models] = await Promise.all([p.signedIn(bin), p.listModels?.(bin)]);
  return { ...info, signedIn, models: models?.length ? models : p.models };
}

export const readLimits = async id => (process.env.HUDDLE_FAKE || !PROVIDERS[id].limits || !findBin(id) ? [] : PROVIDERS[id].limits(findBin(id)));

export const isLimit = m => /rate.?limit|usage limit|limit reached|quota|\b429\b|exhausted|out of credits|too many requests/i.test(m || '');
export const isModel = m => /\bmodel\b/i.test(m || '') && /not (be )?(found|exist|support|available|valid)|does ?n.t exist|do(es)? not (exist|have access)|unknown|invalid|unsupported|unrecognized|no access|may not exist/i.test(m);
const isOld = m => /unexpected argument|unknown (option|argument|flag)|unrecognized (option|argument|flag)|flag provided but not defined/i.test(m || '');
export const isLogin = m => /not (signed|logged) in|isn't signed in|authenticat|log ?in\b|api key|auth method|unauthorized|\b401\b/i.test(m || '');

// ChatGPT through its kept-open app. Gives null when that isn't possible, before anything has been done.
async function askOpenApp({ model, effort, access, prompt, cwd, onSay = () => {}, signal, timeoutMs = 45 * 60e3 }) {
  const show = { commandExecution: i => `Running ${short(i.command, 80)}`, fileChange: i => `Editing ${(i.changes || []).map(c => base(c.path)).join(', ')}`, agentMessage: i => i.text }, begin = Date.now();
  try {
    const me = await warmUp(); if (!me) return null;
    const r = await open.turn(me, { model, effort, access, rules: rulesFor(access), prompt, cwd, signal, timeoutMs, onItem: (i, started) => { if (show[i.type] && started === (i.type !== 'agentMessage')) onSay(short(show[i.type](i))); } });
    if (isLogin(r.error)) open.cool(); // A new sign-in needs a fresh start
    log(`ChatGPT answered in ${Date.now() - begin} ms${r.error ? ', with an error' : ''}`); const u = r.usage;
    return { ok: !r.error, text: (r.text || '').trim(), error: r.error && short(r.error, 400), stopped: r.error === 'Stopped', usage: u ? [row(r.model || model || 'default', u.inputTokens, u.cachedInputTokens, u.outputTokens)] : [] };
  } catch (e) { log(`ChatGPT's kept-open app failed, running it the ordinary way: ${e.message}`); open.cool(); return null; }
}

// Runs one AI once. Resolves to { ok, text, error, usage } and never throws.
export async function runAI(o) {
  if (o.signal?.aborted) return { ok: false, stopped: true, error: 'Stopped', usage: [] };
  return (o.ai === 'codex' && o.saver !== false && !process.env.HUDDLE_FAKE && !process.env.HUDDLE_NO_WARM && findBin('codex') && await askOpenApp(o)) || runOnce(o);
}
function runOnce({ ai, model, effort, access, saver = true, prompt, cwd, onSay = () => {}, onLimit = () => {}, signal, timeoutMs = 45 * 60e3 }) {
  return new Promise(resolve => {
    const p = PROVIDERS[ai], bin = findBin(ai);
    if (!bin) return resolve({ ok: false, error: `${p.app} is not installed`, usage: [] });
    if (signal?.aborted) return resolve({ ok: false, stopped: true, error: 'Stopped', usage: [] });
    const s = { model, text: '', usage: [], say: t => onSay(short(t)), limit: l => onLimit(l) };
    let child, buf = '', errText = '', timedOut = false, finished = false; const begin = Date.now(); let heard = 0;
    const finish = r => { if (finished) return; finished = true; log(`${p.custom ? 'an added AI' : p.name} answered in ${Date.now() - begin} ms, first words after ${heard} ms${r.ok ? '' : ', with an error'}`); clearTimeout(timer); signal?.removeEventListener('abort', stop); resolve(r); };
    const stop = () => killTree(child);
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    let rules;
    try {
      if (saver) {
        fs.mkdirSync(path.join(cwd, '_huddle'), { recursive: true }); rules = path.join(cwd, '_huddle', 'rules.md'); fs.writeFileSync(rules, rulesFor(access));
        if (p.rulesInPrompt || p.custom) prompt = `${rulesFor(access)}\n${prompt}`;
      }
      if (p.promptFile) { fs.mkdirSync(path.join(cwd, '_huddle'), { recursive: true }); fs.writeFileSync(path.join(cwd, p.promptFile), prompt); }
      child = start(bin, p.args({ model, effort, access, rules }), { cwd, input: p.promptFile ? '' : p.input ? p.input(prompt) : prompt, env: { ...(p.custom || p.keys ? process.env : planEnv()), ...p.env?.(access, rules), ...(process.env.HUDDLE_FAKE && { HUDDLE_FAKE_AI: ai }) } });
    } catch (e) { return finish({ ok: false, error: e.message, usage: [] }); }
    signal?.addEventListener('abort', stop);
    const line = l => { if (p.plain) { l = l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ''); s.text = (s.text + l + '\n').slice(-60000); if (l.trim()) s.say(l); s.done = true; return; } l = l.trim(); if (l[0] !== '{') { if (l) errText = (errText + '\n' + l).slice(-2000); return; } let e; try { e = JSON.parse(l); } catch { return; } heard ||= Date.now() - begin; try { p.parse(e, s); } catch { /* an event shape we don't know */ }
      // It has given its final answer. Some apps then take many seconds to close, and there is nothing left to wait for.
      if (s.done && p.final && !finished) { const t = setTimeout(() => { if (finished) return; finish({ ok: !s.error, text: (s.text || '').trim(), error: s.error && short(s.error, 400), usage: s.usage, stopped: false }); killTree(child); }, 400); t.unref(); } };
    child.stdout.setEncoding('utf8').on('data', d => {
      const parts = d.split('\n'); parts[0] = buf + parts[0]; buf = parts.pop(); parts.forEach(line);
      if (buf.length > 5e7) buf = ''; // no real line is this long
    });
    child.stderr.setEncoding('utf8').on('data', d => { errText = (errText + d).slice(-2000); });
    child.on('error', e => finish({ ok: false, error: e.message, usage: s.usage }));
    ended(child, code => {
      if (finished) return;
      if (buf) line(buf);
      const stopped = !!signal?.aborted;
      let error = stopped ? 'Stopped' : timedOut ? 'Took too long and was stopped' : s.error;
      if (!error && (code !== 0 || !s.done)) error = isOld(errText) ? `Your ${p.app} doesn't know an option Huddle needs, so it is probably too old. Update it${p.update ? ` by running: ${p.update}` : ''}` : s.lastError || errText.trim().split('\n').filter(l => !/^warning:/i.test(l)).slice(-3).join(' ') || `${p.app} closed early (code ${code})`;
      finish({ ok: !error, text: (s.text || '').trim(), error: error && short(error, 400), usage: s.usage, stopped });
    });
  });
}
