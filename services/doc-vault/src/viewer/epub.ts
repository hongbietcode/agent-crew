import ePub from "epubjs";
import readerStyles from "./epub-reader.css?inline";
import { defaultPreferences, fontFamilies, isReaderPreferences, lineSpacings, preferencesMessage } from "./reader-preferences";
import { chapterContent } from "./epub-content";
import { rawUrl, showError } from "./raw-url";

async function open() {
  const host = document.getElementById("book")!;
  const previous = document.getElementById("prev") as HTMLButtonElement;
  const next = document.getElementById("next") as HTMLButtonElement;
  const where = document.getElementById("where")!;
  previous.disabled = next.disabled = true;
  where.textContent = "Opening book…";

  const chapters = document.getElementById("chapters") as HTMLSelectElement;
  let preferences = defaultPreferences;
  function applyPreferences() {
    host.style.setProperty("--book-font", fontFamilies[preferences.font]);
    host.style.setProperty("--book-size", `${preferences.size}px`);
    host.style.setProperty("--book-leading", String(lineSpacings[preferences.spacing]));
  }
  window.addEventListener("message", event => {
    if (event.source !== window.parent || event.data?.type !== preferencesMessage || !isReaderPreferences(event.data.preferences)) return;
    const limit = host.scrollHeight - host.clientHeight;
    const position = limit > 0 ? host.scrollTop / limit : 0;
    preferences = event.data.preferences;
    applyPreferences();
    host.scrollTop = position * Math.max(0, host.scrollHeight - host.clientHeight);
  });
  applyPreferences();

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
  baseStyle.textContent = readerStyles;
  const publisherStyle = document.createElement("style");
  const pages = document.createElement("div");
  pages.className = "pages";
  shadow.append(publisherStyle, baseStyle, pages);

  let chapterIndex = Math.max(0, sections.findIndex((section) => section.linear));
  let busy = false;
  let disposed = false;

  // Use the actual scrolling surface. Unbreakable figures can exceed a screen;
  // overlapping turns keep captions and lines at the page boundary reachable.
  const pageStep = () => Math.max(1, host.clientHeight - Math.ceil(preferences.size * lineSpacings[preferences.spacing]) * 2);
  const end = () => Math.max(0, host.scrollHeight - host.clientHeight);
  function update() {
    const step = pageStep();
    const limit = end();
    const atEnd = host.scrollTop >= limit - 1;
    const count = Math.ceil(limit / step) + 1;
    const page = atEnd ? count : Math.floor((host.scrollTop + 1) / step) + 1;
    previous.disabled = busy || (chapterIndex === 0 && host.scrollTop <= 1);
    next.disabled = busy || (chapterIndex === sections.length - 1 && atEnd);
    chapters.disabled = busy;
    chapters.value = String(chapterIndex);
    document.documentElement.style.setProperty("--chapter-progress", `${(page / count) * 100}%`);
    const text = busy ? "Opening chapter…" : `Page ${page} of ${count}`;
    if (where.textContent !== text) where.textContent = text;
  }

  function goToAnchor(fragment: string) {
    if (!fragment) return;
    let id: string;
    try { id = decodeURIComponent(fragment); } catch { return; }
    const target = pages.querySelector<HTMLElement>(`#${CSS.escape(id)}, [name="${CSS.escape(id)}"]`);
    if (!target) return;
    host.scrollTop += target.getBoundingClientRect().top - host.getBoundingClientRect().top;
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
      const css = styles.concat(Array.from(section.document.querySelectorAll("style"), style => style.textContent ?? ""));
      publisherStyle.textContent = `@scope (.pages > div) { ${css.join("\n")} }`;
      pages.replaceChildren(chapterContent(html));
      chapterIndex = index;
      host.scrollTop = 0;
      await Promise.all(Array.from(pages.querySelectorAll("img"), (image) => image.decode().catch(() => {})));
      await document.fonts.ready;
      if (lastPage) host.scrollTop = end();
      goToAnchor(fragment);
    } finally {
      busy = false;
      host.removeAttribute("aria-busy");
      if (!disposed) update();
    }
  }

  async function turn(direction: number) {
    if (busy || disposed) return;
    const offset = host.scrollTop;
    const step = pageStep();
    if ((direction > 0 && offset < end() - 1) || (direction < 0 && offset > 1)) {
      const target = direction > 0 ? Math.floor((offset + 1) / step) + 1 : Math.ceil((offset - 1) / step) - 1;
      host.scrollTop = target * step;
      update();
    } else if (chapterIndex + direction >= 0 && chapterIndex + direction < sections.length) {
      await display(chapterIndex + direction, direction < 0);
    }
  }
  const navigate = (direction: number) => void turn(direction).catch(() => showError("Could not open this chapter. Reload the page to try again."));
  const titles = new Map<string, string>();
  function indexChapters(items: typeof book.navigation.toc) {
    for (const item of items) {
      const path = book.resolve(item.href.split("#")[0]);
      if (!titles.has(path)) titles.set(path, item.label.trim());
      if (item.subitems) indexChapters(item.subitems);
    }
  }
  await book.loaded.navigation;
  indexChapters(book.navigation.toc);
  sections.forEach((section, index) => {
    const label = titles.get(section.url);
    chapters.add(new Option(label ? `${index + 1}. ${label}` : `Chapter ${index + 1}`, String(index)));
  });
  chapters.addEventListener("change", () => {
    void display(Number(chapters.value)).catch(() => showError("Could not open this chapter."));
  });
  host.addEventListener("scroll", update, { passive: true });
  previous.addEventListener("click", () => navigate(-1));
  next.addEventListener("click", () => navigate(1));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && event.target !== chapters) window.parent.postMessage("doc-vault:exit-reading", "*");
    if (event.target instanceof HTMLSelectElement) return;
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
  const reflow = () => { if (!busy && !disposed) update(); };
  const resize = new ResizeObserver(reflow);
  resize.observe(host);
  resize.observe(pages);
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
