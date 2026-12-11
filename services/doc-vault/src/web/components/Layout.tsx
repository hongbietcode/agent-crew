import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { api, type Me } from "../api";
import { formatBytes } from "../format";
import { Icon } from "./Icon";
import { ThemeToggle } from "./ThemeToggle";

export function Brand({ workspace }: { workspace?: string } = {}) {
  return <Link to="/" className="brand" aria-label="doc-vault home"><span className="brand-symbol"><Icon name="vault" /></span><span className="brand-name">Doc Vault{workspace && <small title={workspace}>{workspace}</small>}</span></Link>;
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

  async function changeAccount(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      window.location.replace("/");
    } catch (cause) {
      setError(cause);
      setBusy(false);
      if (account.current) account.current.open = false;
    }
  }

  if (!me) return (
    <div className="public-workspace">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="public-topbar"><Brand /><div className="public-topbar-actions"><ThemeToggle /><Link className="btn-secondary" to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}>Sign in<Icon name="arrow" /></Link></div></header>
      <main className="public-main" id="main-content" tabIndex={-1}>{children}</main>
    </div>
  );

  return (
    <div className="workspace">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <aside className="workspace-sidebar" aria-label="Workspace navigation">
        <div className="sidebar-brand"><Brand workspace={me.name ? `${me.name}’s workspace` : me.email} /></div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {me.canUpload && <Link to="/?upload=1" className="rail-upload"><Icon name="upload" /><span>Upload</span></Link>}
          {me.canUpload && <Link className={`nav-link${!settings && !shared && !publicView ? " is-active" : ""}`} aria-current={!settings && !shared && !publicView ? "page" : undefined} to="/"><Icon name="library" />My files</Link>}
          <Link className={`nav-link${!settings && shared && !publicView ? " is-active" : ""}`} aria-current={!settings && shared && !publicView ? "page" : undefined} to="/?view=shared" aria-label="Shared with me"><Icon name="people" /><span>Shared<span className="hidden sm:inline"> with me</span></span></Link>
          {me.canUpload && <Link className={`nav-link nav-settings${settings ? " is-active" : ""}`} aria-current={settings ? "page" : undefined} to="/settings/tokens"><Icon name="key" />API tokens</Link>}
        </nav>
        {me.canUpload && me.storage ? <StorageMeter {...me.storage} /> : <div className="grow" />}
        <div className="sidebar-footer">
          <details className="account-menu" ref={account} onKeyDown={(event) => {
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
              <div className="accounts-heading"><strong>Accounts</strong><span>{me.accounts.length} / {me.accountLimit}</span></div>
              <ul className="account-choices" aria-label="Signed-in accounts">
                {me.accounts.map(profile => <li key={profile.id}>
                  <button type="button" className="menu-button account-choice" aria-current={profile.id === me.id ? "true" : undefined}
                    disabled={busy || profile.id === me.id} onClick={() => void changeAccount(() => api.switchAccount(profile.id))}>
                    <span className="avatar" aria-hidden="true">{(profile.name || profile.email).slice(0, 1).toUpperCase()}</span>
                    <span className="choice-name"><strong>{profile.name || profile.email}</strong>{profile.name && <small>{profile.email}</small>}</span>
                    {profile.id === me.id && <Icon name="check" />}
                  </button>
                </li>)}
              </ul>
              {me.accounts.length < me.accountLimit
                ? <button type="button" className="menu-button" disabled={busy} onClick={() => window.location.assign("/auth/google/start?next=/")}><Icon name="plus" />Add account</button>
                : <p className="account-limit">Sign out of an account to add another.</p>}
              <button className="menu-button" type="button" disabled={busy} onClick={() => void changeAccount(api.logout)}><Icon name="logout" />Sign out of this account</button>
            </div>
          </details>
          <ThemeToggle />
        </div>
      </aside>
      <div className="workspace-content">
        <main id="main-content" className="workspace-main" tabIndex={-1}><ErrorNote error={error} />{children}</main>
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
