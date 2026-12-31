// OpenAI and xAI don't reliably accept calls straight from a web page, so these two go through here.
// It passes the person's own key and request along and sends the reply back. Nothing is stored or logged.
const TO = { openai: 'https://api.openai.com/v1/', xai: 'https://api.x.ai/v1/' };
const PATHS = { GET: ['models'], POST: ['chat/completions'] };

async function relay(req) {
  const url = new URL(req.url), site = req.headers.get('sec-fetch-site'), to = url.searchParams.get('to'), path = url.searchParams.get('path');
  const say = (status, message) => Response.json({ error: { message } }, { status });
  if (site && site !== 'same-origin') return say(403, 'Not allowed');
  if (!Object.hasOwn(TO, to) || !PATHS[req.method]?.includes(path)) return say(404, 'Not found');
  const key = req.headers.get('x-key');
  if (!key) return say(401, 'Add your key first');
  let body;
  if (req.method === 'POST') { body = await req.text(); if (body.length > 4e6) return say(413, 'That is too long to send'); }
  try {
    const r = await fetch(TO[to] + path, { method: req.method, body, signal: req.signal, headers: { authorization: `Bearer ${key}`, ...(body && { 'content-type': 'application/json' }) } });
    return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
  } catch { return say(502, 'Could not reach that AI. Try again.'); }
}
export const GET = relay, POST = relay;
