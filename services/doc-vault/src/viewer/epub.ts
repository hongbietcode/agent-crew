import ePub from "epubjs";
import { chapterContent } from "./epub-content";
import { rawUrl, showError } from "./raw-url";

async function open() {
  const host = document.getElementById("book")!;
  const previous = document.getElementById("prev") as HTMLButtonElement;
  const next = document.getElementById("next") as HTMLButtonElement;
  const where = document.getElementById("where")!;
  previous.disabled = next.disabled = true;
  where.textContent = "Opening book…";

  const response = await fetch(rawUrl());
  if (!response.ok) return showError("This link has expired. Reload the page.");
  const book = ePub(await response.arrayBuffer());
  await book.opened;
  const sections: Array<ReturnType<typeof book.section>> = [];
  book.spine.each((section: ReturnType<typeof book.section>) => sections.push(section));
  if (!sections.length) throw new Error("This book has no readable chapters.");

  // EPUB.js's nested iframe renderer cannot read contentDocument inside an opaque
  // sandbox. Keep that sandbox and render sanitized chapters in a shadow tree.
  const shadow = host.attachShadow({ mode: "open" });
  const baseStyle = document.createElement("style");
  baseStyle.textContent = `
    :host { display: block; height: 100%; min-height: 0; color: var(--reader-ink); }
    * { box-sizing: border-box; }
    .viewport { height: 100%; width: 100%; padding: 32px; overflow: hidden; }
    .pages { height: 100%; width: 100%; column-fill: auto; column-width: var(--column-width); column-gap: 64px; overflow-wrap: anywhere; line-height: 1.8; font-size: 1.0625rem; }
    .pages > div > :first-child { margin-top: 0; }
    .pages h1, .pages h2, .pages h3 { line-height: 1.3; break-after: avoid; }
    .pages p { orphans: 2; widows: 2; }
    .pages img, .pages svg, .pages video { max-width: 100%; max-height: 100%; object-fit: contain; break-inside: avoid; }
    .pages pre, .pages table { max-width: 100%; overflow: auto; }
    .pages a { color: var(--reader-accent); text-underline-offset: .2em; }
    :focus-visible { outline: 2px solid var(--reader-accent); outline-offset: 3px; }
    @media (max-width: 540px) { .viewport { padding: 24px; } .pages { column-gap: 48px; font-size: 1rem; } }
    @media (prefers-color-scheme: dark) {
      .pages, .pages :where(div, section, article, p, span, li, h1, h2, h3, h4, h5, h6, blockquote, td, th) { color: var(--reader-ink) !important; background-color: transparent !important; }
      .pages a { color: var(--reader-accent) !important; }
    }
  `;
  const publisherStyle = document.createElement("style");
  const viewport = document.createElement("div");
  viewport.className = "viewport";
  const pages = document.createElement("div");
  pages.className = "pages";
  viewport.append(pages);
  shadow.append(publisherStyle, baseStyle, viewport);
  host.setAttribute("role", "document");
  host.setAttribute("aria-label", "Book content");
  host.tabIndex = 0;

  let chapterIndex = Math.max(0, sections.findIndex((section) => section.linear));
  let page = 0;
  let pageCount = 1;
  let stride = 1;
  let busy = false;
  let disposed = false;

  function update() {
    pages.style.transform = `translateX(${-page * stride}px)`;
    previous.disabled = busy || (chapterIndex === 0 && page === 0);
    next.disabled = busy || (chapterIndex === sections.length - 1 && page === pageCount - 1);
    where.textContent = busy ? "Opening chapter…" : `Chapter ${chapterIndex + 1} / ${sections.length} · Page ${page + 1} / ${pageCount}`;
  }

  function layout() {
    const padding = parseFloat(getComputedStyle(viewport).paddingLeft);
    stride = Math.max(1, viewport.clientWidth);
    pages.style.setProperty("--column-width", `${Math.max(1, stride - padding * 2)}px`);
    pageCount = Math.max(1, Math.ceil((pages.scrollWidth + padding * 2 - 1) / stride));
    page = Math.min(page, pageCount - 1);
    update();
  }

  function goToAnchor(fragment: string) {
    if (!fragment) return;
    let id: string;
    try { id = decodeURIComponent(fragment); } catch { return; }
    const target = pages.querySelector<HTMLElement>(`#${CSS.escape(id)}, [name="${CSS.escape(id)}"]`);
    if (!target) return;
    const offset = target.getBoundingClientRect().left - pages.getBoundingClientRect().left;
    page = Math.min(pageCount - 1, Math.max(0, Math.floor(offset / stride)));
    update();
  }

  async function display(index: number, lastPage = false, fragment = "") {
    if (busy || disposed) return;
    busy = true;
    host.setAttribute("aria-busy", "true");
    update();
    try {
      const section = sections[index];
      const html = await section.render(book.load.bind(book));
      const styles = await Promise.all(Array.from(section.document.querySelectorAll('link[rel="stylesheet"]')).map(async (link) => {
        const href = link.getAttribute("href");
        if (!href) return "";
        const url = new URL(href, new URL(section.url, "https://epub.invalid"));
        if (url.origin !== "https://epub.invalid") return "";
        try {
          const css = await book.archive.getText(url.pathname);
          return book.resources.substitute(css, url.pathname);
        } catch { return ""; }
      }));
      if (disposed) return;
      publisherStyle.textContent = styles.join("\n") + Array.from(section.document.querySelectorAll("style"), (style) => style.textContent).join("\n");
      pages.replaceChildren(chapterContent(html));
      chapterIndex = index;
      page = 0;
      await Promise.all(Array.from(pages.querySelectorAll("img"), (image) => image.decode().catch(() => {})));
      await document.fonts.ready;
      layout();
      if (lastPage) page = pageCount - 1;
      goToAnchor(fragment);
    } finally {
      busy = false;
      host.removeAttribute("aria-busy");
      if (!disposed) update();
    }
  }

  async function turn(direction: number) {
    if (busy || disposed) return;
    const target = page + direction;
    if (target >= 0 && target < pageCount) {
      page = target;
      update();
    } else if (chapterIndex + direction >= 0 && chapterIndex + direction < sections.length) {
      await display(chapterIndex + direction, direction < 0);
    }
  }
  const navigate = (direction: number) => void turn(direction).catch(() => showError("Could not open this chapter. Reload the page to try again."));
  previous.addEventListener("click", () => navigate(-1));
  next.addEventListener("click", () => navigate(1));
  document.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      navigate(event.key === "ArrowLeft" ? -1 : 1);
    }
  });
  shadow.addEventListener("click", (event) => {
    const anchor = event.composedPath().find((element) => element instanceof HTMLAnchorElement) as HTMLAnchorElement | undefined;
    const href = anchor?.getAttribute("href");
    if (!href) return;
    const target = new URL(href, new URL(sections[chapterIndex].url, "https://epub.invalid"));
    if (target.origin !== "https://epub.invalid") return;
    event.preventDefault();
    const index = sections.findIndex((section) => new URL(section.url, "https://epub.invalid").pathname === target.pathname);
    if (index < 0) return;
    if (index === chapterIndex) goToAnchor(target.hash.slice(1));
    else void display(index, false, target.hash.slice(1)).catch(() => showError("Could not open this chapter. Reload the page to try again."));
  });

  await display(chapterIndex);
  const reflow = () => { if (!busy && !disposed) layout(); };
  const resize = new ResizeObserver(reflow);
  resize.observe(viewport);
  document.fonts.addEventListener("loadingdone", reflow);
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    disposed = true;
    resize.disconnect();
    document.fonts.removeEventListener("loadingdone", reflow);
    book.destroy();
  });
}

open().catch(() => showError("Could not open this book. The file may be damaged or unsupported."));
