import "server-only";
import { dispatchEmails, type DispatchSummary } from "./email/dispatch";
import { dispatchPush, pushServerConfigured } from "./push-server";
import { createAdminClient } from "./supabase/admin";

export type Deliveries = { push: "sent" | "off" | "failed"; email: DispatchSummary | "off" | "failed" };

const failed = (channel: string, e: unknown) => {
  console.error(JSON.stringify({ event: `${channel}.dispatch_failed`, message: (e as Error).message?.slice(0, 200) }));
  return "failed" as const;
};

/** Delivers whatever the database has queued. One channel failing does not stop the other. */
export async function runDeliveries(): Promise<Deliveries> {
  const admin = createAdminClient();
  const [push, email] = await Promise.all([
    pushServerConfigured() ? dispatchPush().then(() => "sent" as const, (e) => failed("push", e)) : "off" as const,
    admin ? dispatchEmails(admin).then((s) => s ?? ("off" as const), (e) => failed("email", e)) : "off" as const,
  ]);
  return { push, email };
}
