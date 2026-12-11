import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type CSSProperties } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, type Artifact, type Me } from "../api";
import { Dialog } from "../components/Dialog";
import { FileMark, Icon } from "../components/Icon";
import { ErrorNote } from "../components/Layout";
import { UploadZone } from "../components/UploadZone";
import { formatBytes, formatDate } from "../format";

function FileCard({ file, shared }: { file: Artifact; shared: boolean }) {
  return <li className="min-w-0">
    <Link to={`/a/${file.id}`} className="group block rounded-xl" title={file.title}>
      <div aria-hidden="true" className={file.versionCount > 1 ? "file-cover has-versions" : "file-cover"}>
        {file.versionCount > 1 && <div className="version-sheets"><i /><i /></div>}
        <div className="paper-preview">
          <div className="flex items-start justify-between"><FileMark format={file.format} small />
            <Icon name={shared ? "people" : file.publicUrl ? "globe" : "lock"} className="cover-access" /></div>
          <strong className="line-clamp-2">{file.title}</strong>
          <div className="paper-lines"><i /><i /><i /></div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2"><strong className="min-w-0 flex-1 truncate font-semibold">{file.title}</strong><Icon name="chevron" className="size-4! text-muted" /></div>
      <p className="mt-1 text-xs text-muted">{file.format.toUpperCase()} · {formatBytes(file.size)} · {file.versionCount} {file.versionCount === 1 ? "version" : "versions"}</p>
      <p className="mt-1 truncate text-xs text-muted">{shared ? file.ownerEmail : file.publicUrl ? "Public link" : "Restricted access"} · <time dateTime={new Date(file.updatedAt).toISOString()}>{formatDate(file.updatedAt)}</time></p>
    </Link>
  </li>;
}

export function HomePage({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const shared = !me.canUpload || params.get("view") === "shared";
  const search = params.get("q") ?? "";
  const sort = params.get("sort") ?? "recent";
  const list = useQuery({ queryKey: ["artifacts", shared ? "shared" : "mine"], queryFn: () => api.list(shared) });
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [uploading, setUploading] = useState(false);
  const [thumbnailSize, setThumbnailSize] = useState(190);
  const title = shared ? "Shared with me" : "My files";
  const items = (list.data?.artifacts ?? []).filter((file) => file.title.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => sort === "name" ? a.title.localeCompare(b.title, undefined, { numeric: true }) : b.updatedAt - a.updatedAt);
  useEffect(() => { document.title = `${title} · doc-vault`; }, [title]);

  function updateParam(key: string, value: string) {
    // Read the current URL so rapid changes compose while React is rendering the next view.
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  }

  return <>
    <header className="drive-heading">
      <div className="flex items-center gap-3"><h1>{title}</h1>{list.data && <span className="count">{list.data.artifacts.length}</span>}</div>
      <label className="thumbnail-size"><span aria-hidden="true">−</span><span className="sr-only">Thumbnail size</span>
        <input type="range" min={146} max={280} step={1} value={thumbnailSize} onChange={event => setThumbnailSize(event.target.valueAsNumber)} /><span aria-hidden="true">+</span>
      </label>
    </header>
    <div className="drive-toolbar">
      <div className="sort-field"><label htmlFor="file-sort">Sort by</label>
        <select id="file-sort" value={sort} onChange={e => updateParam("sort", e.target.value)}>
          <option value="recent">Last updated</option><option value="name">Name</option>
        </select>
      </div>
      <div className="search-field"><Icon name="search" /><input type="search" className="input" placeholder="Search files…" aria-label="Search titles" value={search} onChange={e => updateParam("q", e.target.value)} /></div>
    </div>
    <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
    {list.isPending ? <div className="drive-grid" role="status" aria-label="Loading files">{[1, 2, 3].map(i => <div className="skeleton aspect-square" key={i} />)}</div>
      : items.length ? <ul className="drive-grid" style={{ "--cover-width": `${thumbnailSize}px` } as CSSProperties} aria-label={title}>{items.map(file => <FileCard key={file.id} file={file} shared={shared} />)}</ul>
      : !list.error && <section className="empty-state rounded-2xl border border-dashed border-line bg-panel/40">
        <span className="folder-art" aria-hidden="true"><i /><b /></span>
        <h2>{search ? "No matching files" : shared ? "No shared files yet" : "Your vault is empty"}</h2>
        <p>{search ? `No files match “${search}”.` : shared ? "Files shared with your Google account will appear here." : "Upload a document, book, or image to start your library."}</p>
        {search ? <button className="btn-secondary" onClick={() => updateParam("q", "")}>Clear search</button> : !shared && <button className="btn-secondary" onClick={() => updateParam("upload", "1")}><Icon name="plus" />Upload a file</button>}
      </section>}
    {me.canUpload && params.get("upload") === "1" && <Dialog title="Upload file" busy={uploading} onClose={() => updateParam("upload", "")}>
      <UploadZone path="/api/artifacts" label="Choose a file" onBusyChange={setUploading} onUploaded={({ artifact }) => {
        void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
        void queryClient.invalidateQueries({ queryKey: ["me"] });
        navigate(`/a/${artifact.id}`, { replace: true });
      }} />
    </Dialog>}
  </>;
}
