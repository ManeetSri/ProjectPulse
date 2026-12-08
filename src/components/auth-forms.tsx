"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { authMessage, needsConfirmation } from "@/lib/auth-messages";
import { emailSchema, loginSchema, passwordSchema, signupSchema } from "@/lib/schemas";
import { supabase } from "@/lib/supabase/client";
import { safeNext } from "@/lib/theme";
import { Form } from "./form";
import { Button, Notice } from "./ui";

const link = "font-medium text-accent-text hover:underline";
const callback = (next: string) => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
const withNext = (path: string, next: string) => (next === "/" ? path : `${path}?next=${encodeURIComponent(next)}`);

/** Replaces a submitted form: focus moves here, so the outcome is read out rather than lost with the button. */
function Outcome({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return <div ref={ref} tabIndex={-1} className="outline-none">{children}</div>;
}

/** Sends the confirmation link again. The service allows about one a minute. */
function Resend({ email, next }: { email: string; next: string }) {
  const [state, setState] = useState<"ready" | "sending" | "sent">("ready");
  const [error, setError] = useState("");
  const send = async () => {
    setState("sending");
    setError("");
    const { error: e } = await supabase().auth.resend({ type: "signup", email, options: { emailRedirectTo: callback(next) } });
    if (e) { setError(authMessage(e)); setState("ready"); return; }
    setState("sent");
    setTimeout(() => setState("ready"), 60_000);
  };
  return (
    <div>
      <Button small disabled={state !== "ready"} onClick={() => void send()}>{state === "sending" ? "Sending…" : state === "sent" ? "Sent. Check your email" : "Send the email again"}</Button>
      {error && <p role="alert" className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [error, setError] = useState(params.get("error")
    ? `That email link did not work: it may be old, already used, or opened in a different browser. Sign in below.${next.startsWith("/invite/") ? " Your invitation is kept and opens afterwards." : ""}`
    : "");
  const [unconfirmed, setUnconfirmed] = useState("");
  const updated = params.get("notice") === "password-updated";
  return (
    <>
      <h1 className="mb-4 text-lg font-semibold">Sign in</h1>
      {updated && !error && <div className="mb-3"><Notice tone="success">Password updated. Sign in with the new one.</Notice></div>}
      {error && <div className="mb-3"><Notice tone="danger">{error}</Notice></div>}
      {unconfirmed && <div className="mb-3"><Resend key={unconfirmed} email={unconfirmed} next={next} /></div>}
      <Form schema={loginSchema} defaults={{ email: "", password: "" }} submitLabel="Sign in"
        fields={[{ name: "email", label: "Email", type: "email", required: true }, { name: "password", label: "Password", type: "password", required: true }]}
        onSubmit={async (v) => {
          setError("");
          setUnconfirmed("");
          const { error: e } = await supabase().auth.signInWithPassword(v);
          if (e) {
            setError(authMessage(e));
            if (needsConfirmation(e)) setUnconfirmed(v.email);
            return false;
          }
          router.push(next);
          router.refresh();
        }}
        footer={<Link href="/forgot-password" className={`${link} text-[13px]`}>Forgot password?</Link>} />
      <p className="mt-5 text-center text-[13px] text-muted">New here? <Link className={link} href={withNext("/signup", next)}>Create an account</Link></p>
    </>
  );
}

export function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");
  if (sent) {
    return (
      <Outcome>
        <h1 className="mb-3 text-lg font-semibold">Check your email</h1>
        <Notice tone="success">We sent a link to <strong className="break-all">{sent}</strong>. Open it in this browser to finish.</Notice>
        <p className="mt-3 text-[13px] text-muted">Nothing after a few minutes? Look in Spam, check the address, or send it again. Already have an account? <Link className={link} href={withNext("/login", next)}>Sign in</Link> instead.</p>
        <div className="mt-3 flex flex-wrap items-start gap-2">
          <Resend email={sent} next={next} />
          <Button small variant="ghost" onClick={() => setSent("")}>Use a different email</Button>
        </div>
      </Outcome>
    );
  }
  return (
    <>
      <h1 className="mb-4 text-lg font-semibold">Create your account</h1>
      {error && <div className="mb-3"><Notice tone="danger">{error}</Notice></div>}
      <Form schema={signupSchema} defaults={{ full_name: "", email: params.get("email") ?? "", password: "", confirm: "" }} submitLabel="Create account"
        fields={[{ name: "full_name", label: "Full name", required: true }, { name: "email", label: "Email", type: "email", required: true }, { name: "password", label: "Password", type: "password", required: true, help: "At least 8 characters." }, { name: "confirm", label: "Repeat password", type: "password", required: true }]}
        onSubmit={async (v) => {
          setError("");
          const { data, error: e } = await supabase().auth.signUp({
            email: v.email, password: v.password,
            options: { data: { full_name: v.full_name, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, emailRedirectTo: callback(next) },
          });
          if (e) { setError(authMessage(e)); return false; }
          if (data.session) { router.push(next); router.refresh(); } else setSent(v.email);
        }} />
      <p className="mt-3 text-center text-xs text-muted">By creating an account you agree to the <Link className={link} href="/terms" target="_blank">Terms of Use</Link> and have read the <Link className={link} href="/privacy" target="_blank">Privacy Policy</Link>.</p>
      <p className="mt-3 text-center text-[13px] text-muted">Already registered? <Link className={link} href={withNext("/login", next)}>Sign in</Link></p>
    </>
  );
}

export function ForgotForm() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <h1 className="mb-4 text-lg font-semibold">Reset your password</h1>
      {error && <div className="mb-3"><Notice tone="danger">{error}</Notice></div>}
      {sent ? <Outcome><Notice tone="success">If that address has an account, a reset link is on its way.</Notice></Outcome> : (
        <Form schema={emailSchema} defaults={{ email: "" }} submitLabel="Send reset link" fields={[{ name: "email", label: "Email", type: "email" }]}
          onSubmit={async (v) => {
            setError("");
            const { error: e } = await supabase().auth.resetPasswordForEmail(v.email, { redirectTo: callback("/reset-password") });
            if (e) setError(authMessage(e)); else setSent(true);
          }} />
      )}
      <p className="mt-5 text-center text-[13px]"><Link className={link} href="/login">Back to sign in</Link></p>
    </>
  );
}

export function ResetForm() {
  const router = useRouter();
  const [error, setError] = useState("");
  return (
    <>
      <h1 className="mb-4 text-lg font-semibold">Choose a new password</h1>
      {error && <div className="mb-3"><Notice tone="danger">{error} <Link className={link} href="/forgot-password">Send a new link</Link></Notice></div>}
      <Form schema={passwordSchema} defaults={{ password: "", confirm: "" }} submitLabel="Update password"
        fields={[{ name: "password", label: "New password", type: "password" }, { name: "confirm", label: "Repeat password", type: "password" }]}
        onSubmit={async (v) => {
          const { error: e } = await supabase().auth.updateUser({ password: v.password });
          if (e) { setError(/session/i.test(e.message) ? "This reset link has expired. Request a new one." : authMessage(e)); return false; }
          // The recovery link signed the browser in; end that so the new password is proven at sign-in.
          await supabase().auth.signOut();
          router.push("/login?notice=password-updated");
          router.refresh();
        }} />
    </>
  );
}
