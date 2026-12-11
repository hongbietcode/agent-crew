export const typefaces = { serif: "Book serif", sans: "Sans serif", mono: "Monospace" } as const;
export const fontFamilies = { serif: "Georgia, serif", sans: "system-ui, sans-serif", mono: "ui-monospace, monospace" } as const;
export const lineSpacings = { compact: 1.45, standard: 1.7, relaxed: 2 } as const;

export interface ReaderPreferences {
  font: keyof typeof typefaces;
  size: number;
  spacing: keyof typeof lineSpacings;
}

export const defaultPreferences: ReaderPreferences = { font: "serif", size: 18, spacing: "standard" };
export const preferencesMessage = "doc-vault:reader-preferences";

export function isReaderPreferences(value: unknown): value is ReaderPreferences {
  if (!value || typeof value !== "object") return false;
  const fields = value as Partial<ReaderPreferences>;
  return typeof fields.font === "string" && Object.hasOwn(typefaces, fields.font)
    && typeof fields.spacing === "string" && Object.hasOwn(lineSpacings, fields.spacing)
    && typeof fields.size === "number" && Number.isInteger(fields.size) && fields.size >= 14 && fields.size <= 32;
}
