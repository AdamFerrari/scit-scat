import { type FormEvent, useState } from 'react';
import { MAX_CHAT_LENGTH } from '@scit-scat/protocol';
import { useConnection, useSnapshot } from '../store/context.tsx';

/** Say something to everyone at the table. Messages appear in the activity box below. */
export function ChatBox() {
  const connection = useConnection();
  const { status } = useSnapshot();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const canSend = status === 'connected' && text.trim() !== '';

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    // Empty the box straight away, so the next message can be typed while this one is sent.
    setText('');
    setError(null);
    const problem = await connection.sendChat(text);
    if (problem) {
      setError(problem);
      setText((typedSince) => typedSince || text);
    }
  }

  return (
    <form className="chat" onSubmit={send}>
      <div className="chat__row">
        <input
          className="field__input chat__input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_CHAT_LENGTH}
          aria-label="Chat message"
          placeholder="Message the table"
          autoComplete="off"
          enterKeyHint="send"
        />
        <button className="button button--secondary chat__send" disabled={!canSend}>
          Send
        </button>
      </div>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
