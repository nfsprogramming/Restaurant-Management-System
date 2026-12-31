// =============================================================================
// Phase 20 load test — Restaurant Management System
//
// Methodology follows docs/phase-18/PHASE-18-LOAD-TEST-PLAN.md:
//   * same weighted scenarios (S1..S7), same latency/error thresholds
//   * same think time (2-5s), login-once-per-VU, staged ramp to 120 VUs
// Deviation (documented in PHASE-19-LOAD-TEST-RESULTS.md):
//   * duration is scaled from 47 min to ~11 min — this run targets the local
//     production-identical Docker stack on a single host, not the 47-minute
//     dedicated staging profile.
//
// GATE LOGIC (Phase 20):
//   * unexpected_failure (5xx, timeout, connection error) → MUST BE 0
//   * server_error (5xx) → informational, tracked separately
//   * business_conflict (400/409 races) → informational, expected under load
//   * http_req_failed (k6 built-in, includes 4xx) → NOT used as gate
//   * Latency p95/p99 → within documented requirements
//
// Everything runs against the REAL deployed stack (Caddy edge on :8080).
// Credentials are the local seed accounts (deploy/.env.local stack only).
// =============================================================================
import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const API = __ENV.API_BASE_URL || 'http://localhost:8080/api/v1';
const STAFF_USER = __ENV.STAFF_USER || 'staff';
const STAFF_PASS = __ENV.STAFF_PASS || 'staff123';
const ADMIN_USER = __ENV.ADMIN_USER || 'admin';
const ADMIN_PASS = __ENV.ADMIN_PASS || 'admin123';

// --- Custom Metrics ---
// GATE: unexpected failures (5xx, timeout, connection error) → MUST BE 0
const unexpectedFailure = new Rate('unexpected_failure');

// Informational: 5xx errors
const serverError = new Rate('server_error');

// Informational: expected business conflicts (400/409 races)
const businessConflict = new Rate('business_conflict');

// Latency trends
const orderLatency = new Trend('order_latency');
const paymentLatency = new Trend('payment_latency');
const dashboardLatency = new Trend('dashboard_latency');

export const options = {
  scenarios: {
    weighted_flows: {
      executor: 'ramping-vus',
      startVUs: 0,
      // QUICK=1 runs a 30s/5-VU sanity profile (script validation only).
      stages:
        __ENV.QUICK === '1'
          ? [
              { duration: '5s', target: 5 },
              { duration: '25s', target: 5 },
            ]
          : [
              { duration: '1m', target: 25 }, // Phase 1: warm-up
              { duration: '2m', target: 25 }, // Phase 2: steady
              { duration: '1m', target: 60 }, // Phase 3: ramp-up
              { duration: '2m', target: 60 }, // Phase 4: peak
              { duration: '1m', target: 120 }, // Phase 5: stress ramp
              { duration: '3m', target: 120 }, // Phase 6: peak stress
              { duration: '1m', target: 0 }, // Phase 7: cool-down
            ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    // GATE: No unexpected infrastructure failures (5xx, timeout, connection error)
    unexpected_failure: ['rate==0'],

    // Latency gates (from plan §4.1)
    http_req_duration: ['p(95)<2000', 'p(99)<5000'],
    order_latency: ['p(95)<3000'],
    payment_latency: ['p(95)<5000'],
    dashboard_latency: ['p(95)<2000'],

    // Informational (not gates)
    server_error: ['rate<0.01'],
    business_conflict: ['rate<0.05'],
  },
};

// --- per-VU session cache (module state is per-VU in k6) --------------------
let staffToken = null;
let adminToken = null;

function login(username, password) {
  const res = http.post(
    `${API}/auth/login`,
    JSON.stringify({ username, password }),
    { headers: { 'Content-Type': 'application/json' }, tags: { name: 'login' } },
  );
  check(res, { 'login 200': (r) => r.status === 200 });
  return res.status === 200 ? res.json('token') : null;
}

function staff() {
  if (!staffToken) staffToken = login(STAFF_USER, STAFF_PASS);
  return staffToken;
}

function admin() {
  if (!adminToken) adminToken = login(ADMIN_USER, ADMIN_PASS);
  return adminToken;
}

function headers(token) {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

// --- metric classification ---------------------------------------------------
function classify(res, start, trend) {
  const is5xx = res.status >= 500;
  const isTimeout = res.error && (res.error.includes('timeout') || res.error.includes('ETIMEDOUT'));
  const isConnectionError = res.error && (res.error.includes('ECONNREFUSED') || res.error.includes('ENOTFOUND') || res.error.includes('EAI_AGAIN'));

  const unexpected = is5xx || isTimeout || isConnectionError;
  unexpectedFailure.add(unexpected ? 1 : 0);
  serverError.add(is5xx ? 1 : 0);

  const conflict = !unexpected && (res.status === 400 || res.status === 409);
  businessConflict.add(conflict ? 1 : 0);

  if (trend) trend.add(Date.now() - start);
  return res;
}

function json(res) {
  try {
    return res.json();
  } catch (e) {
    return null;
  }
}

function pick(arr) {
  return arr.length > 0 ? arr[Math.floor(Math.random() * arr.length)] : null;
}

function randomItems(menu, count) {
  const shuffled = menu.slice().sort(() => Math.random() - 0.5);
  return shuffled.slice(0, count).map((item) => ({ foodId: item.id, quantity: 1 }));
}

// --- scenarios (plan S1..S7) -------------------------------------------------
function s1Dashboard(t) {
  group('S1 dashboard', () => {
    const start = Date.now();
    const res = classify(
      http.get(`${API}/reports/dashboard`, { headers: headers(t) }),
      start,
      dashboardLatency,
    );
    check(res, { 'dashboard 200': (r) => r.status === 200 });
  });
}

function s2MenuBrowse() {
  group('S2 menu browse', () => {
    const res = http.get(`${API}/menu`, { headers: headers(staff()) });
    check(res, { 'menu 200': (r) => r.status === 200 });
    sleep(Math.random() * 2 + 1); // browse time
  });
}

function s3OrderCreation(t) {
  group('S3 order creation', () => {
    const tables = http.get(`${API}/tables?status=AVAILABLE`, { headers: headers(t) });
    check(tables, { 'available tables 200': (r) => r.status === 200 });
    const free = json(tables) || [];
    if (free.length === 0) {
      // Every table is in use — legitimate steady state, not an error.
      http.get(`${API}/orders`, { headers: headers(t) });
      return;
    }
    const menuRes = http.get(`${API}/menu`, { headers: headers(t) });
    const menu = (json(menuRes) || []).filter((item) => item.available !== false);
    if (menu.length === 0) return;

    const payload = JSON.stringify({
      tableNumber: pick(free).tableNumber,
      items: randomItems(menu, Math.floor(Math.random() * 3) + 1),
    });
    const start = Date.now();
    const res = classify(
      http.post(`${API}/orders`, payload, { headers: headers(t) }),
      start,
      orderLatency,
    );
    const created = check(res, { 'order created': (r) => r.status === 200 });
    if (!created && [400, 409].includes(res.status)) {
      // Table was taken between GET and POST — retry once with a fresh list.
      const again = http.get(`${API}/tables?status=AVAILABLE`, { headers: headers(t) });
      const stillFree = json(again) || [];
      if (stillFree.length > 0) {
        const retry = classify(
          http.post(
            `${API}/orders`,
            JSON.stringify({
              tableNumber: pick(stillFree).tableNumber,
              items: randomItems(menu, 1),
            }),
            { headers: headers(t) },
          ),
          start,
          orderLatency,
        );
        check(retry, { 'order created on retry': (r) => r.status === 200 });
      }
    }
  });
}

function s4KitchenOps(t) {
  group('S4 kitchen ops', () => {
    const queue = http.get(`${API}/kitchen/orders`, { headers: headers(t) });
    check(queue, { 'kitchen queue 200': (r) => r.status === 200 });
    const orders = json(queue) || [];
    const actionable = orders.filter((o) =>
      ['PENDING', 'PREPARING', 'READY'].includes(o.status),
    );
    const order = pick(actionable);
    if (!order) return;
    const next =
      order.status === 'PENDING' ? 'PREPARING' : order.status === 'PREPARING' ? 'READY' : 'SERVED';
    const res = classify(
      http.put(
        `${API}/orders/${order.orderId}/status`,
        JSON.stringify({ status: next }),
        { headers: headers(t) },
      ),
      Date.now(),
    );
    check(res, { 'status advance ok or raced': (r) => [200, 400, 409].includes(r.status) });
  });
}

function s5BillingPayment(t) {
  group('S5 billing payment', () => {
    // Pay a currently-active order. On a 400 "already paid" the order was
    // completed by a competing VU between our list-read and our pay — a
    // recoverable business race, not a failure. Re-select a fresh active order
    // once so a conflict is retried against new state (correct client
    // behaviour) instead of blindly re-paying the same completed order.
    const listActive = () => {
      const orders = http.get(`${API}/orders`, { headers: headers(t) });
      check(orders, { 'orders list 200': (r) => r.status === 200 });
      return (json(orders) || []).filter((o) => !['COMPLETED', 'CANCELLED'].includes(o.status));
    };

    const active = listActive();
    const order = pick(active);
    if (!order) return;

    const bill = http.get(`${API}/orders/${order.orderId}/bill`, { headers: headers(t) });
    check(bill, { 'bill 200': (r) => r.status === 200 });

    const start = Date.now();
    const res = classify(
      http.post(
        `${API}/orders/${order.orderId}/pay`,
        JSON.stringify({ method: 'CASH' }),
        { headers: headers(t) },
      ),
      start,
      paymentLatency,
    );
    let paid = check(res, { 'payment ok or already paid': (r) => [200, 400].includes(r.status) });

    // 400 here == order already completed by another VU. Retry once against a
    // freshly-read active order so the conflict is not a hard failure.
    if (!paid && res.status === 400) {
      const retryOrders = listActive();
      const retryOrder = pick(retryOrders);
      if (retryOrder && retryOrder.orderId !== order.orderId) {
        const retry = classify(
          http.post(
            `${API}/orders/${retryOrder.orderId}/pay`,
            JSON.stringify({ method: 'CASH' }),
            { headers: headers(t) },
          ),
          start,
          paymentLatency,
        );
        paid = check(retry, { 'payment ok or already paid on retry': (r) => [200, 400].includes(r.status) });
      }
    }
  });
}

function s6Reports() {
  group('S6 reports', () => {
    const a = admin(); // lazy: only report iterations need the admin session
    if (!a) return;
    const start = Date.now();
    const res = classify(
      http.get(`${API}/reports/sales`, { headers: headers(a) }),
      start,
      dashboardLatency,
    );
    check(res, { 'sales report 200': (r) => r.status === 200 });
  });
}

function s7Notifications(t) {
  group('S7 notifications', () => {
    const res = http.get(`${API}/notifications?page=1&limit=20`, { headers: headers(t) });
    check(res, { 'notifications 200': (r) => r.status === 200 });
    if (Math.random() < 0.2) {
      const mark = http.post(`${API}/notifications/read-all`, null, { headers: headers(t) });
      check(mark, { 'read-all ok': (r) => r.status === 200 || r.status === 204 });
    }
  });
}

// --- weighted dispatch (plan weights) ---------------------------------------
export default function () {
  const t = staff();
  if (!t) return;

  const r = Math.random();
  if (r < 0.15) s1Dashboard(t);
  else if (r < 0.35) s2MenuBrowse();
  else if (r < 0.6) s3OrderCreation(t);
  else if (r < 0.75) s4KitchenOps(t);
  else if (r < 0.9) s5BillingPayment(t);
  else if (r < 0.95) s6Reports();
  else s7Notifications(t);

  sleep(Math.random() * 3 + 2); // plan think time 2-5s
}

export function setup() {
  const health = http.get(`${API.replace(/\/api\/v1$/, '')}/api/v1/health`);
  if (health.status !== 200) {
    throw new Error(`target unhealthy: ${health.status}`);
  }
  return { startedAt: new Date().toISOString(), api: API };
}

export function teardown(data) {
  console.log(`load test finished; started at ${data.startedAt}, api ${data.api}`);
}