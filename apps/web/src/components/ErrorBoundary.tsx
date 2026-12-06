import { Component, type ReactNode } from 'react';
import { reportError } from '../errors.ts';

/** If rendering fails, offer a reload instead of a blank screen, and tell the server. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    reportError(error);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="screen screen--centered">
        <p>Something went wrong.</p>
        <p className="muted">Reloading puts you back at your table.</p>
        <button type="button" className="button button--primary" onClick={() => location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}
