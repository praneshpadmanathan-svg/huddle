// A pretend Anthropic and OpenAI API. A task about hello.txt first gets an answer that writes it with the app's own tool, then one that finishes. Anything else is finished at once.
// With shell() true, ChatGPT writes it by running a command instead.
import http from 'node:http';
import zlib from 'node:zlib';

export function fakeApi({ port = 0, onAsk = () => {}, shell = () => false } = {}) {
  const server = http.createServer((q, s) => {
    const parts = []; q.on('data', d => parts.push(d)); q.on('end', () => {
      let b = Buffer.concat(parts), j = {}; const how = q.headers['content-encoding'];
      try { b = how === 'zstd' ? zlib.zstdDecompressSync(b) : how === 'gzip' ? zlib.gunzipSync(b) : b; j = JSON.parse(b); } catch { /* not a question */ }
      const send = (type, d) => s.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`), names = [j.tools, ...(Array.isArray(j.input) ? j.input : []).map(i => i.tools)].flat().flatMap(t => t?.tools || t || []).map(t => t.name || t.function?.name || t.type), talk = JSON.stringify(j.messages || j.input || ''), make = talk.includes('hello.txt');
      if (q.method === 'POST') onAsk({ url: q.url, model: j.model, names, size: b.length, body: j });
      const stream = () => s.writeHead(200, { 'content-type': 'text/event-stream' });
      if (/\/messages(\?|$)/.test(q.url)) {
        const write = make && names.includes('Write') && !talk.includes('"tool_result"'); stream();
        send('message_start', { message: { id: 'm', type: 'message', role: 'assistant', content: [], model: j.model, usage: { input_tokens: 100, output_tokens: 1 } } });
        send('content_block_start', { index: 0, content_block: write ? { type: 'tool_use', id: 'toolu_1', name: 'Write', input: {} } : { type: 'text', text: '' } });
        send('content_block_delta', { index: 0, delta: write ? { type: 'input_json_delta', partial_json: JSON.stringify({ file_path: 'hello.txt', content: 'made by claude\n' }) } : { type: 'text_delta', text: 'Made hello.txt.' } });
        send('content_block_stop', { index: 0 }); send('message_delta', { delta: { stop_reason: write ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 20 } }); send('message_stop', {}); return s.end();
      }
      if (/\/responses(\?|$)/.test(q.url) && q.method === 'POST') {
        const words = { type: 'message', id: 'x', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Made hello.txt.', annotations: [] }] };
        const cmd = 'echo "made by codex" > hello.txt', patch = '*** Begin Patch\n*** Add File: hello.txt\n+made by codex\n*** End Patch', done = Array.isArray(j.input) && j.input.some(i => /_call_output$/.test(i.type));
        // Newer models get one tool, `exec`, which runs JavaScript that calls the others.
        const item = !make ? words : !done && names.includes('exec') ? { type: 'custom_tool_call', id: 'c', call_id: 'c1', name: 'exec', namespace: 'functions', input: shell() ? `text(await tools.exec_command({ cmd: ${JSON.stringify(cmd)} }))` : `text(await tools.apply_patch(${JSON.stringify(patch)}))`, status: 'completed' }
          : !done && names.includes('apply_patch') ? { type: 'custom_tool_call', id: 'c', call_id: 'c1', name: 'apply_patch', input: patch, status: 'completed' }
          : !done && names.includes('exec_command') ? { type: 'function_call', id: 'c', call_id: 'c1', name: 'exec_command', arguments: JSON.stringify({ cmd }) }
          : words;
        stream(); send('response.created', { response: { id: 'r' } }); send('response.output_item.done', { output_index: 0, item }); send('response.completed', { response: { id: 'r', output: [item], usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 } } }); return s.end();
      }
      if (/\/chat\/completions$/.test(q.url)) { // Grok and OpenCode, which name the same thing differently
        const tool = make && !/"role":"tool"/.test(talk) && names.includes('write') && { write: { [/"filePath"/.test(JSON.stringify(j.tools)) ? 'filePath' : 'file_path']: 'hello.txt', content: 'made by the app\n' } };
        const say = (delta, finish_reason = null, usage) => s.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: j.model, choices: [{ index: 0, delta, finish_reason }], usage })}\n\n`); stream();
        say(tool ? { role: 'assistant', tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'write', arguments: JSON.stringify(tool.write) } }] } : { role: 'assistant', content: 'Made hello.txt.' });
        say({}, tool ? 'tool_calls' : 'stop', { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }); s.write('data: [DONE]\n\n'); return s.end();
      }
      s.writeHead(200, { 'content-type': 'application/json' }); s.end('{"data":[],"models":[]}');
    });
  });
  return new Promise(ok => server.listen(port, '127.0.0.1', () => ok(server)));
}
