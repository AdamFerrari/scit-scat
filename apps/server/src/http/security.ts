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
 * The client's IP address for a raw Node request (the socket handshake), matching how Fastify
 * works it out with `trustProxy` set to a hop count: skip back past the trusted proxies.
 */
export function clientIp(config: Config, req: IncomingMessage): string {
  const direct = req.socket.remoteAddress ?? 'unknown';
  if (config.TRUST_PROXY === 0) return direct;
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

  // Behind a TLS-terminating proxy, send anyone who arrives over plain http to https.
  if (https && config.NODE_ENV === 'production') {
    app.addHook('onRequest', async (request, reply) => {
      if (request.protocol === 'http' && !PROBE_PATHS.has(request.url)) {
        return reply.redirect(`${config.publicOrigin}${request.url}`, 301);
      }
    });
  }

  await app.register(rateLimit, {
    global: config.RATE_LIMIT_HTTP > 0,
    max: config.RATE_LIMIT_HTTP || 1,
    timeWindow: 60_000,
    allowList: (request) => PROBE_PATHS.has(request.url),
    errorResponseBuilder: (_request, context) => ({
      statusCode: context.statusCode,
      error: { code: 'RATE_LIMITED', message: 'Too many requests. Wait a moment and try again.' },
    }),
  });
}
