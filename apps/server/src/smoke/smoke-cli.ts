// Smoke check a running server from the outside: health, readiness, the web app and its security
// headers, the API, and the Socket.IO endpoint.
//
//   node apps/server/src/smoke/smoke-cli.ts https://scit-scat.com
//
// For a server reached by IP (CI's container check), --host sets the Host header the public
// address would send, and --proto marks the request as https as the proxy would:
//
//   node apps/server/src/smoke/smoke-cli.ts http://127.0.0.1:8080 --host scit-scat.com --proto https
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    host: { type: 'string' },
    proto: { type: 'string' },
    /** Keep retrying for this many seconds while the server comes up. */
    wait: { type: 'string', default: '60' },
  },
});
const base = new URL(positionals[0] ?? 'http://127.0.0.1:8080');
const publicOrigin = values.host ? `${values.proto ?? 'https'}://${values.host}` : base.origin;

interface Response {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** A GET with full control of the headers (fetch won't let us set Host). */
function get(path: string, headers: Record<string, string> = {}): Promise<Response> {
  const request = base.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(
      new URL(path, base),
      {
        method: 'GET',
        timeout: 10_000,
        headers: {
          ...(values.host ? { host: values.host } : {}),
          ...(values.proto ? { 'x-forwarded-proto': values.proto } : {}),
          ...headers,
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('timeout', () => req.destroy(new Error(`timed out: GET ${path}`)));
    req.on('error', reject);
    req.end();
  });
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || !detail ? '' : ` (${detail})`}`);
  if (!ok) failures.push(name);
}

// Wait for the server to answer at all.
const deadline = Date.now() + Number(values.wait) * 1000;
for (;;) {
  try {
    if ((await get('/healthz')).status === 200) break;
  } catch {
    // not up yet
  }
  if (Date.now() > deadline) {
    console.error(`✗ ${base.origin} did not come up within ${values.wait}s`);
    process.exit(1);
  }
  await new Promise((resolve) => setTimeout(resolve, 2000));
}

console.log(`Smoke checking ${base.origin} as ${publicOrigin}`);

const health = await get('/healthz');
check('/healthz is ok', health.status === 200 && health.body.includes('"ok"'), `${health.status}`);

const ready = await get('/readyz');
check(
  '/readyz is ready (database reachable)',
  ready.status === 200,
  `${ready.status} ${ready.body}`,
);

const page = await get('/', { accept: 'text/html' });
const csp = String(page.headers['content-security-policy'] ?? '');
check(
  'the web app loads',
  page.status === 200 && page.body.includes('<div id="root">'),
  `${page.status}`,
);
check('it has a strict CSP', csp.includes("default-src 'self'") && !csp.includes('unsafe-inline'));
if (publicOrigin.startsWith('https://')) {
  check(
    'it has HSTS',
    String(page.headers['strict-transport-security'] ?? '').includes('max-age='),
  );
}

const script = /src="(\/assets\/[^"]+\.js)"/.exec(page.body)?.[1];
const asset = script ? await get(script) : null;
check(
  'its script is served and cached for good',
  asset?.status === 200 && String(asset.headers['cache-control']).includes('immutable'),
  script ?? 'no script tag found',
);

const me = await get('/api/me');
check('the API answers (401 when signed out)', me.status === 401, `${me.status}`);

// Engine.IO's first polling request answers with an "open" packet ("0{...}") when the socket
// endpoint is reachable and accepts our origin.
const socket = await get('/socket.io/?EIO=4&transport=polling', { origin: publicOrigin });
check(
  'the socket endpoint accepts our origin',
  socket.status === 200 && socket.body.startsWith('0{'),
  `${socket.status} ${socket.body.slice(0, 80)}`,
);
const foreign = await get('/socket.io/?EIO=4&transport=polling', {
  origin: 'https://evil.example',
});
check('and refuses another site', foreign.status !== 200, `${foreign.status}`);

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll smoke checks passed.');
