import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ContentUrls } from "../api";
import { Icon } from "./Icon";
import { ErrorNote } from "./Layout";

/** Content remains isolated: PDF uses its separate origin, other formats use the sandbox. */
export function Viewer({ queryKey, load, format, title }: { queryKey: unknown[]; load: () => Promise<ContentUrls>; format: string; title: string }) {
  const urls = useQuery({ queryKey, queryFn: load, staleTime: 50 * 60 * 1000 });
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);

  // Refresh signed URLs when returning to a tab after they have nearly expired.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible" && urls.data && urls.data.expiresAt - Date.now() < 60_000) void urls.refetch();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [urls.data, urls.refetch]);

  if (urls.error) return <ErrorNote error={urls.error} onRetry={() => void urls.refetch()} />;
  if (!urls.data) return <div className="viewer"><div className="viewer-toolbar">Preparing your document</div><div className="viewer-loading" role="status"><span className="spinner" />Opening preview…</div></div>;
  const sandbox = format === "pdf" ? undefined : "allow-scripts allow-popups allow-forms";
  return <div className="viewer">
    <div className="viewer-toolbar"><span className="viewer-caption"><Icon name="file" /><span className="badge badge-format">{format}</span><span>Preview</span></span><a href={urls.data.rawUrl} target="_blank" rel="noopener noreferrer">Open original<Icon name="external" /></a></div>
    {loadedUrl !== urls.data.url && <div className="viewer-status" role="status"><span className="spinner" />Loading document…</div>}
    <iframe key={urls.data.url} src={urls.data.url} title={title} sandbox={sandbox} referrerPolicy="no-referrer" className="viewer-frame" onLoad={() => setLoadedUrl(urls.data!.url)} />
  </div>;
}
