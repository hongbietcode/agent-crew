/** The viewer page lives at /view/<id>/<name>?exp&sig; the same signature opens /raw/<id>/<name>. */
export function rawUrl(): string {
  const url = new URL(location.href);
  url.pathname = url.pathname.replace(/^\/view\//, "/raw/");
  return url.toString();
}

export function showError(message: string) {
  document.body.textContent = message;
  document.body.className = "error";
}
