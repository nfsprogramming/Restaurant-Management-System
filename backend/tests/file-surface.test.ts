import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — authed file-surface checks SKIPPED');
}

const app = createApp();
const root = process.cwd();
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

/**
 * Phase 12 — file/storage surface audit.
 *
 * Java has exactly two file operations (`new FileWriter` in generateBill and
 * generateReport, both console-local, write-once, never served) and zero
 * upload/media/document code. Nothing exists to migrate, so this suite
 * enforces the ABSENCE of any HTTP file surface: no upload/download/media
 * routes, no static serving, no filesystem usage in src/, no multipart
 * parsing, traversal-shaped input rejected before any I/O, body size capped,
 * no storage configuration, and the Java audit evidence left intact.
 * Sanctioned alternatives: client-side CSV (doc 19) and browser print-to-PDF
 * (doc 14) — server-side exports are ruled out by doc 06:67.
 */

/** GET paths that must not exist (file/media/document/static probes). */
const GET_PROBES = [
  // API-shaped file routes
  '/api/v1/files',
  '/api/v1/files/report.txt',
  '/api/v1/upload',
  '/api/v1/uploads',
  '/api/v1/uploads/1',
  '/api/v1/media',
  '/api/v1/media/logo.png',
  '/api/v1/attachments',
  '/api/v1/documents',
  '/api/v1/invoices/1',
  '/api/v1/reports/export',
  '/api/v1/reports/export.csv',
  // entity-embedded media fields (entities have no such columns)
  '/api/v1/menu/1/image',
  '/api/v1/menu/1/photo',
  '/api/v1/users/1/avatar',
  '/api/v1/orders/1/attachment',
  '/api/v1/orders/1/bill.txt',
  // static-serving probes (no express.static exists)
  '/files/report.txt',
  '/static/logo.png',
  '/uploads/avatar.png',
  '/public/logo.png',
  '/README.md',
  '/package.json',
  '/index.html',
];

describe('Phase 12 — file surface absence', () => {
  it('probe GET paths all return 404 (no file/upload/media/static routes)', async () => {
    for (const p of GET_PROBES) {
      const res = await request(app).get(p);
      expect(res.status, `GET ${p}`).toBe(404);
      expect(res.body?.success, `GET ${p}`).toBe(false);
      expect(res.body?.error?.code, `GET ${p}`).toBe('NOT_FOUND');
    }
  });

  it('probe POST paths all return 404 (no upload endpoints)', async () => {
    const POST_PROBES = ['/api/v1/files', '/api/v1/upload', '/api/v1/media', '/api/v1/menu/1/image'];
    for (const p of POST_PROBES) {
      const res = await request(app).post(p).send({});
      expect(res.status, `POST ${p}`).toBe(404);
      expect(res.body?.error?.code, `POST ${p}`).toBe('NOT_FOUND');
    }
  });

  it('encoded traversal in API path params → rejected: 401 unauth (auth wall before params validation)', async () => {
    const payloads = [
      '/api/v1/orders/..%2F..%2Fetc%2Fpasswd',
      '/api/v1/orders/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
      '/api/v1/orders/..%5C..%5Cwindows%5Cwin.ini',
      '/api/v1/menu/..%2F..%2Fetc%2Fpasswd',
      '/api/v1/notifications/..%2F..%2Fetc%2Fpasswd',
    ];
    // auth wall runs before params validation
    const unauth = await request(app).get(payloads[0]!);
    expect(unauth.status).toBe(401);
    expect(unauth.body?.error?.code).toBe('UNAUTHORIZED');
  });

  it('traversal outside the API → 404 (never reaches a filesystem)', async () => {
    const payloads = [
      '/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
      '/..%2f..%2fpackage.json',
      '/api/v1/..%2f..%2fetc%2fpasswd',
      '/health/..%2f..%2fetc%2fpasswd',
    ];
    for (const p of payloads) {
      const res = await request(app).get(p);
      expect(res.status, `GET ${p}`).toBe(404);
    }
  });

  it('traversal against the Swagger docs mount serves docs HTML only (no file content)', async () => {
    const res = await request(app).get('/api-docs/%2e%2e%2f%2e%2e%2fpackage.json');
    // swagger-ui SPA fallback returns its index for unknown sub-paths
    expect([200, 404]).toContain(res.status);
    if (res.status === 200) {
      expect(res.headers['content-type']).toContain('text/html');
      expect(String(res.text ?? '')).toMatch(/swagger/i);
      // never the requested file
      expect(String(res.text ?? '')).not.toContain('"scripts"');
      expect(String(res.text ?? '')).not.toContain('node_modules');
    }
  });

  it('oversized JSON body → 413 PAYLOAD_TOO_LARGE (1 MB cap)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: 'x'.repeat(1_300_000) });
    expect(res.status).toBe(413);
    expect(res.body?.error?.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('multipart/form-data POST is not parsed as a file upload (auth wall first → 401)', async () => {
    const boundary = '----rmsphase12boundary';
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="../../etc/passwd"',
      'Content-Type: text/plain',
      '',
      'not-a-real-file',
      `--${boundary}--`,
      '',
    ].join('\r\n');
    const res = await request(app)
      .post('/api/v1/orders')
      .set('Content-Type', `multipart/form-data; boundary=${boundary}`)
      .send(body);
    expect(res.status).toBe(401);
    expect(res.body?.error?.code).toBe('UNAUTHORIZED');
  });

  it('OpenAPI declares zero file/upload/download/media paths and version 0.13.0', async () => {
    const res = await request(app).get('/openapi.json');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(res.body.info.version).toBe('0.13.0');
    const paths = Object.keys(res.body.paths ?? {});
    expect(paths.length).toBeGreaterThan(0);
    const fileish = paths.filter((p) => /file|upload|download|media|image|avatar|attachment|document|export/i.test(p));
    expect(fileish).toEqual([]);
  });

  it('.env.example declares no storage/provider keys (active config lines only)', () => {
    const active = read('.env.example')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'));
    const offenders = active.filter((l) =>
      /^(STORAGE|S3|AWS|BUCKET|UPLOAD|MIME|CDN|MEDIA|AZURE|GCS|MINIO|DO_SPACES)[A-Z0-9_]*\s*=/i.test(l),
    );
    expect(offenders).toEqual([]);
  });

  it('Java audit evidence intact: exactly 2 FileWriter sites, no upload/media I/O, sample export exists', () => {
    // Legacy Java evidence lives in backend-legacy-java-evidence/ since the
    // backend-node -> backend rename; the audit assertions are unchanged.
    const java = read('../backend-legacy-java-evidence/Main.java');
    expect((java.match(/new FileWriter/g) ?? []).length).toBe(2);
    expect(java).not.toMatch(/MultipartFile|ImageIO|FileInputStream|FileOutputStream|PrintWriter|createTempFile|Files\./);
    expect(java).not.toMatch(/image|photo|avatar|attachment|base64/i);
    expect(existsSync(path.join(root, '../backend-legacy-java-evidence/bill_ORD1001.txt'))).toBe(true);
  });

  it('src/ contains zero filesystem usage or static serving (excludes generated Prisma client)', () => {
    const files = readdirSync(path.join(root, 'src'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.startsWith(`generated${path.sep}`) && !f.startsWith('generated/'));
    expect(files.length).toBeGreaterThan(10);
    const pattern =
      /from\s+['"]node:fs['"]|from\s+['"]fs['"]|require\(\s*['"]fs['"]|writeFile|readFile|createReadStream|createWriteStream|readdir|express\.static|sendFile|res\.download\(/;
    const offenders = files.filter((f) => pattern.test(readFileSync(path.join(root, 'src', f), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('regression: /health still answers with request id', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('regression: Swagger UI still serves its own docs assets at /api-docs/', async () => {
    const res = await request(app).get('/api-docs/');
    expect(res.status).toBe(200);
  });
});

describeDb('Phase 12 — file surface (authed, DB-backed)', () => {
  it('encoded traversal in API path params → 400 VALIDATION_ERROR when authenticated', async () => {
    const payloads = [
      '/api/v1/orders/..%2F..%2Fetc%2Fpasswd',
      '/api/v1/orders/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
      '/api/v1/orders/..%5C..%5Cwindows%5Cwin.ini',
      '/api/v1/menu/..%2F..%2Fetc%2Fpasswd',
      '/api/v1/notifications/..%2F..%2Fetc%2Fpasswd',
    ];
    // authenticated: strict numeric/id coercion rejects the payload before any I/O
    const token = await tokenFor('admin', 'admin123');
    for (const p of payloads) {
      const res = await request(app).get(p).set(auth(token));
      expect(res.status, `GET ${p}`).toBe(400);
      expect(res.body?.error?.code, `GET ${p}`).toBe('VALIDATION_ERROR');
    }
  });

  it('multipart POST with a valid STAFF token → 400 VALIDATION_ERROR (body never parsed as a file)', async () => {
    const token = await tokenFor('staff', 'staff123');
    const boundary = '----rmsphase12boundary';
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="evil.exe"',
      'Content-Type: application/octet-stream',
      '',
      'MZ-fake-binary',
      `--${boundary}--`,
      '',
    ].join('\r\n');
    const res = await request(app)
      .post('/api/v1/orders')
      .set(auth(token))
      .set('Content-Type', `multipart/form-data; boundary=${boundary}`)
      .send(body);
    expect(res.status).toBe(400);
    expect(res.body?.error?.code).toBe('VALIDATION_ERROR');
  });

  it('traversal-shaped query params on a JSON endpoint are ignored (200, normal data)', async () => {
    const token = await tokenFor('admin', 'admin123');
    const res = await request(app)
      .get('/api/v1/menu?file=..%2F..%2Fetc%2Fpasswd&path=C:%5C%5C..%5Cwindows&sort=name')
      .set(auth(token));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('regression: login still works (auth unaffected by this phase)', async () => {
    const token = await tokenFor('admin', 'admin123');
    expect(token.length).toBeGreaterThan(20);
  });
});
