import Link from "next/link";
import { BrandMark } from "@/components/brand";
import { Button, buttonClass, Card, Notice } from "@/components/ui";

export const metadata = { title: "Confirm email address", robots: { index: false }, referrer: "no-referrer" as const };

export default async function VerifyEmail({ searchParams }: { searchParams: Promise<{ token?: string; result?: string }> }) {
  const { token, result } = await searchParams;
  const valid = !!token && /^[0-9a-f]{64}$/.test(token);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-5">
      <p className="flex items-center gap-2"><BrandMark /><span className="font-semibold">ProjectPulse</span></p>
      <Card title="Confirm your email address">
        {result === "done" ? <Notice tone="success">Your address is confirmed. Notification email can now reach you.</Notice>
          : result === "invalid" || !valid ? <Notice tone="danger">This link is not valid any more. Request a new one under Settings, My notifications.</Notice>
          : (
            <form method="post" action="/api/email/verify/confirm" className="space-y-3">
              <input type="hidden" name="token" value={token} />
              <p className="text-[13px] text-muted">Confirm that you can read mail sent to this address.</p>
              <Button type="submit" variant="primary">Confirm address</Button>
            </form>
          )}
        <p className="mt-4"><Link href="/" className={buttonClass("ghost")}>Open ProjectPulse</Link></p>
      </Card>
    </main>
  );
}
