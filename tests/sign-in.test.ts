/** What the sign-in screens say and where a broken email link leads. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { afterFailedLink, authMessage, needsConfirmation, passwordFill } from "../src/lib/auth-messages";

describe("a link that did not work", () => {
  test("keeps the invitation waiting", () => {
    assert.equal(afterFailedLink("/invite/abc"), "/login?error=link&next=%2Finvite%2Fabc");
  });
  test("starts a password reset over, and adds nothing when there was nowhere to go", () => {
    assert.equal(afterFailedLink("/reset-password"), "/login?error=link");
    assert.equal(afterFailedLink("/"), "/login?error=link");
  });
});

describe("sign-in errors", () => {
  test("are plain sentences", () => {
    assert.match(authMessage({ message: "Invalid login credentials" }), /do not match/);
    assert.match(authMessage({ code: "email_not_confirmed", message: "Email not confirmed" }), /not confirmed yet/);
    assert.match(authMessage({ status: 429, message: "x" }), /Wait a minute/);
    assert.match(authMessage({ message: "New password should be different from the old password." }), /not been using/);
    assert.match(authMessage({ message: "Password should be at least 8 characters." }), /stronger/);
    assert.match(authMessage({ message: "Failed to fetch" }), /internet connection/);
  });
  test("never repeat internal wording", () => {
    assert.equal(authMessage({ message: "Database error saving new user: relation \"x\" violates" }), "That did not work. Please try again in a moment.");
  });
  test("offer a new link only when the address is unconfirmed", () => {
    assert.equal(needsConfirmation({ message: "Email not confirmed" }), true);
    assert.equal(needsConfirmation({ message: "Invalid login credentials" }), false);
  });
});

describe("password fields", () => {
  test("tell the browser whether a saved or a new password is wanted", () => {
    assert.equal(passwordFill("password", ["email", "password"]), "current-password");
    assert.equal(passwordFill("password", ["full_name", "email", "password", "confirm"]), "new-password");
    assert.equal(passwordFill("confirm", ["password", "confirm"]), "new-password");
    assert.equal(passwordFill("current", ["current", "password", "confirm"]), "current-password");
  });
});
