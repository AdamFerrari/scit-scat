// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Users } from './Users.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const listing = (id: string, name: string, role: 'player' | 'admin', isOwner = false) => ({
  id,
  name,
  email: `${name.toLowerCase()}@example.com`,
  role,
  isOwner,
  isAdmin: isOwner || role === 'admin',
  createdAt: '2026-12-01T00:00:00Z',
  lastLoginAt: '2026-12-05T00:00:00Z',
});

describe('Users (owner page)', () => {
  it('lists users and promotes a player to admin', async () => {
    let users = [listing('o', 'Olive', 'admin', true), listing('p', 'Pat', 'player')];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        expect(url).toBe('/api/admin/users/p/role');
        expect(JSON.parse(String(init.body))).toEqual({ role: 'admin' });
        users = [users[0]!, listing('p', 'Pat', 'admin')];
        return new Response(JSON.stringify(users[1]), { status: 200 });
      }
      return new Response(JSON.stringify(users), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<Users onBack={() => {}} />);
    const list = await screen.findByRole('list', { name: 'Users' });
    const [olive, pat] = within(list).getAllByRole('listitem');
    expect(olive?.textContent).toContain('owner');
    expect(within(olive!).queryByRole('button')).toBeNull(); // the owner can't be demoted

    await userEvent.click(within(pat!).getByRole('button', { name: 'Make admin' }));
    expect(await within(pat!).findByRole('button', { name: 'Remove admin' })).toBeTruthy();
  });

  it('shows an error if the server refuses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { message: "You can't do that" } }), {
            status: 403,
          }),
      ),
    );
    render(<Users onBack={() => {}} />);
    expect((await screen.findByRole('alert')).textContent).toBe("You can't do that");
  });
});
