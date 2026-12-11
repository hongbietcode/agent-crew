import { describe, expect, it } from "vitest";
import { SAMPLES, call, json, signIn, upload } from "./helpers";

async function publish(filename: string, body: string) {
  const owner = await signIn("owner@example.com");
  const { artifact } = await json(await upload("/api/artifacts", owner, filename, body));
  const urls = await json(await call(`/api/artifacts/${artifact.id}/content-url`, { user: owner }));
  return { owner, artifact, urls };
}

describe("signed content URLs", () => {
  it("serves md through the viewer page and raw separately, on the content origin", async () => {
    const { urls } = await publish("notes.md", SAMPLES.md);
    expect(urls.url).toMatch(/^https:\/\/content\.test\/view\//);
    expect(urls.rawUrl).toMatch(/^https:\/\/content\.test\/raw\//);
    const raw = await call(urls.rawUrl);
    expect(raw.status).toBe(200);
    expect(raw.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await raw.text()).toBe(SAMPLES.md);
  });

  it("rejects a tampered signature, another version id, and an expired URL", async () => {
    const { urls } = await publish("notes.md", SAMPLES.md);
    const url = new URL(urls.rawUrl);
    const tampered = new URL(url);
    tampered.searchParams.set("sig", url.searchParams.get("sig")!.replace(/^./, (c) => (c === "A" ? "B" : "A")));
    expect((await call(tampered.toString())).status).toBe(404);

    const other = await publish("other.md", "# other");
    const otherId = new URL(other.urls.rawUrl).pathname.split("/")[2];
    const swapped = new URL(url);
    swapped.pathname = `/raw/${otherId}/other.md`;
    expect((await call(swapped.toString())).status).toBe(404);

    const expired = new URL(url);
    expired.searchParams.set("exp", String(Math.floor(Date.now() / 1000) - 10));
    expect((await call(expired.toString())).status).toBe(404);

    const viewForPdf = new URL(url);
    viewForPdf.pathname = viewForPdf.pathname.replace("/raw/", "/view/");
    viewForPdf.searchParams.set("sig", "x");
    expect((await call(viewForPdf.toString())).status).toBe(404);
  });

  it("sandboxes html without allow-same-origin and never sets cookies", async () => {
    const { owner, urls } = await publish("page.html", SAMPLES.html);
    expect(urls.url).toBe(urls.rawUrl);
    const response = await call(urls.url, { user: owner });
    const csp = response.headers.get("content-security-policy")!;
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).toContain("frame-ancestors https://app.test");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });

  it("serves pdf without sandbox so browsers can render it", async () => {
    const { urls } = await publish("doc.pdf", SAMPLES.pdf);
    const response = await call(urls.url);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-security-policy")).toBe("frame-ancestors https://app.test");
    expect(response.headers.get("content-disposition")).toMatch(/^inline;/);
  });

  it("marks downloads as attachments with a UTF-8 filename", async () => {
    const { owner, artifact } = await publish("tài liệu.md", SAMPLES.md);
    const { url } = await json(await call(`/api/artifacts/${artifact.id}/content-url?download=1`, { user: owner }));
    const response = await call(url);
    expect(response.headers.get("content-disposition")).toContain("attachment;");
    expect(response.headers.get("content-disposition")).toContain(`filename*=UTF-8''${encodeURIComponent("tài liệu.md")}`);
  });

  it("does not serve raw content on the app host", async () => {
    const { urls } = await publish("notes.md", SAMPLES.md);
    const onApp = new URL(urls.rawUrl);
    onApp.host = "app.test";
    const response = await call(onApp.toString());
    expect(await response.text()).not.toBe(SAMPLES.md);
  });
});
