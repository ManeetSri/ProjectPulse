"use client";
import { Button } from "@/components/ui";

export default function RootError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto max-w-md p-10 text-center">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-muted">This page could not be loaded. If the app was just updated, check that the new database migrations have been applied (README, section 3).</p>
      {process.env.NODE_ENV === "development" && <p className="mt-2 font-mono text-xs break-words text-muted">{error.message}</p>}
      <Button variant="primary" className="mt-5" onClick={reset}>Try again</Button>
    </main>
  );
}
