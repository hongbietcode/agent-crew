import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { PNG, SAMPLES, call, epubBytes, json, signIn, upload } from "./helpers";

async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function createArtifact(filename = "notes.md", body: Uint8Array | string = SAMPLES.md) {
  const owner = await signIn("owner@example.com");
  const response = await upload("/api/artifacts", owner, filename, body, { "x-title": encodeURIComponent("Ghi chú") });
  expect(response.status).toBe(201);
  const { artifact, version } = await json(response);
  return { owner, artifact, version };
}

async function objectCount(prefix: string) {
  return (await env.FILES.list({ prefix })).objects.length;
}

describe("upload validation", () => {
  it.each([
    ["book.epub", epubBytes()],
    ["doc.pdf", SAMPLES.pdf],
    ["page.html", SAMPLES.html],
    ["page.htm", SAMPLES.html],
    ["readme.md", SAMPLES.md],
    ["readme.markdown", SAMPLES.md],
    ["note.txt", SAMPLES.txt],
    ["icon.svg", SAMPLES.svg],
    ["image.png", PNG],
  ] as const)("accepts %s", async (filename, body) => {
    const owner = await signIn("owner@example.com");
    const response = await upload("/api/artifacts", owner, filename, body);
    expect(response.status).toBe(201);
  });

  it("stores a several-MB upload with the exact size and sha256", async () => {
    const body = new Uint8Array(3 * 1024 * 1024 + 17);
    for (let i = 0; i < body.length; i++) body[i] = (i * 31) % 251;
    body.set(new TextEncoder().encode("%PDF-1.7"));
    const { artifact, version } = await createArtifact("big.pdf", body);
    expect(version.size).toBe(body.length);
    expect(version.sha256).toBe(await sha256(body));
    const stored = await env.FILES.get(`a/${artifact.id}/v/${version.id}`);
    expect(stored!.size).toBe(body.length);
  });

  it("decodes percent-encoded UTF-8 headers", async () => {
    const { artifact, version } = await createArtifact("tài liệu.md");
    expect(artifact.title).toBe("Ghi chú");
    expect(version.filename).toBe("tài liệu.md");
  });

  it("rejects content that does not match the extension", async () => {
    const owner = await signIn("owner@example.com");
    expect((await upload("/api/artifacts", owner, "evil.pdf", "<html>x</html>")).status).toBe(415);
    expect((await upload("/api/artifacts", owner, "fake.epub", SAMPLES.pdf)).status).toBe(415);
    expect((await upload("/api/artifacts", owner, "binary.md", new Uint8Array([0, 1, 2]))).status).toBe(415);
  });

  it("rejects unsupported types, empty files and oversized files", async () => {
    const owner = await signIn("owner@example.com");
    expect((await upload("/api/artifacts", owner, "run.exe", "MZ")).status).toBe(415);
    expect((await upload("/api/artifacts", owner, "empty.md", "")).status).toBe(400);
    const tooBig = await call("/api/artifacts", {
      method: "POST",
      user: owner,
      body: "x",
      headers: { "content-length": String(10 * 1024 * 1024 + 1), "x-filename": "a.md" },
    });
    expect(tooBig.status).toBe(413);
  });

  it("requires Content-Length", async () => {
    const owner = await signIn("owner@example.com");
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("# hi"));
        controller.close();
      },
    });
    const response = await call("/api/artifacts", {
      method: "POST",
      user: owner,
      body: stream,
      headers: { "x-filename": "a.md" },
      // @ts-expect-error duplex is required for streaming request bodies
      duplex: "half",
    });
    expect(response.status).toBe(411);
  });

  it("refuses uploads from accounts outside the allowlist", async () => {
    const stranger = await signIn("viewer@elsewhere.test");
    expect((await upload("/api/artifacts", stranger, "a.md", SAMPLES.md)).status).toBe(403);
  });
});

describe("versions", () => {
  it("adds versions, restores an old one as a new version, and lists newest first", async () => {
    const { owner, artifact, version: v1 } = await createArtifact();
    const v2 = await json(await upload(`/api/artifacts/${artifact.id}/versions`, owner, "notes.md", "# Two", { "x-note": "second" }));
    expect(v2.version.number).toBe(2);
    expect(v2.artifact.currentVersion).toBe(2);

    const restored = await json(await call(`/api/artifacts/${artifact.id}/versions/1/restore`, { method: "POST", user: owner }));
    expect(restored.version.number).toBe(3);
    expect(restored.version.sha256).toBe(v1.sha256);
    expect(restored.version.note).toBe("Restored from version 1");

    const { versions } = await json(await call(`/api/artifacts/${artifact.id}/versions`, { user: owner }));
    expect(versions.map((v: { number: number }) => v.number)).toEqual([3, 2, 1]);
    expect(await objectCount(`a/${artifact.id}/`)).toBe(3);
  });

  it("deleting the current version moves current to the highest remaining one", async () => {
    const { owner, artifact } = await createArtifact();
    await upload(`/api/artifacts/${artifact.id}/versions`, owner, "notes.md", "# Two");
    expect((await call(`/api/artifacts/${artifact.id}/versions/2`, { method: "DELETE", user: owner })).status).toBe(204);
    const { artifact: after } = await json(await call(`/api/artifacts/${artifact.id}`, { user: owner }));
    expect(after.currentVersion).toBe(1);
    expect(after.versionCount).toBe(1);
    expect(await objectCount(`a/${artifact.id}/`)).toBe(1);
  });

  it("never deletes the last version under concurrent deletes", async () => {
    const { owner, artifact } = await createArtifact();
    await upload(`/api/artifacts/${artifact.id}/versions`, owner, "notes.md", "# Two");
    const results = await Promise.all([1, 2].map((n) => call(`/api/artifacts/${artifact.id}/versions/${n}`, { method: "DELETE", user: owner })));
    expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
    const { artifact: after } = await json(await call(`/api/artifacts/${artifact.id}`, { user: owner }));
    expect(after.versionCount).toBe(1);
  });

  it("leaves no stored object when a metadata header is malformed", async () => {
    const owner = await signIn("owner@example.com");
    const before = (await env.FILES.list()).objects.length;
    const response = await upload("/api/artifacts", owner, "a.md", SAMPLES.md, { "x-title": "%E0" });
    expect(response.status).toBe(400);
    expect((await env.FILES.list()).objects.length).toBe(before);
  });

  it("refuses to delete the only version", async () => {
    const { owner, artifact } = await createArtifact();
    expect((await call(`/api/artifacts/${artifact.id}/versions/1`, { method: "DELETE", user: owner })).status).toBe(409);
  });

  it("deleting an artifact removes its rows and stored objects", async () => {
    const { owner, artifact } = await createArtifact();
    await upload(`/api/artifacts/${artifact.id}/versions`, owner, "notes.md", "# Two");
    await call(`/api/artifacts/${artifact.id}/shares`, { method: "POST", user: owner, body: JSON.stringify({ email: "a@b.co" }) });
    expect((await call(`/api/artifacts/${artifact.id}`, { method: "DELETE", user: owner })).status).toBe(204);
    for (const table of ["artifacts", "versions", "shares"]) {
      const column = table === "artifacts" ? "id" : "artifact_id";
      const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).bind(artifact.id).first<{ n: number }>();
      expect(row!.n).toBe(0);
    }
    expect(await objectCount(`a/${artifact.id}/`)).toBe(0);
  });

  it("renames", async () => {
    const { owner, artifact } = await createArtifact();
    const renamed = await json(await call(`/api/artifacts/${artifact.id}`, { method: "PATCH", user: owner, body: JSON.stringify({ title: "New" }) }));
    expect(renamed.artifact.title).toBe("New");
  });
});

describe("access rules", () => {
  async function setup() {
    const { owner, artifact } = await createArtifact();
    await upload(`/api/artifacts/${artifact.id}/versions`, owner, "notes.md", "# Two");
    const shared = await signIn("friend@elsewhere.test");
    const stranger = await signIn("stranger@elsewhere.test");
    await call(`/api/artifacts/${artifact.id}/shares`, { method: "POST", user: owner, body: JSON.stringify({ email: "Friend@Elsewhere.test" }) });
    return { owner, shared, stranger, id: artifact.id as string };
  }

  it("lets a shared viewer read metadata, history and any version, and nothing else", async () => {
    const { shared, id } = await setup();
    const detail = await json(await call(`/api/artifacts/${id}`, { user: shared }));
    expect(detail.role).toBe("viewer");
    expect(detail.shares).toBeUndefined();
    expect(detail.artifact.publicSlug).toBeNull();
    expect((await json(await call(`/api/artifacts/${id}/versions`, { user: shared }))).versions).toHaveLength(2);
    expect((await call(`/api/artifacts/${id}/content-url?v=1`, { user: shared })).status).toBe(200);
    const listed = await json(await call("/api/artifacts?shared=1", { user: shared }));
    expect(listed.artifacts.map((a: { id: string }) => a.id)).toContain(id);

    const writes: [string, string, BodyInit?][] = [
      ["PATCH", `/api/artifacts/${id}`, JSON.stringify({ title: "x" })],
      ["DELETE", `/api/artifacts/${id}`],
      ["DELETE", `/api/artifacts/${id}/versions/1`],
      ["POST", `/api/artifacts/${id}/versions/1/restore`],
      ["PUT", `/api/artifacts/${id}/public`, JSON.stringify({ enabled: true })],
      ["POST", `/api/artifacts/${id}/shares`, JSON.stringify({ email: "x@y.co" })],
    ];
    for (const [method, path, body] of writes) {
      expect((await call(path, { method, user: shared, body })).status, `${method} ${path}`).toBe(404);
    }
  });

  it("hides everything from strangers and anonymous callers", async () => {
    const { stranger, id } = await setup();
    for (const user of [stranger, null]) {
      for (const path of [`/api/artifacts/${id}`, `/api/artifacts/${id}/versions`, `/api/artifacts/${id}/content-url`]) {
        const status = (await call(path, { user })).status;
        expect([401, 404], `${path} as ${user?.email ?? "anonymous"}`).toContain(status);
        if (user) expect(status).toBe(404);
      }
    }
  });

  it("serves a public link read-only without login, and stops when disabled", async () => {
    const { owner, id } = await setup();
    const { artifact } = await json(await call(`/api/artifacts/${id}/public`, { method: "PUT", user: owner, body: JSON.stringify({ enabled: true }) }));
    expect(artifact.publicUrl).toBe(`https://app.test/s/${artifact.publicSlug}`);
    const view = await json(await call(`/api/public/${artifact.publicSlug}`));
    expect(view.versions).toHaveLength(2);
    expect(view.artifact.publicSlug).toBeNull();
    expect((await call(`/api/public/${artifact.publicSlug}/content-url?v=1`)).status).toBe(200);

    await call(`/api/artifacts/${id}/public`, { method: "PUT", user: owner, body: JSON.stringify({ enabled: false }) });
    expect((await call(`/api/public/${artifact.publicSlug}`)).status).toBe(404);
  });

  it("removes an email share whose address contains a percent sign", async () => {
    const { owner, id } = await setup();
    await call(`/api/artifacts/${id}/shares`, { method: "POST", user: owner, body: JSON.stringify({ email: "a%41@b.co" }) });
    const { shares } = await json(
      await call(`/api/artifacts/${id}/shares/${encodeURIComponent("a%41@b.co")}`, { method: "DELETE", user: owner }),
    );
    expect(shares).toEqual(["friend@elsewhere.test"]);
  });

  it("removes an email share", async () => {
    const { owner, shared, id } = await setup();
    const { shares } = await json(
      await call(`/api/artifacts/${id}/shares/${encodeURIComponent("friend@elsewhere.test")}`, { method: "DELETE", user: owner }),
    );
    expect(shares).toEqual([]);
    expect((await call(`/api/artifacts/${id}`, { user: shared })).status).toBe(404);
  });

  it("does not let a shared non-uploader create artifacts", async () => {
    const { shared } = await setup();
    expect((await upload("/api/artifacts", shared, "a.md", SAMPLES.md)).status).toBe(403);
  });
});
