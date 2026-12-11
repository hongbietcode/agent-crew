import { app } from "./app";
import { contentApp } from "./content/routes";
import type { Env } from "./env";

/** One Worker, two hosts: the app (UI, API, sign-in) and the isolated content origin. */
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const host = new URL(request.url).host;
    if (host === new URL(env.CONTENT_ORIGIN).host) return contentApp.fetch(request, env, ctx);
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
