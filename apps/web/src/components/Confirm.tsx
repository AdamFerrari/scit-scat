import { useRef, type ReactNode } from 'react';

interface ConfirmButtonProps {
  /** What the button says. */
  children: ReactNode;
  /** The question asked before doing it. */
  question: string;
  confirmLabel: string;
  onConfirm: () => void;
  className?: string;
  disabled?: boolean;
}

/** A button that asks "are you sure?" in a modal dialog before acting. */
export function ConfirmButton({
  children,
  question,
  confirmLabel,
  onConfirm,
  className = 'button button--secondary',
  disabled,
}: ConfirmButtonProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
        onClick={() => dialog.current?.showModal()}
      >
        {children}
      </button>
      <dialog ref={dialog} className="dialog" aria-label={question}>
        <p className="dialog__question">{question}</p>
        <div className="dialog__actions">
          <button
            type="button"
            className="button button--secondary"
            onClick={() => dialog.current?.close()}
          >
            Never mind
          </button>
          <button
            type="button"
            className="button button--danger"
            onClick={() => {
              dialog.current?.close();
              onConfirm();
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </dialog>
    </>
  );
}
