/** Errors on a player's phone are invisible to us unless the page reports them. */

const MAX_REPORTS = 5;
let sent = 0;
const seen = new Set<string>();

/** Send an error to the server's log (at most a few per page load, no repeats). */
export function reportError(error: unknown): void {
  const err = error instanceof Error ? error : new Error(String(error));
  const message = `${err.name}: ${err.message}`.slice(0, 500);
  if (sent >= MAX_REPORTS || seen.has(message)) return;
  seen.add(message);
  sent += 1;
  void fetch('/api/client-errors', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message,
      ...(err.stack ? { stack: err.stack.slice(0, 4000) } : {}),
      url: location.pathname.slice(0, 300),
    }),
    keepalive: true,
  }).catch(() => undefined);
}

/** Report uncaught errors and unhandled promise rejections. */
export function installErrorReporting(): void {
  window.addEventListener('error', (event) => reportError(event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) => reportError(event.reason));
}
