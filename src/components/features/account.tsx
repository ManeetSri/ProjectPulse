"use client";
import { MailCheck, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { changeEmailSchema } from "@/lib/schemas";
import { supabase } from "@/lib/supabase/client";
import { putObject } from "@/lib/upload";
import { Avatar, avatarUrl } from "../avatar";
import { useFeedback } from "../feedback";
import { Form } from "../form";
import { Button, Card, Notice } from "../ui";
import { friendlyError, mustAffect, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

const TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const LIMIT = 2 * 1024 * 1024;

/** Choose, preview, then save a personal picture. Separate from workspace logos. */
export function AvatarEditor() {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { toast, confirm } = useFeedback();
  const profile = ws.profile;
  const name = profile.full_name || profile.email;
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<{ file: File; url: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => () => { if (chosen) URL.revokeObjectURL(chosen.url); }, [chosen]);
  const clear = () => { setChosen(null); if (input.current) input.current.value = ""; };

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!TYPES[file.type]) return toast("Choose a PNG, JPG, WebP or GIF image", "error");
    if (file.size > LIMIT) return toast("The image must be 2 MB or smaller", "error");
    setChosen({ file, url: URL.createObjectURL(file) });
  };
  const store = async (path: string, message: string) => {
    const previous = profile.avatar_path;
    const ok = await run((db) => mustAffect(db.from("profiles").update({ avatar_path: path }).eq("id", profile.id).select("id")), message);
    // The replaced file is the person's own, so it is removed rather than kept.
    if (ok && previous && previous !== path) await supabase().storage.from("avatars").remove([previous]);
    return ok;
  };
  const save = async () => {
    if (!chosen) return;
    const path = `${profile.id}/${crypto.randomUUID()}.${TYPES[chosen.file.type]}`;
    setProgress(0);
    try {
      await putObject("avatars", path, chosen.file, chosen.file.type, setProgress);
      if (await store(path, "Profile picture saved")) clear();
      else await supabase().storage.from("avatars").remove([path]);
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setProgress(null);
    }
  };

  return (
    <Card title="Profile picture" description="Shown to people you share a workspace with.">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={name} size={64} src={chosen?.url ?? (profile.avatar_path ? avatarUrl(profile.id, profile.avatar_path) : "")} />
        <div className="min-w-0 flex-1 basis-56">
          <input ref={input} type="file" accept={Object.keys(TYPES).join(",")} aria-label="Choose a profile picture" hidden onChange={(e) => pick(e.target.files?.[0])} />
          {chosen ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy || progress !== null} onClick={() => void save()}>{progress !== null ? `Uploading ${progress}%` : "Save picture"}</Button>
              <Button disabled={progress !== null} onClick={clear}>Cancel</Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !ws.upToDate} onClick={() => input.current?.click()}><Upload size={13} />{profile.avatar_path ? "Replace" : "Upload"}</Button>
              {profile.avatar_path && <Button variant="danger" disabled={busy} onClick={async () => { if (await confirm({ title: "Remove your picture?", body: "Your initials are shown instead.", confirmLabel: "Remove", danger: true })) await store("", "Picture removed"); }}><Trash2 size={13} />Remove</Button>}
            </div>
          )}
          <p className="mt-1.5 text-xs text-muted">PNG, JPG, WebP or GIF, up to 2 MB.{chosen && ` Selected: ${chosen.file.name}`}</p>
        </div>
      </div>
    </Card>
  );
}

/** Email changes go through Supabase Auth, which verifies the new address before using it. */
export function ChangeEmail() {
  const { ws } = useLookups();
  const { run } = useRun();
  const [pending, setPending] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => { void supabase().auth.getUser().then(({ data }) => setPending((data.user as { new_email?: string } | null)?.new_email ?? null)); }, [version]);
  return (
    <Card title="Sign-in email" description={`Currently ${ws.profile.email}.`}>
      {pending && <div className="mb-3"><Notice tone="warning"><span className="flex items-start gap-2"><MailCheck size={15} className="mt-0.5 shrink-0" aria-hidden />Waiting for confirmation of <strong>{pending}</strong>. Open the link sent to it (and, if your project requires it, the one sent to your current address). Until then you keep signing in with {ws.profile.email}.</span></Notice></div>}
      <Form key={version} schema={changeEmailSchema} defaults={{ email: "" }} submitLabel="Send confirmation"
        fields={[{ name: "email", label: "New email address", type: "email", required: true }]}
        onSubmit={async (v) => {
          if (v.email.toLowerCase() === ws.profile.email.toLowerCase()) return run(async () => { throw new Error("That is already your email address."); });
          const next = `/w/${ws.workspace.id}/settings?tab=security`;
          if (await run(async (db) => {
            const { error } = await db.auth.updateUser({ email: v.email }, { emailRedirectTo: `${window.location.origin}/auth/callback?change=email&next=${encodeURIComponent(next)}` });
            if (error) throw error;
          }, "Confirmation email requested")) setVersion((n) => n + 1);
        }} />
    </Card>
  );
}
