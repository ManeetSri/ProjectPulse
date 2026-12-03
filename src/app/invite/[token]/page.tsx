import { BrandMark } from "@/components/brand";
import Link from "next/link";
import { AcceptInvite } from "@/components/accept-invite";
import { LegalLinks } from "@/components/legal";
import { buttonClass, Notice } from "@/components/ui";
import { ROLES, optionOf } from "@/lib/constants";
import { createClient, getUser } from "@/lib/supabase/server";

export const metadata = { title: "Invitation" };
export const dynamic = "force-dynamic";

type Info = { workspace_name: string; email: string; role: string; state: "open" | "expired" | "accepted" | "revoked" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = await createClient();
  const { data } = await db.rpc("get_invitation", { p_token: token });
  const info = data as Info | null;
  const user = await getUser();
  const here = `/invite/${token}`;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-sidebar p-4">
      <div className="card w-full max-w-md p-6">
        <div className="mb-4 flex items-center gap-2"><BrandMark size={32} /><span className="text-sm font-semibold tracking-tight">ProjectPulse</span></div>
        {info?.state !== "open" && <h1 className="sr-only">Workspace invitation</h1>}
        {!info ? <Notice tone="danger">This invitation link is not valid.</Notice>
          : info.state !== "open" ? (
            <>
              <Notice tone="warning">This invitation {info.state === "accepted" ? "has already been used" : info.state === "revoked" ? "was revoked" : "has expired"}.</Notice>
              <Link href="/" className={`${buttonClass()} mt-4`}>Go to ProjectPulse</Link>
            </>
          ) : (
            <>
              <h1 className="text-lg font-semibold">Join {info.workspace_name}</h1>
              <p className="mt-2 text-[13px] text-muted">You were invited as <strong>{optionOf(ROLES, info.role).label}</strong> using <strong>{info.email}</strong>.</p>
              <div className="mt-5">
                {!user ? (
                  <div className="flex flex-wrap gap-2">
                    <Link className={buttonClass("primary")} href={`/signup?email=${encodeURIComponent(info.email)}&next=${encodeURIComponent(here)}`}>Create account</Link>
                    <Link className={buttonClass()} href={`/login?next=${encodeURIComponent(here)}`}>I already have one</Link>
                  </div>
                ) : <AcceptInvite token={token} email={user.email ?? ""} invited={info.email} />}
              </div>
            </>
          )}
        <LegalLinks className="mt-5 border-t border-line pt-3" />
      </div>
    </main>
  );
}
