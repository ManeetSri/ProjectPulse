import { redirect } from "next/navigation";
import { BrandLogo } from "@/components/brand";
import { isConfigured } from "@/lib/supabase/env";

export const metadata = { title: "Setup" };
export const dynamic = "force-dynamic";

export default function Setup() {
  if (isConfigured) redirect("/");
  return (
    <main className="mx-auto max-w-lg p-8">
      <div className="mb-6"><BrandLogo height={28} /></div>
      <h1 className="text-xl font-semibold">Connect ProjectPulse to Supabase</h1>
      <p className="mt-3 text-sm text-muted">The app needs a Supabase project before it can run.</p>
      <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm">
        <li>Create a free project at supabase.com.</li>
        <li>Create the database: run <code>npm run db:bundle</code> and paste <code>supabase/all.sql</code> into the SQL Editor (see SETUP.md).</li>
        <li>Copy <code>.env.example</code> to <code>.env.local</code> and fill in the project URL and keys.</li>
        <li>Restart the app.</li>
      </ol>
    </main>
  );
}
