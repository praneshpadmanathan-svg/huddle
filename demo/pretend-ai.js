#!/usr/bin/env node
// Stands in for all four AI apps in the demo and the tests. It calls no AI.
// It prints the same event formats the real apps print, with made-up token counts.
import fs from 'node:fs';
const ai = process.env.HUDDLE_FAKE_AI || 'claude', args = process.argv.slice(2), speed = Number(process.env.HUDDLE_FAKE_SPEED ?? 1);
const wait = s => new Promise(r => setTimeout(r, s * 1000 * speed));
const put = o => process.stdout.write(JSON.stringify(o) + '\n');
const prompt = ai === 'grok' ? fs.readFileSync('_huddle/prompt.md', 'utf8') : ai === 'gemini' ? JSON.parse(fs.readFileSync(0, 'utf8').split('\n')[0]).message.content : fs.readFileSync(0, 'utf8');
const model = args[args.indexOf('--model') + 1 || 1e9] || { claude: 'sonnet', codex: 'gpt-6.2-sol', gemini: 'gemini-3.5-flash', grok: 'grok-4.6' }[ai];
const tokens = [9000 + prompt.length * 7, 1400 + prompt.length % 900], cached = Math.round(tokens[0] * 0.6);

const say = t => put({ claude: { type: 'assistant', message: { content: [{ type: 'text', text: t }] } }, codex: { type: 'item.completed', item: { type: 'agent_message', text: t } }, gemini: { event: 'step_update', step_update: { state: 'ACTIVE', step_type: 'agent_response', text_delta: t + '\n' } }, grok: { type: 'text', data: t + '\n' } }[ai]);
const edit = (file, text) => {
  put({ claude: { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: file } }] } }, codex: { type: 'item.completed', item: { type: 'file_change', changes: [{ path: file, kind: 'add' }] } }, gemini: { event: 'step_update', step_update: { state: 'ACTIVE', step_type: 'tool', tool_name: 'write_file', tool_info: { args: { file_path: file } } } }, grok: { type: 'tool_call', toolName: 'write_file', rawInput: { path: file } } }[ai]);
  fs.writeFileSync(file, text);
};
const note = t => fs.appendFileSync('_huddle/notes.md', `- ${t}\n`);
const end = t => {
  if (t) say(t);
  if (ai === 'claude') { put({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.34, resetsAt: Math.floor(Date.now() / 1000) + 9000 } }); put({ type: 'result', subtype: 'success', is_error: false, result: t, modelUsage: { [model]: { inputTokens: tokens[0] - cached, cacheReadInputTokens: cached, cacheCreationInputTokens: 0, outputTokens: tokens[1], costUSD: 0.04 } } }); }
  if (ai === 'codex') put({ type: 'turn.completed', usage: { input_tokens: tokens[0], cached_input_tokens: cached, output_tokens: tokens[1] } });
  if (ai === 'gemini') put({ event: 'result', result: { status: 'SUCCESS', response: t, usage: { input_tokens: tokens[0], output_tokens: tokens[1], thinking_tokens: 0, cache_read_tokens: cached } } });
  if (ai === 'grok') put({ type: 'end', stopReason: 'end_turn', modelUsage: { [model]: { inputTokens: tokens[0] - cached, cacheReadInputTokens: cached, outputTokens: tokens[1] } } });
};
const die = m => { if (ai === 'claude') put({ type: 'result', is_error: true, result: m }); else if (ai === 'codex') put({ type: 'turn.failed', error: { message: m } }); else if (ai === 'gemini') put({ event: 'result', result: { status: 'ERROR', error: m } }); else put({ type: 'error', message: m }); process.exit(1); };

if ((process.env.HUDDLE_FAKE_LIMIT || '').split(',').includes(ai)) die('You have hit your usage limit');
const json = o => end('```json\n' + JSON.stringify(o) + '\n```');
const task = (id, title, who, instructions, after = []) => ({ id, title, who, instructions, after });
const page = body => `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <title>Study timer</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n${body}\n  <script src="timer.js"></script>\n</body>\n</html>\n`;

const later = prompt.includes('This continues earlier work');
if (process.env.HUDDLE_FAKE_FAIL) die(process.env.HUDDLE_FAKE_FAIL);
const split = prompt.match(/Who can take a part: (.+)\.$/m)?.[1];
if (later && !prompt.includes('Check that the parts') && !prompt.includes('Split this task')) {
  await wait(1); say('Reading what was made'); await wait(3);
  const css = fs.existsSync('style.css') ? fs.readFileSync('style.css', 'utf8') : ''; edit('style.css', `${css}#start { font-size: 28px; }\n`); await wait(1); end('This is a demo, so no real AI was used. The start button is bigger now.');
} else if (prompt.includes('Split this task between AI helpers') || (split && !/\bone line\b/i.test(prompt.split('Work in the current folder')[0]))) {
  say('Looking at the project'); await wait(2.5);
  const names = split ? split.split(', ') : [...prompt.matchAll(/^- ((?:Claude|ChatGPT|Gemini|Grok)(?: \d)?)[.,]/gm)].map(m => m[1]);
  const jobs = [['page', 'Build the page', 'Make index.html.'], ['timer', 'Write the timer logic', 'Make timer.js.'], ['look', 'Design the look', 'Make style.css.'], ['guide', 'Write the guide', 'Update README.md.']];
  json({ summary: 'Four parts that can be built at the same time.', tasks: jobs.map(([id, title, ins], i) => task(id, title, names[i % names.length], ins)) });
} else if (prompt.includes('Check that the parts fit together')) {
  say('Reading the combined work'); await wait(3);
  if (fs.existsSync('test.html') || !fs.existsSync('timer.js') || prompt.includes('No more helpers')) json({ done: true, answer: 'This is a demo, so no real AI was used.\n\nThe team built a small study timer: a page, the timer code, the styling and a guide. Then a fifth helper was added to test it. Open index.html to use it.', tasks: [] });
  else json({ done: false, answer: '', tasks: [task('test', 'Test the timer', 'ChatGPT', 'Make test.html to check the timer.')] });
} else if (prompt.includes('Two helpers changed the same lines')) {
  await wait(1);
  for (const [, f] of prompt.matchAll(/^- (.+)$/gm)) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^(<{7}|={7}|>{7}).*\n/gm, ''));
  end('Kept both changes.');
} else {
  const job = prompt.match(/## Your part: (.+)/)?.[1] || 'guide', b = 'board.md';
  await wait(1 + Math.random()); say('Reading the project and the board'); fs.existsSync(`_huddle/${b}`) && fs.readFileSync(`_huddle/${b}`);
  if (/page/i.test(job)) { note('The page uses #time for the clock and #start for the button'); await wait(4); edit('index.html', page('  <main>\n    <h1>Study timer</h1>\n    <p id="time">25:00</p>\n    <button id="start">Start</button>\n  </main>')); await wait(2); end('Built index.html with a clock (#time) and a start button (#start).'); }
  else if (/logic/i.test(job)) { await wait(3); note('Got it, timer.js looks for #time and #start'); edit('timer.js', "let left = 25 * 60, tick;\nconst show = () => { time.textContent = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`; };\nconst time = document.querySelector('#time'), start = document.querySelector('#start');\nstart.onclick = () => {\n  if (tick) { clearInterval(tick); tick = null; start.textContent = 'Start'; return; }\n  start.textContent = 'Pause';\n  tick = setInterval(() => { if (left > 0) left--; else { clearInterval(tick); tick = null; } show(); }, 1000);\n};\nshow();\n"); await wait(3); end('Wrote timer.js. It counts down from 25 minutes and can pause.'); }
  else if (/look/i.test(job)) { await wait(2); note('Big clock, one button, works on phones'); edit('style.css', 'body { font-family: system-ui; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #f6d55c; }\nmain { text-align: center; }\n#time { font-size: clamp(64px, 22vw, 200px); margin: 0; font-variant-numeric: tabular-nums; }\nbutton { font: inherit; padding: 14px 36px; }\n'); await wait(4); end('Styled the page in style.css.'); }
  else if (/test/i.test(job)) { await wait(4); edit('test.html', page('  <p id="time"></p><button id="start"></button>\n  <p id="result"></p>')); await wait(2); end('Added test.html. The names match between the page and the timer.'); }
  else { await wait(3); edit('README.md', '# My project\n\nA study timer. Open `index.html` in a browser and press Start.\n'); await wait(2); end('Wrote the guide in README.md.'); }
}
