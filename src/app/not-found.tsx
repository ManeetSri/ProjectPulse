import Link from "next/link";
import { buttonClass } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md p-10 text-center">
      <h1 className="text-xl font-semibold">Not found</h1>
      <p className="mt-2 text-sm text-muted">This page does not exist, or you don&apos;t have access to it.</p>
      <Link href="/" className={`${buttonClass("primary")} mt-5`}>Back to ProjectPulse</Link>
    </main>
  );
}
