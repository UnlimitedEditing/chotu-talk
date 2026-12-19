// Chotu Talk relay: serves index.html and forwards chat messages to a Graydient persona.
// Zero dependencies (Node 18+). Your Graydient key stays in this process; the phone only ever holds the relay token.
//
//   node relay.mjs                 -> http://localhost:8787 , prints the token
//   RELAY_TOKEN=... PORT=9000 node relay.mjs
//
// Key: GRAYDIENT_API_KEY env, else "apiKey" in ~/.graydient/config.json (the same login the graydient CLI uses).
// Base URL: GRAYDIENT_API_URL env, else "baseUrl" in that file, else https://app.graydient.ai/api/v3/
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
let fileCfg = {};
try { fileCfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.graydient', 'config.json'), 'utf8')); } catch {}
const KEY = process.env.GRAYDIENT_API_KEY || fileCfg.apiKey || '';
const BASE = (process.env.GRAYDIENT_API_URL || fileCfg.baseUrl || 'https://app.graydient.ai/api/v3/').replace(/\/?$/, '/');
const TOKEN = process.env.RELAY_TOKEN || crypto.randomBytes(9).toString('hex');
// Optional: RELAY_PERSONAS=bot-a,bot-b limits which personas this relay will call.
const TTS_URL = (process.env.TTS_URL || 'http://127.0.0.1:8788').replace(/\/$/, '');   // tts_server.py (Kokoro), optional
const ALLOWED = (process.env.RELAY_PERSONAS || '').split(',').map(s => s.trim()).filter(Boolean);

if (!KEY) { console.error('No Graydient API key found (set GRAYDIENT_API_KEY or run the graydient CLI login).'); process.exit(1); }

const cors = {
  'access-control-allow-origin': '*',            // safe: every call still needs the token
  'access-control-allow-headers': 'content-type, x-token',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-max-age': '86400',
  'access-control-expose-headers': 'x-gen-ms, x-sample-rate',
};
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store', ...cors }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
const okToken = t => { const a = Buffer.from(String(t || '')), b = Buffer.from(TOKEN); return a.length === b.length && crypto.timingSafeEqual(a, b); };

// One chat at a time per key (Graydient's rule); later ones wait their turn.
let chain = Promise.resolve();
const serial = fn => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };

async function chat(persona, prompt, sessionId, signal) {
  const t0 = Date.now();
  const r = await fetch(BASE + 'chat/', {
    method: 'POST',
    signal: AbortSignal.any([AbortSignal.timeout(60_000), signal]),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}`, accept: 'application/vnd.api+json' },
    body: JSON.stringify({ persona, prompt, sync: true, session_id: sessionId || `chotu-${Date.now()}` }),
  });
  if (!r.ok) throw Object.assign(new Error(`Graydient answered ${r.status}: ${(await r.text()).slice(0, 200)}`), { status: 502 });
  const j = await r.json();
  const raw = j.data ?? j;
  const item = Array.isArray(raw) ? raw[0] : raw;
  const a = item?.attributes ?? item ?? {};
  const text = String(a.response_text ?? '').replace(/<\/?[a-z][a-z0-9]*>/gi, '').trim();
  return { text, seconds: (Date.now() - t0) / 1000 };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') return send(res, 204, '');
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html'))
    return send(res, 200, fs.readFileSync(path.join(here, 'index.html'), 'utf8'), 'text/html');
  if (req.method === 'GET' && url.pathname === '/capture-worklet.js')
    return send(res, 200, fs.readFileSync(path.join(here, 'capture-worklet.js'), 'utf8'), 'text/javascript');
  if (url.pathname === '/api/ping') {
    if (!okToken(req.headers['x-token'])) return send(res, 401, { error: 'bad token' });
    const tts = await fetch(TTS_URL + '/health', { signal: AbortSignal.timeout(1500) }).then(r => r.ok, () => false);
    return send(res, 200, { ok: true, tts });
  }
  if (req.method === 'POST' && url.pathname === '/api/tts') {
    if (!okToken(req.headers['x-token'])) return send(res, 401, { error: 'bad or missing relay token' });
    let body = ''; for await (const c of req) { body += c; if (body.length > 5_000) return send(res, 413, { error: 'too big' }); }
    try {
      const up = await fetch(TTS_URL + '/tts', { method: 'POST', body, headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(60_000) });
      const buf = Buffer.from(await up.arrayBuffer());
      res.writeHead(up.status, { 'content-type': up.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'no-store', 'x-gen-ms': up.headers.get('x-gen-ms') || '', 'x-sample-rate': up.headers.get('x-sample-rate') || '24000', ...cors });
      return res.end(buf);
    } catch (e) { return send(res, 502, { error: 'voice server not reachable: ' + e.message }); }
  }
  if (req.method === 'POST' && url.pathname === '/api/chat') {
    if (!okToken(req.headers['x-token'])) return send(res, 401, { error: 'bad or missing relay token' });
    let body = ''; for await (const c of req) { body += c; if (body.length > 20_000) return send(res, 413, { error: 'too big' }); }
    let j; try { j = JSON.parse(body); } catch { return send(res, 400, { error: 'bad json' }); }
    const persona = String(j.persona || '').trim(), prompt = String(j.prompt || '').trim();
    if (!persona || !prompt) return send(res, 400, { error: 'persona and prompt are required' });
    if (ALLOWED.length && !ALLOWED.includes(persona)) return send(res, 403, { error: 'persona not allowed by this relay' });
    // If the page gives up (an early start the user talked over), stop the upstream call and free the line at once.
    const ctl = new AbortController(); res.on('close', () => { if (!res.writableFinished) ctl.abort(); });
    try {
      const out = await serial(() => { if (ctl.signal.aborted) throw new Error('client left'); return chat(persona, prompt, j.session_id, ctl.signal); });
      console.log(`${new Date().toISOString()} ${persona} ${out.seconds.toFixed(1)}s ${out.text.length} chars`);
      return send(res, 200, out);
    } catch (e) { if (ctl.signal.aborted) return; console.error(e.message); return send(res, e.status || 500, { error: e.message }); }
  }
  send(res, 404, { error: 'not found' });
}).listen(PORT, () => {
  console.log(`Chotu Talk relay on http://localhost:${PORT}`);
  console.log(`Token: ${TOKEN}`);
  console.log(`Phone link (put your tunnel URL in front): <tunnel-url>/#t=${TOKEN}&persona=<your-bot>`);
});
