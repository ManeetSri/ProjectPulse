/** What the sign-in screens say and how they behave. Pure, so it can be tested. */

/** A form with a "repeat" field is choosing a new password; otherwise the saved one is wanted. */
export const passwordFill = (name: string, fields: string[]) =>
  name !== "current" && fields.includes("confirm") ? "new-password" : "current-password";

/** Needs the email link before it can sign in. */
export const needsConfirmation = (error: { code?: string; message?: string }) =>
  error.code === "email_not_confirmed" || /email not confirmed/i.test(error.message ?? "");

/**
 * Where a link that did not work sends someone: to sign in, still headed where they were going
 * (an invitation, say). A failed password-reset link starts over instead.
 */
export const afterFailedLink = (next: string) =>
  next === "/" || next === "/reset-password" ? "/login?error=link" : `/login?error=link&next=${encodeURIComponent(next)}`;

/**
 * The sign-in service's errors in plain words. Anything unrecognised gets a general sentence,
 * so no internal wording reaches the screen.
 */
export function authMessage(error: { code?: string; message?: string; status?: number }): string {
  const text = error.message ?? "";
  if (needsConfirmation(error)) return "Your email address is not confirmed yet. Open the link we emailed you, or send it again below.";
  if (error.code === "invalid_credentials" || /invalid login credentials/i.test(text)) return "That email and password do not match. Check both, or use \"Forgot password?\".";
  if (error.status === 429 || /rate limit|too many|security purposes/i.test(text)) return "Too many tries in a short time. Wait a minute and try again.";
  if (error.code === "user_already_exists" || /already registered/i.test(text)) return "There is already an account with this email. Sign in instead.";
  if (error.code === "same_password" || /different from the old/i.test(text)) return "Choose a password you have not been using for this account.";
  if (error.code === "weak_password" || /password should/i.test(text)) return "Choose a stronger password: at least 8 characters, not a common word.";
  if (/fetch|network/i.test(text)) return "We could not reach the server. Check your internet connection and try again.";
  return "That did not work. Please try again in a moment.";
}
