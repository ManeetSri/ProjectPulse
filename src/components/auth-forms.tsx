"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { emailSchema, loginSchema, passwordSchema, signupSchema } from "@/lib/schemas";
import { supabase } from "@/lib/supabase/client";
import { safeNext } from "@/lib/theme";
import { Form } from "./form";
import { Notice } from "./ui";

const link = "font-medium text-accent-text hover:underline";
const callback = (next: string) => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
const withNext = (path: string, next: string) => (next === "/" ? path : `${path}?next=${encodeURIComponent(next)}`);

/** Replaces a submitted form: focus moves here, so the outcome is read out rather than lost with the button. */
function Outcome({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return <div ref={ref} tabIndex={-1} className="outline-none">{children}</div>;
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [error, setError] = useState(params.get("error") ? "That link is invalid, expired, or was opened in a different browser. If you were confirming your email address, try signing in; otherwise request a new link." : "");
  const updated = params.get("notice") === "password-updated";
  return (
    <>
      <h1 className="mb-4 text-lg font-semibold">Sign in</h1>
      {updated && !error && <div className="mb-3"><Notice tone="success">Password updated. Sign in with the new one.</Notice></div>}
      {error && <div className="mb-3"><Notice tone="danger">{error}</Notice></div>}
      <Form schema={loginSchema} defaults={{ email: "", password: "" }} submitLabel="Sign in"
        fields={[{ name: "email", label: "Email", type: "email", required: true }, { name: "password", label: "Password", type: "password", required: true }]}
        onSubmit={async (v) => {
          setError("");
          const { error: e } = await supabase().auth.signInWithPassword(v);
          if (e) { setError(e.message); return false; }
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
  if (sent) return <Outcome><h1 className="mb-3 text-lg font-semibold">Check your email</h1><Notice tone="success">Check <strong>{sent}</strong> for a confirmation link, then you&apos;re in.</Notice></Outcome>;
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
          if (e) { setError(e.message); return false; }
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
            if (e) setError(e.message); else setSent(true);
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
          if (e) { setError(/session/i.test(e.message) ? "This reset link has expired. Request a new one." : e.message); return false; }
          // The recovery link signed the browser in; end that so the new password is proven at sign-in.
          await supabase().auth.signOut();
          router.push("/login?notice=password-updated");
          router.refresh();
        }} />
    </>
  );
}
