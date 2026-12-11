import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { canUpload } from "../auth/allowlist";
import { getVersion, loadForActor } from "../artifacts/model";
import { usageSummary } from "../artifacts/quota";
import type { Env, User } from "../env";
import { callArtifactApi, loadUser } from "./internal-api";
import { createUploadUrl, UPLOAD_URL_TTL_SECONDS } from "./uploads";

/** Inline publishing keeps tool calls small; anything larger goes through create_upload_url. */
const INLINE_LIMIT_BYTES = 5 * 1024 * 1024;
const READ_LIMIT_BYTES = 1024 * 1024;
const TEXT_FORMATS = new Set(["md", "html", "txt", "svg"]);

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const text = (value: unknown, isError = false): ToolResult => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

async function fromResponse(response: Response): Promise<ToolResult> {
  if (response.status === 204) return text({ ok: true });
  const body = await response.json().catch(() => ({ error: { message: `HTTP ${response.status}` } }));
  return text(body, !response.ok);
}

async function errorAsResult(run: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HTTPException) return fromResponse(error.getResponse());
    throw error;
  }
}

function decodeContent(content: string, encoding: "utf8" | "base64"): Uint8Array {
  if (encoding === "utf8") return new TextEncoder().encode(content);
  const binary = atob(content.replace(/\s+/g, ""));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

const id = z.string().min(1).describe("Artifact id, as list_artifacts returns it");
const version = z.number().int().positive();

function buildServer(env: Env, ctx: ExecutionContext, user: User) {
  const api = (path: string, init?: RequestInit) => callArtifactApi(env, ctx, user, path, init).then(fromResponse);
  const json = (method: string, path: string, body: unknown) =>
    api(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const server = new McpServer({ name: "doc-vault", version: "1.0.0" });

  server.registerTool(
    "whoami",
    { description: "Show the signed-in vault user, whether they can publish, and their storage used and limit in bytes.", annotations: { readOnlyHint: true } },
    async () =>
      text({
        email: user.email,
        name: user.name,
        canUpload: canUpload(env.UPLOAD_ALLOWLIST, user.email),
        storage: await usageSummary(env, user.id),
      }),
  );

  server.registerTool(
    "list_artifacts",
    {
      description: "List your artifacts, or those other people shared with you.",
      inputSchema: z.object({ shared: z.boolean().optional().describe("true: list artifacts shared with you") }),
      annotations: { readOnlyHint: true },
    },
    async ({ shared }) => api(shared ? "?shared=1" : ""),
  );

  server.registerTool(
    "get_artifact",
    {
      description: "Show one artifact: metadata, sharing, current version and every version.",
      inputSchema: z.object({ id }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const detail = await callArtifactApi(env, ctx, user, `/${encodeURIComponent(id)}`);
      if (!detail.ok) return fromResponse(detail);
      const versions = await callArtifactApi(env, ctx, user, `/${encodeURIComponent(id)}/versions`);
      if (!versions.ok) return fromResponse(versions);
      return text({ ...(await detail.json<object>()), ...(await versions.json<object>()) });
    },
  );

  server.registerTool(
    "read_artifact",
    {
      description: "Return the text of a md, html, txt or svg version (up to 1 MB). Other formats: use get_content_url.",
      inputSchema: z.object({ id, version: version.optional().describe("Version number; default: current") }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      errorAsResult(async () => {
        const { row } = await loadForActor(env, args.id, user);
        const v = await getVersion(env, row.id, args.version ?? row.current_number);
        if (!TEXT_FORMATS.has(v.format)) return text(`Version ${v.number} is ${v.format}; use get_content_url to open it.`, true);
        if (v.size > READ_LIMIT_BYTES) return text(`Version ${v.number} is ${v.size} bytes; use get_content_url.`, true);
        const object = await env.FILES.get(v.r2_key);
        if (!object) return text("The stored file is missing.", true);
        return text(await object.text());
      }),
  );

  server.registerTool(
    "publish",
    {
      description:
        "Publish a file up to 5 MB as a new artifact, or as a new version of `id`. Pass text as utf8 or a small binary as base64. For larger files use create_upload_url. Accepted: epub, pdf, html, md, txt, png, jpg, gif, webp, svg.",
      inputSchema: z.object({
        filename: z.string().min(1).describe("File name with extension, e.g. notes.md"),
        content: z.string().describe("File content"),
        encoding: z.enum(["utf8", "base64"]).default("utf8"),
        title: z.string().optional().describe("Title for a new artifact; default: the file name"),
        note: z.string().optional().describe("Version note"),
        id: z.string().optional().describe("Existing artifact id to add a version to"),
      }),
    },
    async (args) => {
      let bytes: Uint8Array;
      try {
        bytes = decodeContent(args.content, args.encoding);
      } catch {
        return text("content is not valid base64", true);
      }
      if (bytes.byteLength > INLINE_LIMIT_BYTES) return text("The file is over 5 MB; use create_upload_url.", true);
      const headers = new Headers({
        "x-filename": encodeURIComponent(args.filename),
        "content-length": String(bytes.byteLength),
      });
      if (args.title) headers.set("x-title", encodeURIComponent(args.title));
      if (args.note) headers.set("x-note", encodeURIComponent(args.note));
      const path = args.id ? `/${encodeURIComponent(args.id)}/versions` : "";
      return api(path, { method: "POST", headers, body: bytes });
    },
  );

  server.registerTool(
    "create_upload_url",
    {
      description: `Get a one-file upload URL valid for ${UPLOAD_URL_TTL_SECONDS / 60} minutes, for files of any size up to the vault limit. Upload with the returned curl command (replace FILE with the local path); the response is the published artifact.`,
      inputSchema: z.object({
        filename: z.string().min(1).describe("File name with extension, e.g. book.epub"),
        title: z.string().optional(),
        note: z.string().optional(),
        id: z.string().optional().describe("Existing artifact id to add a version to"),
      }),
    },
    async (args) => {
      if (!canUpload(env.UPLOAD_ALLOWLIST, user.email)) return text({ error: { code: "not_uploader", message: "Your account cannot upload" } }, true);
      const { url, expiresAt } = await createUploadUrl(env, {
        userId: user.id,
        filename: args.filename,
        artifactId: args.id,
        title: args.title,
        note: args.note,
      });
      return text({ url, method: "PUT", expiresAt, curl: `curl -fsS -X PUT --data-binary @FILE '${url}'` });
    },
  );

  server.registerTool(
    "get_content_url",
    {
      description: "Get a signed link (valid 1 hour) to view or download a version.",
      inputSchema: z.object({ id, version: version.optional(), download: z.boolean().optional() }),
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const query = new URLSearchParams();
      if (args.version) query.set("v", String(args.version));
      if (args.download) query.set("download", "1");
      return api(`/${encodeURIComponent(args.id)}/content-url?${query}`);
    },
  );

  server.registerTool(
    "rename_artifact",
    { description: "Change an artifact's title.", inputSchema: z.object({ id, title: z.string().min(1) }) },
    async (args) => json("PATCH", `/${encodeURIComponent(args.id)}`, { title: args.title }),
  );

  server.registerTool(
    "restore_version",
    { description: "Make an old version current by copying it as a new version.", inputSchema: z.object({ id, version }) },
    async (args) => api(`/${encodeURIComponent(args.id)}/versions/${args.version}/restore`, { method: "POST" }),
  );

  server.registerTool(
    "delete_artifact",
    {
      description: "Permanently delete an artifact with all its versions, or only one version. Cannot be undone.",
      inputSchema: z.object({ id, version: version.optional().describe("Delete only this version") }),
      annotations: { destructiveHint: true },
    },
    async (args) =>
      api(`/${encodeURIComponent(args.id)}${args.version ? `/versions/${args.version}` : ""}`, { method: "DELETE" }),
  );

  server.registerTool(
    "set_public_link",
    {
      description: "Turn the public read-only link on or off. Anyone with the link can view every version.",
      inputSchema: z.object({ id, enabled: z.boolean() }),
    },
    async (args) => json("PUT", `/${encodeURIComponent(args.id)}/public`, { enabled: args.enabled }),
  );

  server.registerTool(
    "share",
    {
      description: "Let a Google account read an artifact, or stop sharing it with them.",
      inputSchema: z.object({ id, email: z.string().email(), remove: z.boolean().optional() }),
    },
    async (args) =>
      args.remove
        ? api(`/${encodeURIComponent(args.id)}/shares/${encodeURIComponent(args.email)}`, { method: "DELETE" })
        : json("POST", `/${encodeURIComponent(args.id)}/shares`, { email: args.email }),
  );

  return server;
}

/** The MCP endpoint behind OAuth: `ctx.props` holds what the consent page stored. */
export const mcpApiHandler: Required<Pick<ExportedHandler<Env>, "fetch">> = {
  async fetch(request, env, ctx) {
    const userId = (ctx.props as { userId?: string } | undefined)?.userId;
    const user = userId ? await loadUser(env, userId) : null;
    if (!user) return Response.json({ error: "invalid_token" }, { status: 401 });
    return createMcpHandler(() => buildServer(env, ctx, user), { route: "/mcp" })(request, env, ctx);
  },
};
