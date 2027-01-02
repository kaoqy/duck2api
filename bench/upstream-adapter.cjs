'use strict';

// scripts/stub-upstream.js already supplies latency, token pacing and failures.
// Adapt its OpenAI SSE to DuckAIClient's native protocol, without a real network
// exit, challenge or captcha. No production source is copied or changed.
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { createSseParser } = require(path.join(process.env.CAPACITY_ROOT, 'duck-main/src/sse'));
const target = process.env.CAPACITY_STUB;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(target || '')) throw new Error('loopback CAPACITY_STUB is required');

let active = 0;
let peak = 0;
let calls = 0;
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (req.method === 'GET' && pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end('<html data-version-tag="capacity" data-version-sha="local"></html>');
  }
  if (req.method === 'GET' && pathname === '/duckchat/v1/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"ok":true}');
  }
  if (req.method === 'GET' && pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, active, peak, calls, rssBytes: process.memoryUsage().rss }));
  }
  if (req.method !== 'POST' || pathname !== '/duckchat/v1/chat') {
    res.writeHead(404);
    return res.end();
  }
  const controller = new AbortController();
  let completed = false;
  res.once('close', () => { if (!completed) controller.abort(); });
  active += 1;
  peak = Math.max(peak, active);
  calls += 1;
  try {
    const pieces = [];
    for await (const piece of req) pieces.push(piece);
    const body = JSON.parse(Buffer.concat(pieces).toString() || '{}');
    const upstream = await fetch(`${target}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, stream: true }),
      signal: controller.signal,
    });
    if (!upstream.ok) {
      res.writeHead(upstream.status, { 'content-type': 'application/json' });
      res.end(await upstream.text());
      completed = true;
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    let buffered = '';
    const parser = createSseParser((_event, payload) => {
      if (payload === '[DONE]') {
        buffered += 'data: [DONE]\n\n';
        return;
      }
      const data = JSON.parse(payload);
      for (const choice of data.choices || []) {
        const text = choice.delta?.content;
        if (typeof text === 'string') {
          buffered += `data: ${JSON.stringify({ role: 'assistant', message: text })}\n\n`;
        }
      }
    });
    const decoder = new TextDecoder();
    for await (const piece of upstream.body) {
      parser.push(decoder.decode(piece, { stream: true }));
      if (buffered) {
        const output = buffered;
        buffered = '';
        if (!res.write(output)) await once(res, 'drain', { signal: controller.signal });
      }
    }
    parser.push(decoder.decode());
    parser.end();
    completed = true;
    res.end(buffered);
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: error.message } }));
    } else res.destroy();
  } finally {
    active -= 1;
  }
});
server.keepAliveTimeout = 65000;
server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  process.stdout.write(`[adapter] listening on ${url}\n`);
  if (process.send) process.send({ ready: true, url });
});
function stop() {
  server.close(() => process.exit(0));
  server.closeIdleConnections?.();
  setTimeout(() => { server.closeAllConnections?.(); process.exit(0); }, 1500).unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
