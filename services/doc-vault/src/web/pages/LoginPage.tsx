import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { Icon } from "../components/Icon";
import { Brand } from "../components/Layout";
import { ThemeToggle } from "../components/ThemeToggle";

export function LoginPage() {
  const [params] = useSearchParams();
  const next = params.get("next") ?? "/";
  useEffect(() => { document.title = "Sign in · doc-vault"; }, []);
  return (
    <main className="login-page">
      <section className="login-story" aria-label="About doc-vault">
        <Brand />
        <div className="login-orbit" aria-hidden="true" />
        <div className="login-story-content">
          <p className="eyebrow">A personal space for your files</p>
          <h1>Your files.<br />In good order.</h1>
          <p className="login-story-intro">A quiet home for the things you want to keep. Read a document, revisit a version, share something worth reading.</p>
          <ol className="login-index">
            <li><span className="index-number">01</span><strong>Keep</strong><span>Documents, books, and ideas.</span></li>
            <li><span className="index-number">02</span><strong>Revisit</strong><span>Every version, all in one place.</span></li>
            <li><span className="index-number">03</span><strong>Share</strong><span>With a person, or with a link.</span></li>
          </ol>
        </div>
        <p className="login-story-footer"><Icon name="lock" />Private by default. Yours to share.</p>
      </section>
      <section className="login-entry" aria-labelledby="login-heading">
        <div className="login-theme"><ThemeToggle /></div>
        <div className="login-card">
          <div className="login-emblem" aria-hidden="true"><Icon name="vault" /></div>
          <p className="eyebrow">Welcome to doc-vault</p>
          <h2 id="login-heading">Open your vault.</h2>
          <p>Sign in to your personal library and the files others have shared with you.</p>
          <a href={`/auth/google/start?next=${encodeURIComponent(next)}`} className="google-button">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2.1H12v4h5.4a4.7 4.7 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.4Z" /><path fill="#34A853" d="M12 22c2.7 0 5-1 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.2H3.1v2.6A10 10 0 0 0 12 22Z" /><path fill="#FBBC05" d="M6.4 13.9a6 6 0 0 1 0-3.8V7.5H3.1a10 10 0 0 0 0 9l3.3-2.6Z" /><path fill="#EA4335" d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.9-2.9A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.9 5.5l3.3 2.6C7.2 7.7 9.4 5.9 12 5.9Z" /></svg>
            Sign in with Google
          </a>
          <div className="login-permission">Use the Google account a file was shared with.</div>
          <div className="login-formats" aria-label="Supported file types"><span className="badge">PDF</span><span className="badge">EPUB</span><span className="badge">HTML</span><span className="badge">MD</span><span>and more.</span></div>
        </div>
        <p className="login-entry-footer">One place. Every version.</p>
      </section>
    </main>
  );
}
