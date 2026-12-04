/**
 * Who answers for this site. Shown on the privacy policy and terms of use, which are public.
 * A blank value is described on those pages as not yet published.
 */
export const LEGAL = {
  /** The person or organisation that runs this deployment. */
  operator: "Project Pulse",
  /** Where people write about their data or these terms. It will be visible to everyone. */
  contactEmail: "support.projectpulse@gmail.com",
  /** The country whose law governs the terms, for example "India". */
  country: "India",
  updated: "4 December 2026",
};

export const LEGAL_PAGES = [{ href: "/privacy", label: "Privacy Policy" }, { href: "/terms", label: "Terms of Use" }] as const;
