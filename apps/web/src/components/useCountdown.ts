import { useEffect, useState } from 'react';

/** Whole seconds left until `deadline` (server epoch ms), corrected by the server clock offset. */
export function secondsLeft(deadline: number, clockOffset: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - (now + clockOffset)) / 1000));
}

export function useCountdown(deadline: number | null, clockOffset: number): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [deadline]);
  return deadline === null ? null : secondsLeft(deadline, clockOffset, now);
}
