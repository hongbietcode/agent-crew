import { type ExecutionContext as HonoExecutionContext, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { artifactRoutes } from "../artifacts/routes";
import type { AppContext, Env, User } from "../env";

/**
 * Runs the artifact API in-process as an already-authenticated user, so MCP tools and
 * signed uploads share the web API's rules (ownership, allowlist, format checks) instead
 * of re-implementing them. Only reachable from code in this Worker.
 */
function apiFor(user: User) {
  return new Hono<AppContext>()
    .use(async (c, next) => {
      c.set("user", user);
      c.set("authKind", "token");
      await next();
    })
    .route("/api/artifacts", artifactRoutes)
    .onError((error, c) => {
      if (error instanceof HTTPException) return error.getResponse();
      console.error(error);
      return c.json({ error: { code: "internal", message: "Internal error" } }, 500);
    });
}

export async function callArtifactApi(
  env: Env,
  ctx: HonoExecutionContext,
  user: User,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return apiFor(user).fetch(new Request(`${env.APP_ORIGIN}/api/artifacts${path}`, init), env, ctx);
}

export async function loadUser(env: Env, id: string): Promise<User | null> {
  return env.DB.prepare("SELECT id, email, name, picture FROM users WHERE id = ?").bind(id).first<User>();
}
