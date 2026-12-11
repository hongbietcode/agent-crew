import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { Brand } from "../components/Layout";
import { ThemeToggle } from "../components/ThemeToggle";

export function LoginPage() {
  const [params] = useSearchParams();
  const next = params.get("next") ?? "/";
  useEffect(() => { document.title = "Sign in · doc-vault"; }, []);
  return (
    <main className="login-page">
      <header className="flex items-center justify-between"><Brand /><ThemeToggle /></header>
      <section className="login-sheet" aria-labelledby="login-heading">
        <div className="login-art" aria-hidden="true"><div className="folder-art"><i /><b /></div></div>
        <div className="w-full max-w-sm">
          <h1 id="login-heading" className="text-4xl font-semibold tracking-tight">Open your vault</h1>
          <p className="mt-3 text-base text-muted">Sign in to manage your files, revisit a version, or read a document shared with you.</p>
          <a href={`/auth/google/start?next=${encodeURIComponent(next)}`} className="google-button">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2.1H12v4h5.4a4.7 4.7 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.4Z" /><path fill="#34A853" d="M12 22c2.7 0 5-1 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.2H3.1v2.6A10 10 0 0 0 12 22Z" /><path fill="#FBBC05" d="M6.4 13.9a6 6 0 0 1 0-3.8V7.5H3.1a10 10 0 0 0 0 9l3.3-2.6Z" /><path fill="#EA4335" d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.9-2.9A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.9 5.5l3.3 2.6C7.2 7.7 9.4 5.9 12 5.9Z" /></svg>
            Sign in with Google
          </a>
          <div className="login-permission">Use the Google account a file was shared with.</div>
        </div>
      </section>
    </main>
  );
}
