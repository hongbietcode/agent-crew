import { Hono } from "hono";
import { requireUploader, requireUser } from "../auth/middleware";
import { contentUrls } from "../content/sign";
import type { AppContext, Env, User } from "../env";
import { apiError, newId, notFound, now, randomToken } from "../util";
import {
  ARTIFACT_SELECT,
  type ArtifactRow,
  getArtifactRow,
  getVersion,
  listVersions,
  loadBySlug,
  loadForActor,
  serializeArtifact,
  serializeVersion,
} from "./model";
import { assertQuota } from "./quota";
import { copyObject, decodeHeader, deleteObjects, storeUpload, type StoredFile } from "./storage";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const objectKey = (artifactId: string, versionId: string) => `a/${artifactId}/v/${versionId}`;

function maxBytes(env: Env) {
  return Number(env.MAX_UPLOAD_BYTES) || 100 * 1024 * 1024;
}

/** storeUpload enforces that the body matches Content-Length, so the quota can trust it. */
const declaredLength = (req: Request) => Number(req.headers.get("content-length")) || 0;

function versionNumber(value: string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw notFound();
  return n;
}

async function ownerOnly(env: Env, id: string, user: User | null) {
  const { row, role } = await loadForActor(env, id, requireUser(user));
  // Viewers get the same 404 as strangers for anything that changes the artifact.
  if (role !== "owner") throw notFound();
  return { row, user: requireUploader(user, env.UPLOAD_ALLOWLIST) };
}

async function respondWithArtifact(env: Env, id: string, versionId: string, status: 200 | 201 = 201) {
  const row = (await getArtifactRow(env, id))!;
  const versions = await listVersions(env, id);
  const version = versions.find((v) => v.id === versionId)!;
  return Response.json({ artifact: serializeArtifact(env, row, "owner"), version: serializeVersion(version) }, { status });
}

/**
 * Adds a version row whose number is one above the current maximum, and makes it current.
 * The UNIQUE(artifact_id, number) constraint turns a concurrent insert into an error.
 */
async function insertVersion(env: Env, artifactId: string, versionId: string, file: StoredFile, key: string, note: string, userId: string) {
  const t = now();
  const statements = () => [
    env.DB.prepare(
      `INSERT INTO versions (id, artifact_id, number, format, filename, mime, size, sha256, r2_key, note, created_by, created_at)
       SELECT ?, ?, COALESCE(MAX(number), 0) + 1, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM versions WHERE artifact_id = ?`,
    ).bind(versionId, artifactId, file.format, file.filename, file.mime, file.size, file.sha256, key, note, userId, t, artifactId),
    env.DB.prepare("UPDATE artifacts SET current_version_id = ?, updated_at = ? WHERE id = ?").bind(versionId, t, artifactId),
  ];
  try {
    await env.DB.batch(statements());
  } catch (error) {
    // A concurrent upload took the same number; the next MAX(number) is free.
    if (!String(error).includes("UNIQUE")) throw error;
    await env.DB.batch(statements());
  }
}

async function addVersion(env: Env, req: Request, row: ArtifactRow, user: User, note: string) {
  const versionId = newId();
  const key = objectKey(row.id, versionId);
  await assertQuota(env, user.id, declaredLength(req));
  const file = await storeUpload(req, env.FILES, key, maxBytes(env));
  try {
    await insertVersion(env, row.id, versionId, file, key, note, user.id);
  } catch (error) {
    await env.FILES.delete(key);
    throw error;
  }
  return versionId;
}

export const artifactRoutes = new Hono<AppContext>()
  .get("/", async (c) => {
    const user = requireUser(c.get("user"));
    const shared = c.req.query("shared") === "1";
    const statement = shared
      ? c.env.DB.prepare(
          `${ARTIFACT_SELECT} JOIN shares s ON s.artifact_id = a.id WHERE s.email = ? ORDER BY a.updated_at DESC`,
        ).bind(user.email.toLowerCase())
      : c.env.DB.prepare(`${ARTIFACT_SELECT} WHERE a.owner_id = ? ORDER BY a.updated_at DESC`).bind(user.id);
    const { results } = await statement.all<ArtifactRow>();
    return c.json({ artifacts: results.map((row) => serializeArtifact(c.env, row, shared ? "viewer" : "owner")) });
  })
  .post("/", async (c) => {
    const user = requireUploader(c.get("user"), c.env.UPLOAD_ALLOWLIST);
    // Decode metadata before storing, so a bad header cannot leave an orphaned object.
    const requestedTitle = decodeHeader(c.req.header("x-title")).trim().slice(0, 200);
    const note = decodeHeader(c.req.header("x-note")).trim().slice(0, 1000);
    const artifactId = newId();
    const versionId = newId();
    const key = objectKey(artifactId, versionId);
    await assertQuota(c.env, user.id, declaredLength(c.req.raw));
    const file = await storeUpload(c.req.raw, c.env.FILES, key, maxBytes(c.env));
    const title = requestedTitle || file.filename;
    const t = now();
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(
          "INSERT INTO artifacts (id, owner_id, title, current_version_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(artifactId, user.id, title, versionId, t, t),
        c.env.DB.prepare(
          `INSERT INTO versions (id, artifact_id, number, format, filename, mime, size, sha256, r2_key, note, created_by, created_at)
           VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(versionId, artifactId, file.format, file.filename, file.mime, file.size, file.sha256, key, note, user.id, t),
      ]);
    } catch (error) {
      await c.env.FILES.delete(key);
      throw error;
    }
    return respondWithArtifact(c.env, artifactId, versionId);
  })
  .get("/:id", async (c) => {
    const { row, role } = await loadForActor(c.env, c.req.param("id"), c.get("user"));
    const versions = await listVersions(c.env, row.id);
    const current = versions.find((v) => v.id === row.current_version_id)!;
    const body: Record<string, unknown> = {
      artifact: serializeArtifact(c.env, row, role),
      currentVersion: serializeVersion(current),
      role,
    };
    if (role === "owner") {
      const { results } = await c.env.DB.prepare("SELECT email FROM shares WHERE artifact_id = ? ORDER BY email")
        .bind(row.id)
        .all<{ email: string }>();
      body.shares = results.map((r) => r.email);
    }
    return c.json(body);
  })
  .patch("/:id", async (c) => {
    const { row } = await ownerOnly(c.env, c.req.param("id"), c.get("user"));
    const body = await c.req.json<{ title?: unknown }>().catch(() => ({}) as { title?: unknown });
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 200) : "";
    if (!title) throw apiError(400, "bad_title", "Title must be a non-empty string");
    await c.env.DB.prepare("UPDATE artifacts SET title = ?, updated_at = ? WHERE id = ?").bind(title, now(), row.id).run();
    return c.json({ artifact: serializeArtifact(c.env, (await getArtifactRow(c.env, row.id))!, "owner") });
  })
  .delete("/:id", async (c) => {
    const { row } = await ownerOnly(c.env, c.req.param("id"), c.get("user"));
    const keys = (await listVersions(c.env, row.id)).map((v) => v.r2_key);
    // Rows first: an orphaned object is harmless, a live row without its object is not.
    await c.env.DB.prepare("DELETE FROM artifacts WHERE id = ?").bind(row.id).run();
    await deleteObjects(c.env.FILES, keys);
    return c.body(null, 204);
  })
  .get("/:id/versions", async (c) => {
    const { row } = await loadForActor(c.env, c.req.param("id"), c.get("user"));
    return c.json({ versions: (await listVersions(c.env, row.id)).map(serializeVersion) });
  })
  .post("/:id/versions", async (c) => {
    const { row, user } = await ownerOnly(c.env, c.req.param("id"), c.get("user"));
    const note = decodeHeader(c.req.header("x-note")).trim().slice(0, 1000);
    const versionId = await addVersion(c.env, c.req.raw, row, user, note);
    return respondWithArtifact(c.env, row.id, versionId);
  })
  .post("/:id/versions/:n/restore", async (c) => {
    const { row, user } = await ownerOnly(c.env, c.req.param("id"), c.get("user"));
    const source = await getVersion(c.env, row.id, versionNumber(c.req.param("n")));
    const versionId = newId();
    const key = objectKey(row.id, versionId);
    await assertQuota(c.env, user.id, source.size);
    await copyObject(c.env.FILES, source.r2_key, key);
    try {
      await insertVersion(c.env, row.id, versionId, source, key, `Restored from version ${source.number}`, user.id);
    } catch (error) {
      await c.env.FILES.delete(key);
      throw error;
    }
    return respondWithArtifact(c.env, row.id, versionId);
  })
  .delete("/:id/versions/:n", async (c) => {
    const { row } = await ownerOnly(c.env, c.req.param("id"), c.get("user"));
    const target = await getVersion(c.env, row.id, versionNumber(c.req.param("n")));
    // Both guards live in SQL inside one transaction, so concurrent deletes cannot remove
    // the last version or leave the current pointer on a deleted row.
    const [deleted] = await c.env.DB.batch([
      c.env.DB.prepare(
        "DELETE FROM versions WHERE id = ? AND (SELECT COUNT(*) FROM versions WHERE artifact_id = ?) > 1",
      ).bind(target.id, row.id),
      c.env.DB.prepare(
        `UPDATE artifacts SET updated_at = ?, current_version_id =
           (SELECT id FROM versions WHERE artifact_id = ? ORDER BY number DESC LIMIT 1)
         WHERE id = ? AND current_version_id NOT IN (SELECT id FROM versions WHERE artifact_id = ?)`,
      ).bind(now(), row.id, row.id, row.id),
    ]);
    if (deleted.meta.changes === 0) {
      throw apiError(409, "last_version", "This is the only version; delete the artifact instead");
    }
    await c.env.FILES.delete(target.r2_key);
    return c.body(null, 204);
  })
  .put("/:id/public", async (c) => {
    const { row } = await ownerOnly(c.env, c.req.param("id"), c.get("user"));
    const body = await c.req.json<{ enabled?: unknown }>().catch(() => ({}) as { enabled?: unknown });
    if (typeof body.enabled !== "boolean") throw apiError(400, "bad_body", "Body must be {\"enabled\": boolean}");
    const slug = body.enabled ? (row.public_slug ?? randomToken(16)) : null;
    await c.env.DB.prepare("UPDATE artifacts SET public_slug = ? WHERE id = ?").bind(slug, row.id).run();
    return c.json({ artifact: serializeArtifact(c.env, (await getArtifactRow(c.env, row.id))!, "owner") });
  })
  .post("/:id/shares", async (c) => {
    const { row } = await ownerOnly(c.env, c.req.param("id"), c.get("user"));
    const body = await c.req.json<{ email?: unknown }>().catch(() => ({}) as { email?: unknown });
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!EMAIL_PATTERN.test(email)) throw apiError(400, "bad_email", "A valid email is required");
    await c.env.DB.prepare("INSERT OR IGNORE INTO shares (artifact_id, email, created_at) VALUES (?, ?, ?)")
      .bind(row.id, email, now())
      .run();
    return c.json({ shares: await shareList(c.env, row.id) });
  })
  .delete("/:id/shares/:email", async (c) => {
    const { row } = await ownerOnly(c.env, c.req.param("id"), c.get("user"));
    const email = c.req.param("email").trim().toLowerCase();
    await c.env.DB.prepare("DELETE FROM shares WHERE artifact_id = ? AND email = ?").bind(row.id, email).run();
    return c.json({ shares: await shareList(c.env, row.id) });
  })
  .get("/:id/content-url", async (c) => {
    const { row } = await loadForActor(c.env, c.req.param("id"), c.get("user"));
    return c.json(await versionContentUrl(c.env, row, c.req.query("v"), c.req.query("download") === "1"));
  });

async function shareList(env: Env, artifactId: string) {
  const { results } = await env.DB.prepare("SELECT email FROM shares WHERE artifact_id = ? ORDER BY email")
    .bind(artifactId)
    .all<{ email: string }>();
  return results.map((r) => r.email);
}

async function versionContentUrl(env: Env, row: ArtifactRow, v: string | undefined, download: boolean) {
  const version = await getVersion(env, row.id, v ? versionNumber(v) : row.current_number);
  return contentUrls(env, version, download);
}

/** Read-only access through a public link: metadata, version history and content URLs. */
export const publicRoutes = new Hono<AppContext>()
  .get("/:slug", async (c) => {
    const row = await loadBySlug(c.env, c.req.param("slug"));
    const versions = await listVersions(c.env, row.id);
    return c.json({ artifact: serializeArtifact(c.env, row, "viewer"), versions: versions.map(serializeVersion) });
  })
  .get("/:slug/content-url", async (c) => {
    const row = await loadBySlug(c.env, c.req.param("slug"));
    return c.json(await versionContentUrl(c.env, row, c.req.query("v"), c.req.query("download") === "1"));
  });
