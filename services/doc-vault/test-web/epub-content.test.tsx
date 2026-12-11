import { afterEach, expect, it } from "vitest";
import { chapterContent } from "../src/viewer/epub-content";

afterEach(() => { document.body.replaceChildren(); });

it("preserves chapter text, formatting, images and internal anchors", () => {
  const chapter = chapterContent('<html lang="vi"><body class="calibre"><h1 id="chapter">Chương một</h1><p>Read <em>this</em> book.</p><img src="blob:https://content.test/cover" alt="Cover"><a href="#chapter">Return</a></body></html>');
  expect(chapter.className).toBe("calibre");
  expect(chapter.lang).toBe("vi");
  expect(chapter.querySelector("h1")?.textContent).toBe("Chương một");
  expect(chapter.querySelector("em")?.textContent).toBe("this");
  expect(chapter.querySelector("img")?.getAttribute("src")).toBe("blob:https://content.test/cover");
  expect(chapter.querySelector("a")?.getAttribute("href")).toBe("#chapter");
});

it("removes active content and dangerous URLs before rendering a chapter", () => {
  const chapter = chapterContent('<body><script>window.executed = true</script><iframe src="https://example.com"></iframe><form><input name="token"><button>Send</button></form><img src="x" onerror="window.executed=true"><a href="javascript:alert(1)">Unsafe</a><p>Still readable.</p></body>');
  expect(chapter.querySelector("script, iframe, form, input, button")).toBeNull();
  expect(chapter.querySelector("img")?.hasAttribute("onerror")).toBe(false);
  expect(chapter.querySelector("a")?.hasAttribute("href")).toBe(false);
  expect(chapter.textContent).toContain("Still readable.");
});

it("keeps external links isolated and book IDs out of the reader controls", () => {
  const control = document.createElement("button");
  control.id = "next";
  const host = document.createElement("div");
  document.body.append(control, host);
  const shadow = host.attachShadow({ mode: "open" });
  const chapter = chapterContent('<body><div id="next">A book heading</div><a href="https://example.com/notes">Notes</a></body>');
  shadow.append(chapter);
  expect(document.getElementById("next")).toBe(control);
  expect(shadow.querySelector("#next")?.textContent).toBe("A book heading");
  const link = chapter.querySelector("a")!;
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
});
