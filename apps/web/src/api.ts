// HTTP calls for signing in and the owner's user management. Game traffic goes over the socket
// (see store/connection.ts).

export type Role = 'player' | 'admin';

export interface Me {
  id: string;
  name: string;
  email: string;
  role: Role;
  isOwner: boolean;
  isAdmin: boolean;
}

export interface UserListing extends Me {
  createdAt: string;
  lastLoginAt: string;
  /** When the last game they played in finished, if any has. */
  lastGameAt: string | null;
  /** Their game in progress, if they're playing in one now. */
  playing: { singlePlayer: boolean; tableName: string } | null;
}

export interface AuthOptions {
  google: boolean;
  devLogin: boolean;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: init.body ? { 'content-type': 'application/json' } : undefined,
  });
  const body = (await res.json().catch(() => null)) as T | { error?: { message?: string } } | null;
  if (!res.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body ? body.error?.message : undefined;
    throw new Error(message ?? `Server error (${res.status})`);
  }
  return body as T;
}

export async function fetchMe(): Promise<Me | null> {
  const res = await fetch('/api/me', { credentials: 'same-origin' });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Server error (${res.status})`);
  return (await res.json()) as Me;
}

export const fetchAuthOptions = () => call<AuthOptions>('/api/auth/options');

export const devLogin = (name: string, admin: boolean) =>
  call<Me>('/api/dev/login', { method: 'POST', body: JSON.stringify({ name, admin }) });

export const logout = () => call<{ ok: true }>('/auth/logout', { method: 'POST' });

export const listUsers = () => call<UserListing[]>('/api/admin/users');

export const setRole = (id: string, role: Role) =>
  call<Me>(`/api/admin/users/${id}/role`, { method: 'PUT', body: JSON.stringify({ role }) });
