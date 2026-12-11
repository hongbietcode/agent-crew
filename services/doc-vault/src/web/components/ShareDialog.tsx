import { useId, useState } from "react";
import { type Artifact, api } from "../api";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { ErrorNote } from "./Layout";

export function ShareDialog({ artifact, shares, onChange, onClose }: {
  artifact: Artifact;
  shares: string[];
  onChange: () => void;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const emailId = useId();

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try { await action(); onChange(); }
    catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  return (
    <Dialog title={`Share “${artifact.title}”`} onClose={onClose} busy={busy}>
      <div className="sharing-summary"><Icon name={artifact.publicUrl ? "globe" : "lock"} /><div><strong>{artifact.publicUrl ? "Available with a link" : shares.length ? "Shared with invited people" : "Only you have access"}</strong><p>You choose who can read this file and its versions.</p></div></div>
      <section className="share-section">
        <label className="share-switch-label"><span><strong>Public link</strong><span className="field-help">Anyone with the link can view every version, without signing in.</span></span><span className="switch"><input type="checkbox" role="switch" aria-label="Enable public link" checked={Boolean(artifact.publicUrl)} disabled={busy} onChange={(event) => {
          const enabled = event.target.checked;
          setCopied(false);
          void run(() => api.setPublic(artifact.id, enabled));
        }} /><span className="switch-track" /></span></label>
        {artifact.publicUrl && <div className="copy-field"><input className="input" readOnly value={artifact.publicUrl} aria-label="Public link" onFocus={(event) => event.target.select()} /><button type="button" className="btn-secondary" onClick={async () => {
          try { await navigator.clipboard.writeText(artifact.publicUrl!); setCopied(true); setError(null); }
          catch { setError(new Error("Couldn’t copy the link. Select it above and copy it manually.")); }
        }}><Icon name={copied ? "check" : "copy"} /><span role="status">{copied ? "Copied" : "Copy"}</span></button></div>}
      </section>
      <section className="share-section">
        <h3>People with access</h3><p className="field-help">Invited people sign in with Google. They can read and download every version.</p>
        <form className="share-form inline-form" onSubmit={(event) => { event.preventDefault(); if (!busy) void run(async () => { await api.addShare(artifact.id, email.trim()); setEmail(""); }); }}>
          <div className="field"><label htmlFor={emailId} className="field-label">Invite by email</label><input id={emailId} className="input" type="email" required placeholder="name@example.com" aria-label="Email to share with" value={email} onChange={(event) => setEmail(event.target.value)} /></div><button type="submit" className="btn-primary" disabled={busy}>Add</button>
        </form>
        <div className="access-row"><span className="access-person"><span className="avatar" aria-hidden="true">{artifact.ownerEmail.slice(0, 1).toUpperCase()}</span><span>{artifact.ownerEmail}</span></span><span className="access-role">Owner</span></div>
        <ul className="access-list">{shares.map((address) => <li key={address} className="access-row"><span className="access-person"><span className="avatar" aria-hidden="true">{address.slice(0, 1).toUpperCase()}</span><span>{address}</span></span><button type="button" className="btn-link text-danger" aria-label={`Remove ${address}`} disabled={busy} onClick={() => void run(() => api.removeShare(artifact.id, address))}>Remove</button></li>)}</ul>
        {shares.length === 0 && <p className="access-empty">Not shared with anyone.</p>}
      </section>
      <ErrorNote error={error} />
      <div className="dialog-actions"><button className="btn-secondary" type="button" disabled={busy} onClick={onClose}>Done</button></div>
    </Dialog>
  );
}
