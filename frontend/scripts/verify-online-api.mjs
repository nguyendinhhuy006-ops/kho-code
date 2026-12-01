import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
const base = process.argv[2];
if (!base) throw new Error('Usage: node scripts/verify-online-api.mjs <base-url> [frontend-origin]');
const origin = process.argv[3] ?? new URL(base).origin;
const expectedHost = new URL(origin).host;
async function check(path, status, init = {}) {
  const url = new URL(path, base);
  const response = await new Promise((resolve, reject) => {
    const request = (url.protocol === 'http:' ? http : https).request(url, {
      method: init.method ?? 'GET',
      headers: { ...(url.protocol === 'http:' ? { Host: expectedHost } : {}), ...init.headers },
      signal: AbortSignal.timeout(30000),
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }));
      res.on('error', reject);
    });
    request.on('error', reject);
    request.end(init.body);
  });
  const body = JSON.parse(response.text);
  assert.equal(response.status, status, `${path}: ${JSON.stringify(body)}`);
  console.log(JSON.stringify({ path, status, ok: body.ok, database: body.database }));
  return body;
}
const health = await check('/api/health', 200);
assert.equal(health.database, 'postgresql');
await check('/api/session', 401);
const request = { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' };
// Missing credentials return before the failed-login counter is changed.
await check('/api/auth/login', 401, request);
await check('/api/auth/login', 403, { ...request, headers: { ...request.headers, Origin: 'https://untrusted.example' } });
await check('/api/auth/login', 403, { ...request, headers: { ...request.headers, 'Sec-Fetch-Site': 'cross-site' } });
console.log('API health, authentication guard and origin checks passed.');
