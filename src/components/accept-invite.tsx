"use client";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { must, useRun } from "./use-run";
import { Button, Notice } from "./ui";

export function AcceptInvite({ token, email, invited }: { token: string; email: string; invited: string }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const switchAccount = async () => { await supabase().auth.signOut(); router.refresh(); };
  if (email.toLowerCase() !== invited.toLowerCase()) {
    return (
      <div className="space-y-3">
        <Notice tone="warning">You are signed in as {email}. Sign in with the invited address to accept.</Notice>
        <Button onClick={() => void switchAccount()}>Sign out</Button>
      </div>
    );
  }
  return (
    <Button variant="primary" disabled={busy} onClick={() => void run(async (db) => {
      const id = await must<string>(db.rpc("accept_invitation", { p_token: token }));
      router.push(`/w/${id}/overview`);
    }, "Welcome aboard")}>Accept invitation</Button>
  );
}
