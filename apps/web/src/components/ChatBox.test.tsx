// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../api.ts';
import type { ConnectionStatus, GameConnection, Snapshot } from '../store/connection.ts';
import { ConnectionContext, MeContext } from '../store/context.tsx';
import { chatEntries } from '../store/feed.ts';
import { ActionFeed } from './ActionFeed.tsx';
import { ChatBox } from './ChatBox.tsx';

afterEach(cleanup);

function setup(answer: string | null = null, status: ConnectionStatus = 'connected') {
  const snapshot = { status } as Snapshot;
  const sendChat = vi.fn().mockResolvedValue(answer);
  const connection = { subscribe: () => () => {}, getSnapshot: () => snapshot, sendChat };
  render(
    <ConnectionContext.Provider value={connection as unknown as GameConnection}>
      <ChatBox />
    </ConnectionContext.Provider>,
  );
  return {
    sendChat,
    input: screen.getByLabelText('Chat message') as HTMLInputElement,
    button: screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement,
  };
}

describe('ChatBox', () => {
  it('sends with the button or Enter, and empties itself', async () => {
    const { sendChat, input, button } = setup();
    await userEvent.type(input, 'nice knock');
    await userEvent.click(button);
    expect(sendChat).toHaveBeenLastCalledWith('nice knock');
    expect(input.value).toBe('');
    await userEvent.type(input, 'again?{Enter}');
    expect(sendChat).toHaveBeenLastCalledWith('again?');
  });

  it('does nothing with a blank message', async () => {
    const { sendChat, input, button } = setup();
    expect(button.disabled).toBe(true);
    await userEvent.type(input, '   {Enter}');
    expect(sendChat).not.toHaveBeenCalled();
  });

  it('gives the message back, with the reason, if it could not be sent', async () => {
    const { input } = setup('Too many requests.');
    await userEvent.type(input, 'hello{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Too many requests.');
    expect(input.value).toBe('hello');
  });

  it("can't send while offline, but keeps what you've typed", async () => {
    const { sendChat, input, button } = setup(null, 'reconnecting');
    await userEvent.type(input, 'hello{Enter}');
    expect(button.disabled).toBe(true);
    expect(sendChat).not.toHaveBeenCalled();
    expect(input.value).toBe('hello');
  });

  it('stops at 200 characters', async () => {
    const { input } = setup();
    await userEvent.click(input);
    await userEvent.paste('x'.repeat(250));
    expect(input.value).toHaveLength(200);
  });
});

describe('chat in the activity box', () => {
  it('shows who said what, newest first, as plain text', () => {
    const message = (id: number, fromId: string, name: string, text: string) => ({
      id,
      fromId,
      name,
      text,
      at: 0,
    });
    const feed = chatEntries(
      [message(1, 'bob', 'Bob', '<b>nice</b>'), message(2, 'me', 'Ann', 'thanks')],
      1,
    );
    render(
      <MeContext.Provider value={{ id: 'me' } as Me}>
        <ActionFeed feed={feed} />
      </MeContext.Provider>,
    );
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'You: thanks',
      'Bob: <b>nice</b>',
    ]);
  });
});
