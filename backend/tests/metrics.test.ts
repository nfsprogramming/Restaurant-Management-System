import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { normalizeRoute } from '../src/metrics/index.js';

const app = createApp();

describe('GET /metrics', () => {
  it('returns Prometheus exposition with runtime metrics', async () => {
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).toContain('rms_build_info');
    expect(res.text).toContain('rms_db_up');
    expect(res.text).toMatch(/process_resident_memory_bytes\s+\d/);
    expect(res.text).toMatch(/nodejs_eventloop_lag_seconds|nodejs_eventloop_lag_sum/);
  });

  it('records observed requests with normalized route labels', async () => {
    await request(app).get('/health');
    const res = await request(app).get('/metrics');
    expect(res.text).toMatch(
      /rms_http_requests_total\{method="GET",route="\/health",status="200"\}\s+\d/,
    );
  });

  it('does not count its own scrapes in HTTP traffic metrics', async () => {
    await request(app).get('/metrics');
    const res = await request(app).get('/metrics');
    expect(res.text).not.toContain('route="/metrics"');
  });

  it('does not leak secrets into exposition output', async () => {
    const res = await request(app).get('/metrics');
    expect(res.text).not.toMatch(/JWT_SECRET|DATABASE_URL|password/i);
  });
});

describe('normalizeRoute (cardinality guard)', () => {
  const req = (path: string, route?: string) =>
    ({ path, baseUrl: '', ...(route ? { route: { path: route } } : {}) }) as never;

  it('prefers the Express route pattern when available', () => {
    expect(normalizeRoute(req('/api/v1/orders/42', '/:orderId'))).toBe('/:orderId');
  });

  it('collapses numeric ids', () => {
    expect(normalizeRoute(req('/api/v1/orders/42'))).toBe('/api/v1/orders/:id');
  });

  it('collapses uuids', () => {
    expect(normalizeRoute(req('/api/v1/notifications/9f1b2c3d-4e5f-6a7b-8c9d-0e1f2a3b4c5d'))).toBe(
      '/api/v1/notifications/:uuid',
    );
  });

  it('leaves stable paths untouched', () => {
    expect(normalizeRoute(req('/api/v1/menu'))).toBe('/api/v1/menu');
    expect(normalizeRoute(req('/api/v1/notifications'))).toBe('/api/v1/notifications');
  });
});
