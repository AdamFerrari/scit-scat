// HTTP calls for login. Game traffic goes over the socket (see store/connection.ts).

export interface Me {
  id: string;
  name: string;
}

export async function fetchMe(): Promise<Me | null> {
  const res = await fetch('/api/me', { credentials: 'same-origin' });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Server error (${res.status})`);
  return (await res.json()) as Me;
}

export async function devLogin(name: string): Promise<Me> {
  const res = await fetch('/api/dev/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const body = (await res.json()) as Me | { error: { message: string } };
  if (!res.ok || 'error' in body) {
    throw new Error('error' in body ? body.error.message : `Server error (${res.status})`);
  }
  return body;
}

export async function devLogout(): Promise<void> {
  await fetch('/api/dev/logout', { method: 'POST', credentials: 'same-origin' });
}
