/** Why an account is not emailed. The decision itself is app.email_block in the database. Pure. */
export const BLOCK_REASON: Record<string, string> = {
  no_address: "The account has no email address",
  invalid: "The address is not one that can receive mail",
  undeliverable: "The mail server refused this address earlier",
  unverified: "The address has not been verified",
};
export const blockReason = (code: string) => BLOCK_REASON[code] ?? "This address cannot be emailed";

/** Failures of the sending account rather than of one message: nothing else will get through either. */
export const PAUSE_MS: Record<string, number> = { auth: 30 * 60_000, daily_limit: 6 * 3_600_000 };
