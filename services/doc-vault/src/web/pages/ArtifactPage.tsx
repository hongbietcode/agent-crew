import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api, type Version } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { ErrorNote } from "../components/Layout";
import { ShareDialog } from "../components/ShareDialog";
import { UploadZone } from "../components/UploadZone";
import { VersionList } from "../components/VersionList";
import { Viewer } from "../components/Viewer";

type Pending = { kind: "artifact" } | { kind: "version"; version: Version } | null;

export function ArtifactPage() {
  const id = useParams().id!;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const detail = useQuery({ queryKey: ["artifact", id], queryFn: () => api.get(id) });
  const versions = useQuery({ queryKey: ["versions", id], queryFn: () => api.versions(id) });
  const [selected, setSelected] = useState<number | null>(null);
  const [sharing, setSharing] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["artifact", id] });
    void queryClient.invalidateQueries({ queryKey: ["versions", id] });
    void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
  };

  async function act(action: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await action();
      after?.();
      refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (detail.error) return <ErrorNote error={detail.error} />;
  if (!detail.data || !versions.data) return <div className="h-96 animate-pulse rounded-lg bg-panel" />;

  const { artifact, role, shares = [] } = detail.data;
  const owner = role === "owner";
  const shown = selected ?? artifact.currentVersion;
  const shownVersion = versions.data.versions.find((v) => v.number === shown) ?? versions.data.versions[0];

  const download = async (n: number) => {
    const { url } = await api.contentUrl(id, n, true);
    location.assign(url);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <section className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {editing ? (
            <form
              className="flex flex-1 gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => api.rename(id, title), () => setEditing(false));
              }}
            >
              <input className="input font-serif text-lg" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
              <button className="btn-primary" type="submit" disabled={busy}>Save</button>
              <button className="btn-secondary" type="button" onClick={() => setEditing(false)}>Cancel</button>
            </form>
          ) : (
            <div className="min-w-0">
              <h1 className="truncate font-serif text-2xl">{artifact.title}</h1>
              <p className="text-sm text-muted">
                <span className="badge mr-2">{shownVersion.format}</span>
                {shownVersion.filename} · version {shown} of {artifact.versionCount}
                {!owner && ` · shared by ${artifact.ownerEmail}`}
              </p>
            </div>
          )}
          {owner && !editing && (
            <div className="flex gap-2">
              <button className="btn-secondary" type="button" onClick={() => { setTitle(artifact.title); setEditing(true); }}>Rename</button>
              <button className="btn-primary" type="button" onClick={() => setSharing(true)}>Share</button>
            </div>
          )}
        </div>
        <ErrorNote error={error} />
        <Viewer
          queryKey={["content", id, shownVersion.id]}
          load={() => api.contentUrl(id, shown)}
          format={shownVersion.format}
          title={`${artifact.title}, version ${shown}`}
        />
      </section>

      <aside className="space-y-4">
        {owner && (
          <UploadZone
            path={`/api/artifacts/${id}/versions`}
            label="Upload new version"
            withNote
            onUploaded={({ version }) => {
              setSelected(version.number);
              refresh();
            }}
          />
        )}
        <VersionList
          versions={versions.data.versions}
          current={artifact.currentVersion}
          selected={shown}
          onSelect={setSelected}
          onDownload={(n) => void act(() => download(n))}
          onRestore={owner ? (n) => void act(() => api.restore(id, n), () => setSelected(null)) : undefined}
          onDelete={owner ? (version) => setPending({ kind: "version", version }) : undefined}
        />
        {owner && (
          <button type="button" className="btn-link !text-danger" onClick={() => setPending({ kind: "artifact" })}>
            Delete this file and all versions
          </button>
        )}
      </aside>

      {sharing && <ShareDialog artifact={artifact} shares={shares} onChange={refresh} onClose={() => setSharing(false)} />}
      {pending?.kind === "artifact" && (
        <ConfirmDialog
          title="Delete file"
          message={<>Permanently delete <strong>{artifact.title}</strong> and all {artifact.versionCount} versions? This cannot be undone.</>}
          confirmLabel="Delete everything"
          busy={busy}
          onClose={() => setPending(null)}
          onConfirm={() =>
            void act(() => api.remove(id), () => {
              setPending(null);
              navigate("/");
            })
          }
        />
      )}
      {pending?.kind === "version" && (
        <ConfirmDialog
          title="Delete version"
          message={<>Permanently delete <strong>version {pending.version.number}</strong> of {artifact.title}? This cannot be undone.</>}
          confirmLabel="Delete version"
          busy={busy}
          onClose={() => setPending(null)}
          onConfirm={() =>
            void act(() => api.removeVersion(id, pending.version.number), () => {
              setPending(null);
              setSelected(null);
            })
          }
        />
      )}
    </div>
  );
}
