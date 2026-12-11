import DOMPurify from "dompurify";

/** Sanitize before attaching chapter HTML to the trusted reader's shadow tree. */
export function chapterContent(html: string): HTMLDivElement {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const chapter = document.createElement("div");
  chapter.className = parsed.body.className;
  chapter.lang = parsed.body.lang || parsed.documentElement.lang;
  chapter.innerHTML = DOMPurify.sanitize(parsed.body.innerHTML, {
    USE_PROFILES: { html: true, svg: true },
    // EPUB.js replaces archived images with object URLs; keep those alongside
    // DOMPurify's usual safe protocols while still rejecting script URLs.
    ALLOWED_URI_REGEXP: /^(?:(?:https?|ftp|ftps|mailto|tel|callto|sms|cid|xmpp|blob):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
    FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "input", "button", "select", "textarea", "base", "meta", "link", "style"],
  });
  for (const anchor of chapter.querySelectorAll("a[href]")) {
    anchor.setAttribute("target", "_blank");
    anchor.setAttribute("rel", "noopener noreferrer");
  }
  return chapter;
}
