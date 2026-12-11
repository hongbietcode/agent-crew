import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

type Theme = "light" | "dark";
const ThemeContext = createContext<{ theme: Theme; toggle: () => void }>({ theme: "light", toggle: () => {} });

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem("doc-vault-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch { /* The system preference still works when storage is unavailable. */ }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(initialTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("doc-vault-theme", theme); } catch { /* Keep this session's choice. */ }
  }, [theme]);
  return <ThemeContext value={{ theme, toggle: () => setTheme((value) => value === "dark" ? "light" : "dark") }}>{children}</ThemeContext>;
}

export function ThemeToggle() {
  const { theme, toggle } = useContext(ThemeContext);
  const label = `Switch to ${theme === "light" ? "dark" : "light"} mode`;
  return <button type="button" className="icon-button" aria-label={label} title={label} onClick={toggle}><Icon name={theme === "light" ? "moon" : "sun"} /></button>;
}
