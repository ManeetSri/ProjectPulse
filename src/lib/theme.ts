export type Theme = "light" | "dark" | "system";

export function applyTheme(theme: Theme) {
  localStorage.setItem("pp-theme", theme);
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function storedTheme(): Theme {
  const value = localStorage.getItem("pp-theme");
  return value === "dark" || value === "system" ? value : "light";
}

/** Only same-site relative paths are allowed as post-login destinations. */
export function safeNext(value: string | null | undefined) {
  // Control characters are refused: address parsing drops tabs and newlines, which would turn "/<tab>/host" into "//host".
  return value && value.startsWith("/") && !value.startsWith("//") && !/[\\\u0000-\u001f\u007f]/.test(value) ? value : "/";
}
