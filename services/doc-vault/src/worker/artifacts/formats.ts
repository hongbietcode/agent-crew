export type Format = "epub" | "pdf" | "html" | "md" | "txt" | "png" | "jpg" | "gif" | "webp" | "svg";

interface FormatSpec {
  format: Format;
  mime: string;
  /** Returns true when the first bytes of the file match the format. */
  matches: (head: Uint8Array) => boolean;
  /** Viewer page on the content origin; formats without one are shown raw. */
  viewer?: "md" | "epub";
}

/** Bytes needed to decide every format below. */
export const HEAD_BYTES = 512;

const ascii = (head: Uint8Array, offset: number, text: string) =>
  text.split("").every((ch, i) => head[offset + i] === ch.charCodeAt(0));

const bytes = (head: Uint8Array, offset: number, values: number[]) =>
  values.every((value, i) => head[offset + i] === value);

function isText(head: Uint8Array): boolean {
  if (head.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}

function isSvg(head: Uint8Array): boolean {
  if (!isText(head)) return false;
  const text = new TextDecoder().decode(head).replace(/^﻿/, "").trimStart().toLowerCase();
  return text.startsWith("<svg") || text.startsWith("<?xml") || text.startsWith("<!--") || text.startsWith("<!doctype svg");
}

/** EPUB (OCF): a zip whose first entry is an uncompressed `mimetype` file. */
const isEpub = (head: Uint8Array) =>
  bytes(head, 0, [0x50, 0x4b, 0x03, 0x04]) && ascii(head, 30, "mimetype") && ascii(head, 38, "application/epub+zip");

const SPECS: Record<string, FormatSpec> = {
  epub: { format: "epub", mime: "application/epub+zip", matches: isEpub, viewer: "epub" },
  pdf: { format: "pdf", mime: "application/pdf", matches: (h) => ascii(h, 0, "%PDF-") },
  html: { format: "html", mime: "text/html; charset=utf-8", matches: isText },
  md: { format: "md", mime: "text/markdown; charset=utf-8", matches: isText, viewer: "md" },
  txt: { format: "txt", mime: "text/plain; charset=utf-8", matches: isText },
  png: { format: "png", mime: "image/png", matches: (h) => bytes(h, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  jpg: { format: "jpg", mime: "image/jpeg", matches: (h) => bytes(h, 0, [0xff, 0xd8, 0xff]) },
  gif: { format: "gif", mime: "image/gif", matches: (h) => ascii(h, 0, "GIF87a") || ascii(h, 0, "GIF89a") },
  webp: { format: "webp", mime: "image/webp", matches: (h) => ascii(h, 0, "RIFF") && ascii(h, 8, "WEBP") },
  svg: { format: "svg", mime: "image/svg+xml", matches: isSvg },
};

const EXTENSIONS: Record<string, FormatSpec> = {
  ...SPECS,
  htm: SPECS.html,
  markdown: SPECS.md,
  jpeg: SPECS.jpg,
};

export const ACCEPTED_EXTENSIONS = Object.keys(EXTENSIONS);

export function specForFilename(filename: string): FormatSpec | null {
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return null;
  return EXTENSIONS[filename.slice(dot + 1).toLowerCase()] ?? null;
}

export function specForFormat(format: string): FormatSpec | null {
  return SPECS[format] ?? null;
}
