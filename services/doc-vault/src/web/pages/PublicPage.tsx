import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { api } from "../api";
import { Icon } from "../components/Icon";
import { ErrorNote, PageLoading } from "../components/Layout";
import { VersionList } from "../components/VersionList";
import { Viewer } from "../components/Viewer";
import { formatBytes } from "../format";

/** A public link remains fully readable without signing in. */
export function PublicPage() {
  const slug = useParams().slug!;
  const view = useQuery({ queryKey: ["public", slug], queryFn: () => api.publicView(slug) });
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { document.title = `${view.data?.artifact.title ?? "Shared document"} · doc-vault`; }, [view.data?.artifact.title]);
  if (view.error) return <><header className="page-header"><div><p className="eyebrow">Shared document</p><h1>This file isn’t available.</h1><p className="page-description">Its owner may have removed the file or turned off the public link.</p></div></header><ErrorNote error={view.error} onRetry={() => void view.refetch()} /></>;
  if (!view.data) return <PageLoading detail />;
  const { artifact, versions } = view.data;
  const version = versions.find((item) => item.number === (selected ?? artifact.currentVersion)) ?? versions.find((item) => item.number === artifact.currentVersion) ?? versions[0];
  if (!version) return <ErrorNote error={new Error("No versions are available for this file.")} onRetry={() => void view.refetch()} />;
  async function download(number: number) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { location.assign((await api.publicContentUrl(slug, number, true)).url); }
    catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }
  return <>
    <header className="public-document-heading">
      <div className="document-emblem" aria-hidden="true"><Icon name={version.format === "epub" ? "book" : "file"} /><span>{version.format}</span></div>
      <div className="artifact-heading">
        <p className="document-access"><Icon name="globe" />Shared document</p>
        <h1>{artifact.title}</h1>
        <div className="artifact-metadata"><span>{artifact.ownerEmail}</span><span>{formatBytes(version.size)}</span><span>Version {version.number}{version.number === artifact.currentVersion ? " · Current" : " · Earlier version"}</span></div>
      </div>
      <button type="button" className="btn-primary" disabled={busy} onClick={() => void download(version.number)}><Icon name="download" />{busy ? "Preparing…" : "Download"}</button>
    </header>
    <ErrorNote error={error} />
    <div className="document-grid"><section className="document-main" aria-label="Document preview"><Viewer queryKey={["public-content", slug, version.id]} load={() => api.publicContentUrl(slug, version.number)} format={version.format} title={`${artifact.title}, version ${version.number}`} /><p className="viewer-footnote">{version.filename}</p></section><aside className="document-sidebar" aria-label="File versions"><VersionList versions={versions} current={artifact.currentVersion} selected={version.number} onSelect={setSelected} onDownload={(number) => void download(number)} busy={busy} /><p className="share-readonly"><Icon name="globe" /><span>This public link gives you read-only access to every version. No account needed.</span></p></aside></div>
  </>;
}
