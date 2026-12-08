/**
 * The few words of the trade that stay on screen, each with what it means, and the plain forms of
 * the ones that do not.
 */
export const TERMS = {
  sprint: { word: "Sprint", means: "A short, fixed stretch of work, often one or two weeks. You choose which tasks go into it, do them, then see how much was finished." },
  workspace: { word: "Workspace", means: "Your team's own space in ProjectPulse: its projects, people and records. Nothing is shared between workspaces." },
} as const;
export type Term = keyof typeof TERMS;

/** Some notices are written by the database, with the older words. */
export const plainWords = (title: string) => title.replace(/^Action item\b/, "Follow-up").replace(/^Overdue action items?\b/, "Overdue follow-up");
