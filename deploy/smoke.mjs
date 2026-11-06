#!/usr/bin/env node
/**
 * Production smoke test — dependency-free, cross-platform (Node >= 18).
 *
 *   node deploy/smoke.mjs --base http://localhost:8080
 *   node deploy/smoke.mjs --base https://rms.example.com --user admin --pass <pw>
 *
 * Exercises the real deployed stack through the EDGE (not the backend
 * directly), so TLS/proxy/static/SPA-fallback/API/auth are all covered.
 * Exit code 0 = all checks passed. Never prints secret values.
 */
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const BASE = arg('base', 'http://localhost:8080').replace(/\/+$/, '');
const USER = arg('user', 'admin');
const PASS = arg('pass', '');
const TIMEOUT = Number(arg('timeout', '10000'));

const results = [];
let token = null;

async function req(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
  if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await fetch(`${BASE}${path}`, {
      ...opts,
      headers,
      redirect: 'manual',
      signal: ctrl.signal,
    });
    const text = await res.text();
    return { res, text, json: safeJson(text) };
  } finally {
    clearTimeout(timer);
  }
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function expect200(name, path, opts) {
  try {
    const { res, json } = await req(path, opts);
    const bodyOk = json ? json.success !== false : true;
    check(name, res.status === 200 && bodyOk, `status=${res.status}`);
    return res;
  } catch (err) {
    check(name, false, String(err.message || err));
    return null;
  }
}

// ---------------------------------------------------------------------------
console.log(`\n=== PRODUCTION SMOKE TEST — ${BASE} ===\n`);

// 1. Health (through the edge)
{
  const r = await expect200('GET /health', '/health');
  if (r?.headers?.get('x-powered-by')) check('x-powered-by hidden', false, 'header present');
  else check('x-powered-by hidden', true);
}

// 2. Readiness (DB connectivity gate)
{
  try {
    const { res, json } = await req('/health/ready');
    check('GET /health/ready ready=true', res.status === 200 && json?.data?.ready === true, `status=${res.status}`);
    check('readiness reports database', json?.data?.database !== undefined, `db=${json?.data?.database}`);
  } catch (err) {
    check('GET /health/ready', false, String(err.message || err));
  }
}

// 3. SPA root + asset caching + security headers
let assetPath = null;
{
  try {
    const { res, text } = await req('/');
    check('GET / (SPA shell)', res.status === 200 && text.includes('id="root"'), `status=${res.status}`);
    const cc = res.headers.get('cache-control') || '';
    check('index.html not cached', /no-cache/i.test(cc), cc || '(none)');
    const m = text.match(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/);
    assetPath = m ? m[1] : null;
    check('hashed asset referenced', Boolean(assetPath), assetPath || 'none found');
  } catch (err) {
    check('GET / (SPA shell)', false, String(err.message || err));
  }

  if (assetPath) {
    try {
      const { res } = await req(assetPath);
      const cc = res.headers.get('cache-control') || '';
      check('asset served', res.status === 200, `status=${res.status}`);
      check('hashed asset immutable', /immutable/i.test(cc), cc);
    } catch (err) {
      check('asset served', false, String(err.message || err));
    }
  }

  // SPA fallback for a deep client route
  try {
    const { res, text } = await req('/orders');
    check('SPA fallback /orders -> index.html', res.status === 200 && text.includes('id="root"'), `status=${res.status}`);
  } catch (err) {
    check('SPA fallback', false, String(err.message || err));
  }
}

// 4. /metrics must NOT be reachable through the public edge
{
  try {
    const { res, text } = await req('/metrics');
    const leaks = /rms_http_requests_total|process_resident_memory_bytes/.test(text);
    check(
      '/metrics not exposed publicly',
      res.status === 404 && !leaks,
      `status=${res.status} leak=${leaks}`,
    );
  } catch (err) {
    check('/metrics not exposed publicly', false, String(err.message || err));
  }
}

// 5. Authentication
if (!PASS) {
  console.log('\n[SKIP] login + authenticated API checks (no --pass provided)\n');
} else {
  try {
    const { res, json } = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: USER, password: PASS }),
    });
    token = json?.data?.token || json?.token || null;
    check('POST /api/v1/auth/login', res.status === 200 && Boolean(token), `status=${res.status}`);
    if (token) check('JWT issued (value withheld)', true);
  } catch (err) {
    check('POST /api/v1/auth/login', false, String(err.message || err));
  }

  if (token) {
    // Wrong credentials must fail
    try {
      const { res } = await req('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: USER, password: 'definitely-wrong' }),
      });
      check('invalid credentials rejected', res.status >= 400 && res.status < 500, `status=${res.status}`);
    } catch (err) {
      check('invalid credentials rejected', false, String(err.message || err));
    }

    // Authenticated reads across every core surface
    await expect200('GET /api/v1/auth/me', '/api/v1/auth/me');
    await expect200('GET /api/v1/menu', '/api/v1/menu');
    await expect200('GET /api/v1/tables', '/api/v1/tables');
    await expect200('GET /api/v1/orders', '/api/v1/orders');
    await expect200('GET /api/v1/kitchen/orders', '/api/v1/kitchen/orders');
    await expect200('GET /api/v1/notifications', '/api/v1/notifications');
    await expect200('GET /api/v1/notifications/unread-count', '/api/v1/notifications/unread-count');
    await expect200('GET /api/v1/categories', '/api/v1/categories');
    await expect200('GET /api/v1/reports/sales (ADMIN)', '/api/v1/reports/sales');
    await expect200('GET /api/v1/users (ADMIN)', '/api/v1/users');
  }

  // 6. Security: auth gate, CORS fail-closed, headers
  try {
    const { res } = await req('/api/v1/orders', { headers: { Authorization: 'Bearer not-a-real-token' } });
    const saved = token;
    token = null;
    check('bogus token rejected', res.status === 401, `status=${res.status}`);
    token = saved;
  } catch (err) {
    check('bogus token rejected', false, String(err.message || err));
  }

  try {
    const { res } = await req('/api/v1/menu', { headers: { Origin: 'https://evil.example' } });
    const acao = res.headers.get('access-control-allow-origin');
    check('CORS fails closed for unknown origin', !acao || acao === 'null', `acao=${acao ?? '(none)'}`);
  } catch (err) {
    check('CORS fails closed', false, String(err.message || err));
  }

  try {
    const { res } = await req('/api/v1/menu', { headers: { Origin: BASE.replace(/^https?:\/\//, '') } });
    // Origin header must be a full origin (scheme included) — send a realistic one
    void res;
  } catch {
    /* informational only */
  }

  try {
    const { res } = await req('/api/v1/menu', { headers: { Origin: 'http://localhost:8080' } });
    const acao = res.headers.get('access-control-allow-origin');
    const allowed = process.env.CORS_ALLOW_ORIGIN || 'http://localhost:8080';
    check('CORS allows configured origin', acao === allowed, `acao=${acao ?? '(none)'} expected=${allowed}`);
  } catch (err) {
    check('CORS allows configured origin', false, String(err.message || err));
  }

  try {
    const { res } = await req('/api/v1/menu');
    check(
      'API security headers',
      res.headers.get('x-content-type-options') === 'nosniff' &&
        res.headers.get('x-frame-options') === 'DENY' &&
        Boolean(res.headers.get('content-security-policy')),
      `csp=${res.headers.get('content-security-policy') ? 'set' : 'missing'}`,
    );
  } catch (err) {
    check('API security headers', false, String(err.message || err));
  }
}

// ---------------------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
const passed = results.length - failed.length;
console.log(`\n============================================================`);
console.log(`SMOKE RESULT: ${passed}/${results.length} passed${failed.length ? `, ${failed.length} FAILED` : ''}`);
if (failed.length) failed.forEach((f) => console.log(`  FAILED: ${f.name} ${f.detail}`));
console.log(`============================================================\n`);
process.exit(failed.length ? 1 : 0);
