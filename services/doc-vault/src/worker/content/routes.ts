import { Hono } from "hono";
import { specForFormat } from "../artifacts/formats";
import { getVersionById } from "../artifacts/model";
import type { Env } from "../env";
import { verify } from "./sign";

const SANDBOX = "sandbox allow-scripts allow-popups allow-forms";

function baseHeaders(env: Env, exp: number): Headers {
  const remaining = Math.max(0, exp - Math.floor(Date.now() / 1000));
  return new Headers({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": `private, max-age=${remaining}`,
    "Access-Control-Allow-Origin": "*",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Content-Security-Policy": `${SANDBOX}; frame-ancestors ${env.APP_ORIGIN}`,
  });
}

function contentDisposition(kind: "inline" | "attachment", filename: string) {
  const fallback = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/** Loads the version named in a signed URL, or null when the signature is missing, wrong or expired. */
async function signedVersion(env: Env, versionId: string, exp?: string, sig?: string) {
  if (!(await verify(env.CONTENT_SIGNING_KEY, versionId, exp, sig))) return null;
  return getVersionById(env, versionId);
}

/**
 * The content origin serves uploaded bytes and the viewer pages. It never reads or
 * sets cookies, and every response carries a sandbox CSP (except PDF, see below),
 * so uploaded scripts run in an opaque origin.
 */
export const contentApp = new Hono<{ Bindings: Env }>()
  .get("/raw/:versionId/:filename", async (c) => {
    const { exp, sig } = c.req.query();
    const version = await signedVersion(c.env, c.req.param("versionId"), exp, sig);
    if (!version) return notFound();
    const object = await c.env.FILES.get(version.r2_key);
    if (!object) return notFound();
    const headers = baseHeaders(c.env, Number(exp));
    const download = c.req.query("download") === "1";
    headers.set("Content-Disposition", contentDisposition(download ? "attachment" : "inline", version.filename));
    headers.set("Content-Length", String(object.size));
    // Markdown is shown as text when opened raw; the viewer page renders it.
    headers.set("Content-Type", version.format === "md" ? "text/plain; charset=utf-8" : version.mime);
    if (version.format === "pdf") {
      // Chrome's PDF viewer refuses sandboxed documents; this host's isolation still applies.
      headers.set("Content-Security-Policy", `frame-ancestors ${c.env.APP_ORIGIN}`);
    }
    return new Response(object.body, { headers });
  })
  .get("/view/:versionId/:filename", async (c) => {
    const { exp, sig } = c.req.query();
    const version = await signedVersion(c.env, c.req.param("versionId"), exp, sig);
    const viewer = version && specForFormat(version.format)?.viewer;
    if (!viewer) return notFound();
    const page = await c.env.ASSETS.fetch(new URL(`/viewer/${viewer}`, c.req.url));
    if (!page.ok) return notFound();
    const headers = baseHeaders(c.env, Number(exp));
    const origin = c.env.CONTENT_ORIGIN;
    headers.set("Content-Type", "text/html; charset=utf-8");
    headers.set(
      "Content-Security-Policy",
      [
        "default-src 'none'",
        `script-src ${origin}`,
        `style-src ${origin} 'unsafe-inline'`,
        `img-src ${origin} data: blob:`,
        `font-src ${origin} data: blob:`,
        `connect-src ${origin}`,
        `frame-src ${origin} blob:`,
        "base-uri 'none'",
        "form-action 'none'",
        `${SANDBOX}`,
        `frame-ancestors ${c.env.APP_ORIGIN}`,
      ].join("; "),
    );
    return new Response(page.body, { headers });
  })
  .get("/assets/*", async (c) => {
    const response = await c.env.ASSETS.fetch(c.req.raw);
    // The SPA fallback would answer unknown asset paths with index.html; serve only real files.
    if (!response.ok || response.headers.get("content-type")?.includes("text/html")) return notFound();
    const headers = new Headers(response.headers);
    // Viewer pages run in an opaque origin, so their module scripts load cross-origin.
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(response.body, { status: response.status, headers });
  })
  .all("*", () => notFound());
