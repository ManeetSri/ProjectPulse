/**
 * Removes what an outside model has no need for before anything is sent: addresses, keys, tokens
 * and written-out passwords. It lowers the risk; it cannot recognise every secret. Pure.
 */
const RULES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[private key]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, "[token]"],
  [/\b(sb_(secret|publishable)_[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|GOCSPX-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|whsec_[A-Za-z0-9+/=]{10,})\b/g, "[key]"],
  [/\b((?:password|passwd|pwd|secret|api[_ -]?key|token)\s*(?:is|=|:)\s*)(["']?)[^\s"',;]{4,}\2/gi, "$1[removed]"],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[email]"],
  [/\b[A-Fa-f0-9]{40,}\b/g, "[token]"],
];
export const redact = (text: string) => RULES.reduce((out, [pattern, by]) => out.replace(pattern, by), text);
