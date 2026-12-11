import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { ErrorNote } from "../components/Layout";
import { formatDate } from "../format";

export function TokensPage() {
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: api.tokens });
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["tokens"] });

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-serif text-2xl">API tokens</h1>
        <p className="mt-1 text-sm text-muted">
          Tokens let the <code>doc-vault.sh</code> CLI act as you. Run <code>doc-vault.sh login --url {location.origin}</code> and paste the token.
        </p>
      </div>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          try {
            const { token } = await api.createToken(name.trim() || "CLI token");
            setCreated(token);
            setName("");
            void refresh();
          } catch (err) {
            setError(err);
          }
        }}
      >
        <input className="input" placeholder="Token name, e.g. laptop" aria-label="Token name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn-primary shrink-0" type="submit">Create token</button>
      </form>
      {created && (
        <div role="status" className="space-y-2 rounded-lg border border-accent/40 bg-accent/5 p-4 text-sm">
          <p className="font-medium">Copy this token now. It will not be shown again.</p>
          <div className="flex gap-2">
            <input className="input font-mono text-xs" readOnly value={created} aria-label="New token" />
            <button type="button" className="btn-secondary" onClick={() => navigator.clipboard.writeText(created)}>Copy</button>
          </div>
        </div>
      )}
      <ErrorNote error={error ?? tokens.error} />
      <ul className="divide-y divide-line rounded-lg border border-line bg-white text-sm">
        {tokens.data?.tokens.map((t) => (
          <li key={t.id} className="flex items-center justify-between px-4 py-3">
            <span>
              <span className="font-medium">{t.name}</span>
              <span className="block text-xs text-muted">
                Created {formatDate(t.createdAt)} · {t.lastUsedAt ? `last used ${formatDate(t.lastUsedAt)}` : "never used"}
              </span>
            </span>
            <button
              type="button"
              className="btn-link !text-danger"
              aria-label={`Revoke ${t.name}`}
              onClick={async () => {
                await api.revokeToken(t.id);
                void refresh();
              }}
            >
              Revoke
            </button>
          </li>
        ))}
        {tokens.data?.tokens.length === 0 && <li className="px-4 py-6 text-center text-muted">No tokens.</li>}
      </ul>
    </div>
  );
}
