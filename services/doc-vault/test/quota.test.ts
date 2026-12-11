import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { assertQuota } from "../src/worker/artifacts/quota";
import { call, json, signIn, upload } from "./helpers";

// vitest.config.ts sets USER_QUOTA_BYTES to 8 MiB for tests.
const MIB = 1024 * 1024;

function pdf(bytes: number) {
  const body = new Uint8Array(bytes);
  body.set(new TextEncoder().encode("%PDF-1.7"));
  return body;
}

describe("storage quota", () => {
  it("refuses an upload that would take the owner over their limit, and reports usage", async () => {
    const owner = await signIn("quota-a@uploaders.test");
    const first = await upload("/api/artifacts", owner, "a.pdf", pdf(5 * MIB));
    expect(first.status).toBe(201);

    const over = await upload("/api/artifacts", owner, "b.pdf", pdf(4 * MIB));
    expect(over.status).toBe(413);
    expect((await json(over)).error.code).toBe("quota_exceeded");

    const me = await json(await call("/api/me", { user: owner }));
    expect(me.storage).toEqual({ usedBytes: 5 * MIB, quotaBytes: 8 * MIB });
  });

  it("counts new versions and restores against the limit", async () => {
    const owner = await signIn("quota-b@uploaders.test");
    const created = await json(await upload("/api/artifacts", owner, "a.pdf", pdf(3 * MIB)));
    const id = created.artifact.id as string;
    expect((await upload(`/api/artifacts/${id}/versions`, owner, "a.pdf", pdf(3 * MIB))).status).toBe(201);

    const restore = await call(`/api/artifacts/${id}/versions/1/restore`, { method: "POST", user: owner });
    expect(restore.status).toBe(413);
  });

  it("frees space when versions are deleted", async () => {
    const owner = await signIn("quota-c@uploaders.test");
    const created = await json(await upload("/api/artifacts", owner, "a.pdf", pdf(6 * MIB)));
    expect((await upload("/api/artifacts", owner, "b.pdf", pdf(3 * MIB))).status).toBe(413);
    await call(`/api/artifacts/${created.artifact.id}`, { method: "DELETE", user: owner });
    expect((await upload("/api/artifacts", owner, "b.pdf", pdf(3 * MIB))).status).toBe(201);
  });

  it("refuses any upload once the whole vault is at its limit", async () => {
    const owner = await signIn("quota-d@uploaders.test");
    const full = { ...env, USER_QUOTA_BYTES: String(100 * MIB), TOTAL_QUOTA_BYTES: "1" };
    await expect(assertQuota(full as never, owner.id, 10)).rejects.toMatchObject({ status: 413 });
  });
});
