import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { api, type ApiToken } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { ErrorNote } from "../components/Layout";
import { formatDate } from "../format";

export function TokensPage() {
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: api.tokens });
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState<ApiToken | null>(null);
  const nameId = useId();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["tokens"] });
  useEffect(() => { document.title = "API tokens · doc-vault"; }, []);

  return (
    <div className="settings-page">
      <header className="page-header"><div><p className="eyebrow">Connect your tools</p><h1>API tokens.</h1><p className="page-description">Connect Claude Code or Codex through MCP, or create a token for direct API access.</p></div></header>
      <section className="settings-panel settings-section" aria-labelledby="create-token-title"><div><h2 id="create-token-title">Create a token</h2><p>Give each device or workflow its own token, so you can revoke access independently.</p></div><div>
        <form className="inline-form" onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          setBusy(true); setError(null);
          try { const { token } = await api.createToken(name.trim() || "API token"); setCreated(token); setCopied(false); setName(""); void refresh(); }
          catch (cause) { setError(cause); }
          finally { setBusy(false); }
        }}><div className="field"><label className="field-label" htmlFor={nameId}>Token name <span>(optional)</span></label><input id={nameId} className="input" placeholder="e.g. My laptop" aria-label="Token name" value={name} disabled={busy} onChange={(event) => setName(event.target.value)} /></div><button className="btn-primary" type="submit" disabled={busy}><Icon name="plus" />{busy && !pending ? "Creating…" : "Create token"}</button></form>
        <div className="cli-instruction"><span className="eyebrow">Connect an AI agent (MCP)</span><code>claude mcp add --transport http doc-vault {location.origin}/mcp</code><code>codex mcp add doc-vault --url {location.origin}/mcp</code><p>Sign in with Google when the agent opens your browser. MCP does not need a token.</p></div>
      </div></section>
      {created && <section className="created-token" aria-label="New API token"><div className="created-token-title" role="status"><Icon name="check" />Your token is ready.</div><p>Copy this token now. It will not be shown again.</p><div className="copy-field"><input className="input" readOnly value={created} aria-label="New token" onFocus={(event) => event.target.select()} /><button type="button" className="btn-secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(created); setCopied(true); setError(null); }
        catch { setError(new Error("Couldn’t copy the token. Select it above and copy it manually.")); }
      }}><Icon name={copied ? "check" : "copy"} /><span role="status">{copied ? "Copied" : "Copy"}</span></button></div><button type="button" className="btn-link" onClick={() => setCreated(null)}>I’ve saved it. Hide token<Icon name="check" /></button></section>}
      {!pending && <ErrorNote error={error} />}
      <section className="token-section" aria-labelledby="active-tokens-title"><div className="section-heading"><h2 id="active-tokens-title">Active tokens</h2>{tokens.data && <span className="count">{tokens.data.tokens.length}</span>}</div><ErrorNote error={tokens.error} onRetry={() => void tokens.refetch()} />
        {tokens.isPending ? <div className="skeleton-list" role="status"><span className="sr-only">Loading tokens…</span><div className="skeleton skeleton-row" /><div className="skeleton skeleton-row" /></div> : !tokens.error && <ul className="token-list">{tokens.data?.tokens.map((token) => <li key={token.id} className="token-row"><Icon name="key" /><div className="token-information"><strong>{token.name}</strong><p>Created {formatDate(token.createdAt)}<br />{token.lastUsedAt ? `Last used ${formatDate(token.lastUsedAt)}` : "Not used yet"}</p></div><button type="button" className="btn-link text-danger" disabled={busy} aria-label={`Revoke ${token.name}`} onClick={() => { setPending(token); setError(null); }}>Revoke</button></li>)}{tokens.data?.tokens.length === 0 && <li className="empty-state"><span className="empty-symbol"><Icon name="key" /></span><h3>No connected tools yet.</h3><p>Create a token above to call the vault API from scripts.</p></li>}</ul>}
      </section>
      {pending && <ConfirmDialog title="Revoke this token?" message={<>Tools using <strong>{pending.name}</strong> will immediately lose access to your vault. You can create a new token whenever you need one.</>} confirmLabel="Revoke token" busy={busy} error={error} onClose={() => { setPending(null); setError(null); }} onConfirm={async () => {
        if (busy) return;
        setBusy(true); setError(null);
        try { await api.revokeToken(pending.id); setPending(null); setCreated(null); void refresh(); }
        catch (cause) { setError(cause); }
        finally { setBusy(false); }
      }} />}
    </div>
  );
}
