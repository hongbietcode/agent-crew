import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { call } from "./helpers";

it("answers the health check", async () => {
  const response = await call("/api/health");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

it("has every table from the migration", async () => {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all<{
    name: string;
  }>();
  const names = results.map((r) => r.name);
  for (const table of ["api_tokens", "artifacts", "sessions", "shares", "users", "versions"]) {
    expect(names).toContain(table);
  }
});

it("serves nothing but 404 on unknown content-host paths", async () => {
  const response = await call("https://content.test/");
  expect(response.status).toBe(404);
  expect(response.headers.get("set-cookie")).toBeNull();
});
