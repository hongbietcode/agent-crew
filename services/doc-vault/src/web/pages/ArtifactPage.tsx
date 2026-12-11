import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, type Version } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { ErrorNote, PageLoading } from "../components/Layout";
import { ShareDialog } from "../components/ShareDialog";
import { UploadZone } from "../components/UploadZone";
import { VersionList } from "../components/VersionList";
import { Viewer } from "../components/Viewer";
import { formatBytes } from "../format";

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
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  useEffect(() => { document.title = `${detail.data?.artifact.title ?? "Document"} · doc-vault`; }, [detail.data?.artifact.title]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["artifact", id] });
    void queryClient.invalidateQueries({ queryKey: ["versions", id] });
    void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
    void queryClient.invalidateQueries({ queryKey: ["me"] });
  };

  async function act(action: () => Promise<unknown>, after?: () => void) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice("");
    try { await action(); after?.(); refresh(); }
    catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  if (detail.error || versions.error) return <><header className="page-header"><div><h1>Couldn’t open this file.</h1><p className="page-description">Check your connection and try again. The file may also have been removed or unshared.</p></div></header><ErrorNote error={detail.error ?? versions.error} onRetry={() => { void detail.refetch(); void versions.refetch(); }} /><Link className="btn-secondary" to="/"><Icon name="back" />Back to files</Link></>;
  if (!detail.data || !versions.data) return <PageLoading detail />;

  const { artifact, role, shares = [] } = detail.data;
  const owner = role === "owner";
  const shownVersion = versions.data.versions.find((version) => version.number === (selected ?? artifact.currentVersion)) ?? versions.data.versions.find((version) => version.number === artifact.currentVersion) ?? versions.data.versions[0];
  if (!shownVersion) return <ErrorNote error={new Error("No versions are available for this file. Refresh to try again.")} onRetry={refresh} />;
  const shown = shownVersion.number;
  const download = async (number: number) => location.assign((await api.contentUrl(id, number, true)).url);
  const closePending = () => { setPending(null); setError(null); };

  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb"><Link to={owner ? "/" : "/?view=shared"}><Icon name="back" />{owner ? "My files" : "Shared with me"}</Link><span className="breadcrumb-divider">/</span><span>Document</span></nav>
      <header className="page-header artifact-header">
        {editing ? <form className="rename-form" onSubmit={(event) => { event.preventDefault(); if (title.trim()) void act(() => api.rename(id, title.trim()), () => { setEditing(false); setNotice("Title updated."); }); }}>
          <div className="field"><label htmlFor="artifact-title" className="field-label">File title</label><input id="artifact-title" className="input" aria-label="Title" required value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} autoFocus /></div><button className="btn-primary" type="submit" disabled={busy || !title.trim()}>{busy ? "Saving…" : "Save title"}</button><button className="btn-secondary" type="button" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
        </form> : <>
          <div className="artifact-heading"><h1>{artifact.title}</h1><div className="artifact-metadata"><span className="badge badge-format">{shownVersion.format}</span><span>{formatBytes(shownVersion.size)}</span><span>Version {shown}{shown === artifact.currentVersion ? " · Current" : " · Earlier version"}</span><span className="status-label"><Icon name={owner ? artifact.publicUrl ? "globe" : "lock" : "people"} />{owner ? artifact.publicUrl ? "Public link" : shares.length ? "Invited people" : "Private" : `Shared by ${artifact.ownerEmail}`}</span></div></div>
          <div className="artifact-actions"><button type="button" className="btn-secondary" disabled={busy} onClick={() => void act(() => download(shown))}><Icon name="download" /><span>Download</span></button>{owner && <><button className="icon-button" type="button" disabled={busy} aria-label="Rename file" title="Rename file" onClick={() => { setTitle(artifact.title); setEditing(true); setError(null); }}><Icon name="edit" /></button><button className="btn-primary" type="button" disabled={busy} onClick={() => setSharing(true)}><Icon name="share" />Share</button></>}</div>
        </>}
      </header>
      {!pending && <ErrorNote error={error} />}
      {notice && <p className="success-note" role="status"><Icon name="check" />{notice}</p>}
      <div className="document-grid">
        <section className="document-main" aria-label="Document preview"><Viewer queryKey={["content", id, shownVersion.id]} load={() => api.contentUrl(id, shown)} format={shownVersion.format} title={`${artifact.title}, version ${shown}`} /><p className="viewer-footnote">{shownVersion.filename} · {shown === artifact.currentVersion ? "You’re reading the current version." : "An earlier version. Choose Current in the history to return."}</p></section>
        <aside className="document-sidebar" aria-label="File details and versions">
          <VersionList versions={versions.data.versions} current={artifact.currentVersion} selected={shown} onSelect={setSelected} onDownload={(number) => void act(() => download(number))} onRestore={owner ? (number) => void act(() => api.restore(id, number), () => { setSelected(null); setNotice("Version restored as the current version."); }) : undefined} onDelete={owner ? (version) => { setError(null); setPending({ kind: "version", version }); } : undefined} busy={busy} />
          {owner ? <>
            <section className="version-upload"><h2 className="sidebar-section-title">Upload a version</h2><UploadZone path={`/api/artifacts/${id}/versions`} label="Upload new version" withNote onUploaded={({ version }) => { setSelected(version.number); setNotice("New version uploaded."); refresh(); }} /></section>
            <button type="button" className="btn-link delete-file" disabled={busy} onClick={() => { setError(null); setPending({ kind: "artifact" }); }}><Icon name="trash" />Delete file and all versions</button>
          </> : <p className="share-readonly"><Icon name="people" /><span>You have read-only access to this file and every version.</span></p>}
        </aside>
      </div>
      {sharing && <ShareDialog artifact={artifact} shares={shares} onChange={refresh} onClose={() => setSharing(false)} />}
      {pending?.kind === "artifact" && <ConfirmDialog title="Delete this file?" message={<>Permanently delete <strong>{artifact.title}</strong> and all {artifact.versionCount} version{artifact.versionCount === 1 ? "" : "s"}? Shared links will stop working. This cannot be undone.</>} confirmLabel="Delete file" busy={busy} error={error} onClose={closePending} onConfirm={() => void act(() => api.remove(id), () => { setPending(null); navigate("/"); })} />}
      {pending?.kind === "version" && <ConfirmDialog title="Delete this version?" message={<>Permanently delete <strong>version {pending.version.number}</strong> of {artifact.title}? The other versions will stay in your library. This cannot be undone.</>} confirmLabel="Delete version" busy={busy} error={error} onClose={closePending} onConfirm={() => void act(() => api.removeVersion(id, pending.version.number), () => { setPending(null); setSelected(null); setNotice("Version deleted."); })} />}
    </>
  );
}
