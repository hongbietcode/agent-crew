import { type ReactNode, useEffect, useId, useRef } from "react";
import { Icon } from "./Icon";
import { ErrorNote } from "./Layout";

/** Native modality keeps the background inert; explicit Tab wrapping keeps focus in the dialog. */
export function Dialog({ title, onClose, children, busy = false }: { title: string; onClose: () => void; children: ReactNode; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-labelledby={headingId}
      aria-busy={busy}
      className="vault-dialog"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const dialog = event.currentTarget;
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        )).filter((element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden");
        const first = controls[0];
        const last = controls.at(-1);
        if (!first) {
          event.preventDefault();
          dialog.focus();
        } else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) {
          event.preventDefault();
          first.focus();
        }
      }}
    >
      <div className="dialog-header"><h2 id={headingId}>{title}</h2><button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="icon-button"><Icon name="close" /></button></div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onClose, busy, error }: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
  error?: unknown;
}) {
  return <Dialog title={title} onClose={onClose} busy={busy}>
    <div className="dialog-description">{message}</div>
    <ErrorNote error={error} />
    <div className="dialog-actions"><button type="button" onClick={onClose} className="btn-secondary" disabled={busy} autoFocus>Cancel</button><button type="button" onClick={onConfirm} disabled={busy} className="btn-danger">{busy ? "Working…" : confirmLabel}</button></div>
  </Dialog>;
}
