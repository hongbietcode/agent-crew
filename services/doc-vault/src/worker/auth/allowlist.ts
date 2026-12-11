/** `UPLOAD_ALLOWLIST` is a comma list of exact emails and `@domain` entries. */
export function canUpload(allowlist: string, email: string): boolean {
  const address = email.trim().toLowerCase();
  return allowlist
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => (entry.startsWith("@") ? address.endsWith(entry) : address === entry));
}
