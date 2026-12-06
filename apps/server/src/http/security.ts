import type { IncomingMessage } from 'node:http';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.ts';

/** Paths the hosting platform polls; never redirected or rate limited. */
export const PROBE_PATHS = new Set(['/healthz', '/readyz']);

/**
 * Whether a request's Origin header is one of ours. In production only PUBLIC_URL's origin
 * counts. In development the server's own host also counts, so phones on the LAN work.
 */
export function allowedOrigin(config: Config, origin: string, host: string | undefined): boolean {
  if (origin === config.publicOrigin) return true;
  if (config.NODE_ENV === 'production') return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * The client's IP address, for rate limits and logs. Behind a proxy that names the client in a
 * header of its own (CLIENT_IP_HEADER, e.g. Fly.io's `fly-client-ip`), use that. Otherwise skip
 * back TRUST_PROXY hops through X-Forwarded-For (the same rule as Fastify's `trustProxy: n`).
 */
export function clientIp(config: Config, req: IncomingMessage): string {
  const direct = req.socket.remoteAddress ?? 'unknown';
  if (config.TRUST_PROXY === 0) return direct;
  if (config.CLIENT_IP_HEADER) {
    const value = req.headers[config.CLIENT_IP_HEADER];
    const ip = (Array.isArray(value) ? value[0] : value)?.trim();
    if (ip) return ip;
  }
  const header = req.headers['x-forwarded-for'];
  const forwarded = (Array.isArray(header) ? header.join(',') : (header ?? ''))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const chain = [...forwarded, direct];
  return chain[Math.max(0, chain.length - 1 - config.TRUST_PROXY)] ?? direct;
}

/** Route options that give sign-in endpoints their own, tighter, per-IP limit. */
export function loginRateLimit(config: Config): {
  rateLimit: { max: number; timeWindow: number } | false;
} {
  return {
    rateLimit:
      config.RATE_LIMIT_LOGIN > 0 ? { max: config.RATE_LIMIT_LOGIN, timeWindow: 60_000 } : false,
  };
}

/** Security headers, a strict CSP, https only (in production), and per-IP rate limits. */
export async function registerSecurity(app: FastifyInstance, config: Config): Promise<void> {
  const https = config.publicOrigin.startsWith('https://');
  const socketOrigin = config.publicOrigin.replace(/^http/, 'ws');

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        // Spelled out for the socket: some browsers don't count ws(s): as 'self'.
        connectSrc: ["'self'", socketOrigin],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        ...(https ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: https
      ? { maxAge: 365 * 24 * 60 * 60, includeSubDomains: true }
      : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });

  // In production there's one address: https on PUBLIC_URL's host. Send page loads that arrive
  // over plain http (behind a TLS-terminating proxy), or at another name for the app (www, the
  // host's own app domain), there instead. Health probes are left alone.
  if (config.NODE_ENV === 'production') {
    const publicHost = new URL(config.publicOrigin).host;
    app.addHook('onRequest', async (request, reply) => {
      if (PROBE_PATHS.has(request.url.split('?')[0] ?? '')) return;
      const wrongProtocol = https && request.protocol === 'http';
      const navigation = request.method === 'GET' || request.method === 'HEAD';
      const wrongHost = navigation && request.headers.host !== publicHost;
      if (wrongProtocol || wrongHost) {
        return reply.redirect(`${config.publicOrigin}${request.url}`, 301);
      }
    });
  }

  await app.register(rateLimit, {
    global: config.RATE_LIMIT_HTTP > 0,
    max: config.RATE_LIMIT_HTTP || 1,
    timeWindow: 60_000,
    allowList: (request) => PROBE_PATHS.has(request.url),
    keyGenerator: (request) => clientIp(config, request.raw),
    errorResponseBuilder: (_request, context) => ({
      statusCode: context.statusCode,
      error: { code: 'RATE_LIMITED', message: 'Too many requests. Wait a moment and try again.' },
    }),
  });
}
