import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { ContentUrls } from "../api";
import { preferencesMessage } from "../../viewer/reader-preferences";
import { ReaderSettings, useReaderPreferences } from "./ReaderSettings";
import { Icon } from "./Icon";
import { ErrorNote } from "./Layout";

/** Content remains isolated: PDF uses its separate origin, other formats use the sandbox. */
export function Viewer({ queryKey, load, format, title }: { queryKey: unknown[]; load: () => Promise<ContentUrls>; format: string; title: string }) {
  const urls = useQuery({ queryKey, queryFn: load, staleTime: 50 * 60 * 1000 });
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);

  const frame = useRef<HTMLIFrameElement>(null);
  const [preferences, savePreferences] = useReaderPreferences();
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    if (format === "epub" && loadedUrl && loadedUrl === urls.data?.url) {
      // Sandboxed content has an opaque origin. Only send display preferences.
      frame.current?.contentWindow?.postMessage({ type: preferencesMessage, preferences }, "*");
    }
  }, [format, loadedUrl, urls.data?.url, preferences]);

  const [params, setParams] = useSearchParams();
  const isBook = format === "epub";
  const focused = isBook && params.get("read") === "1";
  const focusButton = useRef<HTMLButtonElement>(null);
  const setFocusMode = useCallback((enabled: boolean) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (enabled) next.set("read", "1");
      else next.delete("read");
      return next;
    }, { replace: true, preventScrollReset: true });
    focusButton.current?.focus({ preventScroll: true });
  }, [setParams]);
  useEffect(() => {
    if (!focused || settingsOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setFocusMode(false); };
    const onMessage = (event: MessageEvent) => {
      if (event.source === frame.current?.contentWindow && event.data === "doc-vault:exit-reading") setFocusMode(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("message", onMessage);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("message", onMessage); };
  }, [focused, settingsOpen, setFocusMode]);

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
  return <div className={`viewer${focused ? " reading-focus" : ""}`}>
    <div className="viewer-toolbar">
      <span className="viewer-caption"><Icon name={isBook ? "book" : "file"} />
        <strong>{focused ? title : isBook ? "Book reader" : "Document preview"}</strong>
      </span>
      <div className="viewer-tools">
        {isBook && <>
          <button type="button" className="reader-settings-trigger" onClick={() => setSettingsOpen(true)} aria-label="Reading settings" title="Reading settings"><span aria-hidden="true">Aa</span><span>Appearance</span></button>
          <button ref={focusButton} type="button" className="icon-button" onClick={() => setFocusMode(!focused)} aria-label={focused ? "Exit focus mode" : "Enter focus mode"} title={focused ? "Exit focus mode" : "Enter focus mode"}><Icon name={focused ? "collapse" : "expand"} /></button>
        </>}
        <a href={urls.data.rawUrl} target="_blank" rel="noopener noreferrer" aria-label="Open original" title="Open original"><span>Open original</span><Icon name="external" /></a>
      </div>
    </div>
    {loadedUrl !== urls.data.url && <div className="viewer-status" role="status"><span className="spinner" />Loading document…</div>}
    <iframe ref={frame} key={urls.data.url} src={urls.data.url} title={title} sandbox={sandbox} referrerPolicy="no-referrer" className="viewer-frame" onLoad={() => setLoadedUrl(urls.data!.url)} />
    {isBook && settingsOpen && <ReaderSettings value={preferences} onChange={savePreferences} onClose={() => setSettingsOpen(false)} />}
  </div>;
}
