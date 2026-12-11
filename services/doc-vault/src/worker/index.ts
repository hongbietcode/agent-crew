import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { app } from "./app";
import { contentApp } from "./content/routes";
import type { Env } from "./env";
import { VAULT_SCOPE } from "./mcp/authorize";
import { mcpApiHandler } from "./mcp/server";

const ACCESS_TOKEN_TTL_SECONDS = 3600;

/**
 * The OAuth authorization server for MCP clients, with the MCP endpoint as its only
 * resource. Everything that is not an OAuth or MCP route falls through to the web app.
 * Built once per app origin, because the resource metadata needs absolute URLs.
 */
let provider: { origin: string; instance: OAuthProvider<Env> } | null = null;

function providerFor(env: Env) {
  if (provider?.origin !== env.APP_ORIGIN) {
    provider = {
      origin: env.APP_ORIGIN,
      instance: new OAuthProvider<Env>({
        apiRoute: "/mcp",
        apiHandler: mcpApiHandler,
        defaultHandler: { fetch: (request, env, ctx) => app.fetch(request, env, ctx) },
        authorizeEndpoint: "/oauth/authorize",
        tokenEndpoint: "/oauth/token",
        clientRegistrationEndpoint: "/oauth/register",
        scopesSupported: [VAULT_SCOPE],
        requiredScopes: [VAULT_SCOPE],
        accessTokenTTL: ACCESS_TOKEN_TTL_SECONDS,
        resourceMetadata: {
          resource: `${env.APP_ORIGIN}/mcp`,
          authorization_servers: [env.APP_ORIGIN],
          resource_name: "doc-vault",
        },
      }),
    };
  }
  return provider.instance;
}

/** One Worker, two hosts: the app (UI, API, OAuth, MCP, sign-in) and the isolated content origin. */
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const host = new URL(request.url).host;
    if (host === new URL(env.CONTENT_ORIGIN).host) return contentApp.fetch(request, env, ctx);
    return providerFor(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
