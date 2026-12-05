import { type FormEvent, useState } from 'react';
import { devLogin, type Me } from '../api.ts';

/** Temporary development login: just pick a name. Replaced by Google sign-in in Phase 4. */
export function Login({ onLoggedIn }: { onLoggedIn: (me: Me) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onLoggedIn(await devLogin(name));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <main className="screen screen--centered">
      <Title />
      <form className="panel form" onSubmit={submit}>
        <label className="field">
          <span className="field__label">Your name</span>
          <input
            className="field__input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={24}
            autoComplete="nickname"
            autoFocus
            required
          />
        </label>
        {error && (
          <p className="form__error" role="alert">
            {error}
          </p>
        )}
        <button className="button button--primary" disabled={busy || !name.trim()}>
          Play
        </button>
        <p className="form__note">Development login: no password needed.</p>
      </form>
    </main>
  );
}

export function Title() {
  return (
    <header className="title">
      <h1>
        Scit Scat <span aria-hidden="true">♠♥♦♣</span>
      </h1>
      <p className="title__tagline">Get to 31. Don't be lowest.</p>
    </header>
  );
}
