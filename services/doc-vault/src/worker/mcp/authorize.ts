import { AuthorizationError, CimdFetchError, type ConsentDescription } from "@cloudflare/workers-oauth-provider";
import { Hono } from "hono";
import { userFromSession } from "../auth/session";
import type { AppContext } from "../env";

/** The one scope MCP clients get: everything the signed-in user can do in the web app. */
export const VAULT_SCOPE = "vault";

const escape = (value: string) => value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

// No form-action: browsers apply it to the redirect after the POST, which goes to the client.
const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; frame-ancestors 'none'";

function page(title: string, body: string, headers = new Headers(), status = 200) {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Content-Security-Policy", PAGE_CSP);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · doc-vault</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { max-width: 32rem; margin: 10vh auto; padding: 0 1.25rem; line-height: 1.5; }
  .card { border: 1px solid #8884; border-radius: 12px; padding: 1.5rem; }
  h1 { font-size: 1.25rem; margin: 0 0 .75rem; }
  .warn { background: #f5a62322; border-left: 3px solid #f5a623; padding: .5rem .75rem; border-radius: 4px; }
  .actions { display: flex; gap: .75rem; margin-top: 1.25rem; }
  button { font: inherit; padding: .55rem 1.1rem; border-radius: 8px; border: 1px solid #8886; cursor: pointer; background: transparent; color: inherit; }
  button[value=approve] { background: #2563eb; border-color: #2563eb; color: #fff; }
  code { font-size: .9em; }
</style></head><body><main class="card">${body}</main></body></html>`;
  return new Response(html, { status, headers });
}

function consentPage(details: ConsentDescription, handle: string, user: { id: string; email: string }, headers: Headers) {
  const name = escape(details.clientName);
  const origin = details.clientDomain
    ? `Published by <strong>${escape(details.clientDomain)}</strong>.`
    : "This app registered itself, so its name is not verified.";
  const loopback = details.redirectIsLoopback
    ? `<p class="warn">Access goes to an app on your computer. Continue only if you just started signing in from Claude Code, Codex or another tool you trust.</p>`
    : "";
  return page(
    `Authorize ${details.clientName}`,
    `<h1>Allow ${name} to use your vault?</h1>
<p>${origin} Access will be sent to <strong>${escape(details.redirectHost)}</strong>.</p>
${loopback}
<p>It will act as <strong>${escape(user.email)}</strong>: list, read, publish, share and delete your files.</p>
<form method="post">
  <input type="hidden" name="account" value="${escape(user.id)}">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <div class="actions"><button name="decision" value="approve">Allow</button><button name="decision" value="deny">Deny</button></div>
</form>`,
    headers,
  );
}

function errorPage(message: string) {
  return page("Authorization failed", `<h1>Authorization failed</h1><p>${escape(message)}</p><p>Start signing in again from your app.</p>`, new Headers(), 400);
}

async function guard(run: () => Promise<Response>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
    if (error instanceof AuthorizationError) return errorPage(error.description ?? "The request is invalid.");
    if (error instanceof CimdFetchError) return errorPage("This app could not be verified.");
    throw error;
  }
}

/** The OAuth authorization endpoint: signs the user in with the web session, then asks for consent. */
export const authorizeRoutes = new Hono<AppContext>()
  .get("/authorize", async (c) => {
    const user = await userFromSession(c);
    if (!user) {
      const here = new URL(c.req.url);
      return c.redirect(`/auth/google/start?next=${encodeURIComponent(here.pathname + here.search)}`, 302);
    }
    return guard(async () => {
      const oauth = c.env.OAUTH_PROVIDER;
      const request = await oauth.parseAuthRequest(c.req.raw);
      const details = await oauth.describeConsent(request);
      const consent = await oauth.beginConsent(request);
      return consentPage(details, consent.handle, user, consent.headers);
    });
  })
  .post("/authorize", async (c) => {
    const user = await userFromSession(c);
    if (!user) return errorPage("Your session ended. Sign in and try again.");
    return guard(async () => {
      const oauth = c.env.OAUTH_PROVIDER;
      const form = await c.req.formData();
      const handle = String(form.get("handle") ?? "");
      if (form.get("decision") !== "approve") {
        const denied = await oauth.denyConsent(c.req.raw, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      if (form.get("account") !== user.id) return errorPage("The signed-in account changed. Review the request again.");
      const approved = await oauth.approveConsent(c.req.raw, handle, { scope: [VAULT_SCOPE] });
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: user.id,
        metadata: { email: user.email },
        scope: [VAULT_SCOPE],
        props: { userId: user.id },
      });
      approved.headers.set("Location", redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    });
  });
