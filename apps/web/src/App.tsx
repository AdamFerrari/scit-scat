import { useEffect, useState } from 'react';
import { HealthResponse } from '@scit-scat/protocol';

type Status =
  { kind: 'loading' } | { kind: 'ok'; health: HealthResponse } | { kind: 'error'; message: string };

export function App() {
  const [status, setStatus] = useState<Status>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetch('/healthz', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setStatus({ kind: 'ok', health: HealthResponse.parse(await res.json()) });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setStatus({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, []);

  return (
    <main className="shell">
      <h1>
        Scit Scat <span aria-hidden="true">♠♥♦♣</span>
      </h1>
      <p className="tagline">Get to 31. Don't be lowest.</p>
      <section className="card" aria-live="polite">
        <h2>Server status</h2>
        {status.kind === 'loading' && <p>Checking…</p>}
        {status.kind === 'ok' && (
          <p className="ok">Connected · up {Math.round(status.health.uptimeSeconds)}s</p>
        )}
        {status.kind === 'error' && <p className="error">Can't reach server: {status.message}</p>}
      </section>
    </main>
  );
}
