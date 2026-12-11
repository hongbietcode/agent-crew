import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { api, type Me } from "../api";
import { formatBytes } from "../format";
import { Icon } from "./Icon";
import { ThemeToggle } from "./ThemeToggle";

export function Brand() {
  return <Link to="/" className="brand" aria-label="doc-vault home"><span className="brand-symbol"><Icon name="vault" /></span><span>doc<span className="brand-dot">·</span>vault</span></Link>;
}

function StorageMeter({ usedBytes, quotaBytes }: { usedBytes: number; quotaBytes: number }) {
  const percent = Math.min(100, Math.round((usedBytes / quotaBytes) * 100));
  const level = percent >= 90 ? " is-full" : percent >= 75 ? " is-high" : "";
  return (
    <div className={`storage-meter${level}`}>
      <div className="storage-meter-label"><span><Icon name="vault" />Storage</span><span>{percent}%</span></div>
      <div className="storage-meter-track" role="meter" aria-label="Storage used" aria-valuemin={0} aria-valuemax={quotaBytes} aria-valuenow={usedBytes} aria-valuetext={`${formatBytes(usedBytes)} of ${formatBytes(quotaBytes)} used`}><span style={{ width: `${Math.max(percent, usedBytes > 0 ? 2 : 0)}%` }} /></div>
      <p>{formatBytes(usedBytes)} of {formatBytes(quotaBytes)} used</p>
    </div>
  );
}

export function Layout({ me, children }: { me: Me | null; children: ReactNode }) {
  const location = useLocation();
  const shared = !me?.canUpload || new URLSearchParams(location.search).get("view") === "shared";
  const settings = location.pathname.startsWith("/settings");
  const publicView = location.pathname.startsWith("/s/");
  const account = useRef<HTMLDetailsElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => { if (account.current) account.current.open = false; }, [location.pathname, location.search]);
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (account.current && !account.current.contains(event.target as Node)) account.current.open = false;
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  return (
    <div className={`workspace${!me ? " workspace-public" : ""}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <aside className="workspace-sidebar" aria-label="Workspace navigation">
        <div className="sidebar-brand"><Brand /></div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          <p className="eyebrow nav-label">Workspace</p>
          {me ? <>
            {me.canUpload && <Link className={`nav-link${!settings && !shared && !publicView ? " is-active" : ""}`} aria-current={!settings && !shared && !publicView ? "page" : undefined} to="/"><Icon name="library" />My files</Link>}
            <Link className={`nav-link${!settings && shared && !publicView ? " is-active" : ""}`} aria-current={!settings && shared && !publicView ? "page" : undefined} to="/?view=shared"><Icon name="people" />Shared with me</Link>
            {me.canUpload && <Link className={`nav-link nav-settings${settings ? " is-active" : ""}`} aria-current={settings ? "page" : undefined} to="/settings/tokens"><Icon name="key" />API tokens</Link>}
          </> : <div className="public-nav-note"><Icon name="globe" /><span>A shared document.<br />Ready to read.</span></div>}
        </nav>
        {me?.canUpload && me.storage ? <StorageMeter {...me.storage} /> : <div className="sidebar-note"><Icon name="lock" /><p>Your files, on your terms.<span>Private until you share them.</span></p></div>}
        <div className="sidebar-footer">
          {me ? <details className="account-menu" ref={account} onKeyDown={(event) => {
            if (event.key === "Escape" && account.current?.open) {
              account.current.open = false;
              account.current.querySelector("summary")?.focus();
            }
          }}>
            <summary className="account-summary" aria-label={`Account for ${me.email}`}>
              <span className="avatar" aria-hidden="true">{(me.name || me.email).slice(0, 1).toUpperCase()}</span>
              <span className="account-identity"><strong>{me.name || "Your account"}</strong><span title={me.email}>{me.email}</span></span>
              <Icon name="down" />
            </summary>
            <div className="account-popover">
              <p className="account-email">{me.email}</p>
              <button className="menu-button" type="button" disabled={busy} onClick={async () => {
                setBusy(true);
                setError(null);
                try { await api.logout(); window.location.href = "/login"; }
                catch (cause) { setError(cause); setBusy(false); }
              }}><Icon name="logout" />{busy ? "Signing out…" : "Sign out"}</button>
            </div>
          </details> : <Link className="btn-secondary" to="/login">Sign in<Icon name="arrow" /></Link>}
          <ThemeToggle />
        </div>
      </aside>
      <div className="workspace-content">
        <header className="workspace-topbar"><span>Workspace<span className="breadcrumb-divider">/</span><strong>{publicView ? "Shared document" : settings ? "Settings" : location.pathname.startsWith("/a/") ? "Document" : shared ? "Shared with me" : "My files"}</strong></span><span className="workspace-status"><Icon name={publicView ? "globe" : "lock"} />{publicView ? "Public link" : "Private workspace"}</span></header>
        <main id="main-content" className="workspace-main" tabIndex={-1}><ErrorNote error={error} />{children}</main>
        <footer className="workspace-footer"><span>doc·vault</span><span>A little order for your digital world.</span></footer>
      </div>
    </div>
  );
}

export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (!error) return null;
  return <div role="alert" className="error-note"><Icon name="warning" /><p>{error instanceof Error ? error.message : String(error)}</p>{onRetry && <button className="btn-link" type="button" onClick={onRetry}>Try again</button>}</div>;
}

export function PageLoading({ detail = false }: { detail?: boolean }) {
  return <div className="page-loading" role="status" aria-label="Loading"><span className="sr-only">Loading your {detail ? "document" : "files"}…</span><div className="skeleton skeleton-heading" /><div className="skeleton skeleton-description" />{detail ? <div className="loading-detail"><div className="skeleton skeleton-viewer" /><div className="skeleton skeleton-sidebar" /></div> : <div className="skeleton-list">{[0, 1, 2, 3].map((item) => <div className="skeleton skeleton-row" key={item} />)}</div>}</div>;
}
