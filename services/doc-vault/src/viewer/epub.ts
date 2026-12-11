import ePub from "epubjs";
import { rawUrl, showError } from "./raw-url";

async function open() {
  const response = await fetch(rawUrl());
  if (!response.ok) return showError("This link has expired. Reload the page.");
  const book = ePub(await response.arrayBuffer());
  // Scripts inside the EPUB stay disabled: chapters render in iframes without allow-scripts.
  const rendition = book.renderTo("book", { width: "100%", height: "100%", allowScriptedContent: false });
  await rendition.display();
  const where = document.getElementById("where")!;
  rendition.on("relocated", (location: { start: { displayed: { page: number; total: number } } }) => {
    where.textContent = `${location.start.displayed.page} / ${location.start.displayed.total}`;
  });
  document.getElementById("prev")!.addEventListener("click", () => rendition.prev());
  document.getElementById("next")!.addEventListener("click", () => rendition.next());
  document.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") rendition.prev();
    if (event.key === "ArrowRight") rendition.next();
  });
}

open().catch(() => showError("Could not open this book."));
