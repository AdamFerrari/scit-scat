import { type FormEvent, useState } from 'react';
import { MAX_OPPONENTS } from '@scit-scat/protocol';
import { useConnection, useSnapshot } from '../store/context.tsx';

const CHOICES = Array.from({ length: MAX_OPPONENTS }, (_, i) => i + 1);

/** Start a game against bots. Anyone can, and there's no table to name or wait at. */
export function SoloPanel() {
  const connection = useConnection();
  const { busy } = useSnapshot();
  const [opponents, setOpponents] = useState(3);
  const [error, setError] = useState<string | null>(null);

  async function start(event: FormEvent) {
    event.preventDefault();
    connection.clearDeparture();
    setError(await connection.startSolo(opponents));
  }

  return (
    <form className="panel form" onSubmit={start}>
      <h2>Play on your own</h2>
      <label className="field">
        <span className="field__label">Opponents (bots)</span>
        <select
          className="field__input"
          value={opponents}
          onChange={(e) => setOpponents(Number(e.target.value))}
        >
          {CHOICES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <button className="button button--primary" disabled={busy}>
        Start
      </button>
    </form>
  );
}
