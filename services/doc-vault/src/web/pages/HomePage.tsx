import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, type Me } from "../api";
import { FileMark, Icon } from "../components/Icon";
import { ErrorNote } from "../components/Layout";
import { UploadZone } from "../components/UploadZone";
import { formatBytes, formatDate } from "../format";

export function HomePage({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const shared = !me.canUpload || params.get("view") === "shared";
  const search = params.get("q") ?? "";
  const list = useQuery({ queryKey: ["artifacts", shared ? "shared" : "mine"], queryFn: () => api.list(shared) });
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const items = (list.data?.artifacts ?? []).filter((item) => item.title.toLowerCase().includes(search.trim().toLowerCase()));
  useEffect(() => { document.title = `${shared ? "Shared with me" : "My files"} · doc-vault`; }, [shared]);

  function updateSearch(value: string) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set("q", value); else next.delete("q");
      return next;
    }, { replace: true });
  }

  return (
    <>
      <header className="page-header">
        <div><p className="eyebrow">Your workspace</p><h1>{shared ? "Shared with you." : "A home for your files."}</h1><p className="page-description">{shared ? "Good things are better together. Read the files people have invited you to." : "Keep what matters. Find every version. Share on your terms."}</p></div>
        {!shared && <span className="page-header-aside"><Icon name="lock" />Private by default</span>}
      </header>
      {me.canUpload && !shared && <UploadZone path="/api/artifacts" label="Upload a new file" onUploaded={({ artifact }) => {
        void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
        void queryClient.invalidateQueries({ queryKey: ["me"] });
        navigate(`/a/${artifact.id}`);
      }} />}
      <section className="library" aria-labelledby="library-title">
        <div className="library-toolbar">
          <div className="section-heading"><h2 id="library-title">{shared ? "Shared files" : "Your library"}</h2>{list.data && <span className="count" aria-label={`${items.length} files`}>{items.length}</span>}</div>
          <div className="search-field"><Icon name="search" /><input className="input" type="search" placeholder="Search your files…" aria-label="Search titles" value={search} onChange={(event) => updateSearch(event.target.value)} /></div>
        </div>
        <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
        {list.isPending ? <div className="skeleton-list" role="status"><span className="sr-only">Loading files…</span>{[0, 1, 2].map((row) => <div key={row} className="skeleton skeleton-row" />)}</div> : !list.error && <div className="file-list">
          {items.length > 0 ? <>
            <div className="file-list-head" aria-hidden="true"><span>Name</span><span>Access</span><span className="file-updated">Last updated</span><span /></div>
            <ul aria-label={shared ? "Shared files" : "Your files"}>{items.map((artifact) => <li key={artifact.id}>
              <Link to={`/a/${artifact.id}`} className="file-row">
                <span className="file-main"><FileMark format={artifact.format} /><span className="file-information"><span className="file-title" title={artifact.title}>{artifact.title}</span><span className="file-meta"><span>{artifact.format.toUpperCase()}</span><span className="meta-divider">·</span><span>{formatBytes(artifact.size)}</span><span className="meta-divider">·</span><span>{artifact.versionCount} version{artifact.versionCount === 1 ? "" : "s"}</span></span>{shared && <span className="file-owner" title={artifact.ownerEmail}>From {artifact.ownerEmail}</span>}</span></span>
                <span className={`status-label${artifact.publicUrl ? " is-public" : ""}`} title={shared ? "Shared with you" : artifact.publicUrl ? "Anyone with the link" : "Private or invited people"}><Icon name={shared ? "people" : artifact.publicUrl ? "globe" : "lock"} /><span>{shared ? "Shared" : artifact.publicUrl ? "Public link" : "Private"}</span></span>
                <time className="file-updated" dateTime={new Date(artifact.updatedAt).toISOString()}>{formatDate(artifact.updatedAt)}</time><Icon name="chevron" />
              </Link>
            </li>)}</ul>
          </> : <div className="empty-state"><span className="empty-symbol"><Icon name={search ? "search" : shared ? "people" : "library"} /></span><h2>{search ? "Nothing by that name." : shared ? "A little quiet here." : "Your library starts here."}</h2><p>{search ? `No files match “${search}”. Try a different title.` : shared ? "Files shared with your Google account will appear here, ready to read." : "Drop your first file above. Documents, books, images, and every version after."}</p>{search && <button className="btn-secondary" type="button" onClick={() => updateSearch("")}>Clear search</button>}</div>}
        </div>}
        {!shared && <p className="library-footnote"><Icon name="history" />New versions stay with the original file.</p>}
      </section>
    </>
  );
}
