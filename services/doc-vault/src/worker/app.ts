import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { usageSummary } from "./artifacts/quota";
import { artifactRoutes, publicRoutes } from "./artifacts/routes";
import { canUpload } from "./auth/allowlist";
import { loadActor, requireUploader, requireUser } from "./auth/middleware";
import { oauthRoutes } from "./auth/oauth";
import { createToken, listTokens, revokeToken } from "./auth/tokens";
import type { AppContext, Env } from "./env";
import { authorizeRoutes } from "./mcp/authorize";
import { uploadRoutes } from "./mcp/uploads";
import { apiError, notFound } from "./util";

function appCsp(env: Env) {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://*.googleusercontent.com",
    "connect-src 'self'",
    `frame-src ${env.CONTENT_ORIGIN}`,
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export const app = new Hono<AppContext>()
  .use("/api/*", loadActor)
  .use("/auth/logout", loadActor)
  .route("/auth", oauthRoutes)
  .route("/oauth", authorizeRoutes)
  .get("/api/health", (c) => c.json({ ok: true }))
  .get("/api/me", async (c) => {
    const user = requireUser(c.get("user"));
    return c.json({
      storage: await usageSummary(c.env, user.id),
      email: user.email,
      name: user.name,
      picture: user.picture,
      canUpload: canUpload(c.env.UPLOAD_ALLOWLIST, user.email),
    });
  })
  .get("/api/tokens", async (c) => {
    const user = requireUploader(c.get("user"), c.env.UPLOAD_ALLOWLIST);
    return c.json({ tokens: await listTokens(c.env, user.id) });
  })
  .post("/api/tokens", async (c) => {
    const user = requireUploader(c.get("user"), c.env.UPLOAD_ALLOWLIST);
    // A token cannot mint more tokens: creation needs a signed-in browser session.
    if (c.get("authKind") !== "session") throw apiError(403, "session_required", "Create tokens from the web UI");
    const body = await c.req.json<{ name?: unknown }>().catch(() => ({}) as { name?: unknown });
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 100) : "CLI token";
    const { token, info } = await createToken(c.env, user.id, name);
    return c.json({ token, info }, 201);
  })
  .delete("/api/tokens/:id", async (c) => {
    const user = requireUploader(c.get("user"), c.env.UPLOAD_ALLOWLIST);
    if (!(await revokeToken(c.env, user.id, c.req.param("id")))) throw notFound();
    return c.body(null, 204);
  })
  .route("/api/uploads", uploadRoutes)
  .route("/api/artifacts", artifactRoutes)
  .route("/api/public", publicRoutes)
  .all("/api/*", () => {
    throw notFound();
  })
  .all("*", async (c) => {
    const response = await c.env.ASSETS.fetch(c.req.raw);
    const headers = new Headers(response.headers);
    if (headers.get("content-type")?.includes("text/html")) {
      headers.set("Content-Security-Policy", appCsp(c.env));
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Referrer-Policy", "same-origin");
    }
    return new Response(response.body, { status: response.status, headers });
  })
  .onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    console.error(error);
    return c.json({ error: { code: "internal", message: "Internal error" } }, 500);
  });
