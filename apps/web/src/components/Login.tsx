import { type FormEvent, useEffect, useState } from 'react';
import { type AuthOptions, devLogin, fetchAuthOptions, type Me } from '../api.ts';
import { HelpLink, Logo } from './TopBar.tsx';

/** Sign in with Google, or (in development) just pick a name. */
export function Login({ onLoggedIn }: { onLoggedIn: (me: Me) => void }) {
  const [options, setOptions] = useState<AuthOptions | null>(null);
  const [error, setError] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).has('login_error')
      ? "Google sign-in didn't work. Please try again."
      : null,
  );

  useEffect(() => {
    fetchAuthOptions()
      .then(setOptions)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
    // Tidy the address bar after a failed Google sign-in.
    if (window.location.search) window.history.replaceState(null, '', '/');
  }, []);

  return (
    <main className="screen screen--centered">
      <Title />
      <div className="panel form">
        {error && (
          <p className="form__error" role="alert">
            {error}
          </p>
        )}
        {options?.google && (
          <a className="button button--primary button--google" href="/auth/google">
            Sign in with Google
          </a>
        )}
        {options && !options.google && !options.devLogin && (
          <p>Sign-in isn't set up on this server yet.</p>
        )}
        {options?.devLogin && <DevLogin onLoggedIn={onLoggedIn} onError={setError} />}
      </div>
      <p className="muted center">
        Play the classic card game with friends, on your phone or computer. <HelpLink /> ·{' '}
        <a href="/privacy.html">Privacy</a> · <a href="/terms.html">Terms</a>
      </p>
    </main>
  );
}

/** Development-only: pick a name (and whether you're an admin). */
function DevLogin({
  onLoggedIn,
  onError,
}: {
  onLoggedIn: (me: Me) => void;
  onError: (message: string | null) => void;
}) {
  const [name, setName] = useState('');
  const [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    onError(null);
    try {
      onLoggedIn(await devLogin(name, admin));
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <form className="form dev-login" onSubmit={submit}>
      <p className="form__note">Development login: no password needed.</p>
      <label className="field">
        <span className="field__label">Your name</span>
        <input
          className="field__input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={24}
          autoComplete="nickname"
          required
        />
      </label>
      <label className="checkbox">
        <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />
        Admin (can host tables)
      </label>
      <button className="button button--secondary" disabled={busy || !name.trim()}>
        Play
      </button>
    </form>
  );
}

export function Title() {
  return (
    <header className="title">
      <h1>
        <Logo />
      </h1>
      <p className="title__tagline">Get to 31. Don't be lowest.</p>
    </header>
  );
}
