export type Theme = "light" | "dark" | "system";

export function applyTheme(theme: Theme) {
  localStorage.setItem("pp-theme", theme);
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

/** Only same-site relative paths are allowed as post-login destinations. */
export function safeNext(value: string | null | undefined) {
  return value && value.startsWith("/") && !value.startsWith("//") && !value.includes("\\") ? value : "/";
}
