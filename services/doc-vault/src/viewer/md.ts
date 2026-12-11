import DOMPurify from "dompurify";
import { marked } from "marked";
import { rawUrl, showError } from "./raw-url";

async function render() {
  const response = await fetch(rawUrl());
  if (!response.ok) return showError("This link has expired. Reload the page.");
  const html = await marked.parse(await response.text(), { gfm: true });
  const doc = document.getElementById("doc")!;
  doc.innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
  for (const link of doc.querySelectorAll("a[href]")) {
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  }
}

render().catch(() => showError("Could not render this document."));
