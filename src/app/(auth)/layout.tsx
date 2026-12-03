import { BrandMark } from "@/components/brand";
import type { ReactNode } from "react";
import { LegalLinks } from "@/components/legal";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-sidebar p-4">
      <div className="w-full max-w-sm">
        <div className="mb-5 flex items-center justify-center gap-2">
          <BrandMark size={40} />
          <span className="text-base font-semibold tracking-tight">ProjectPulse</span>
        </div>
        <div className="card p-6">{children}</div>
        <LegalLinks className="mt-4" />
      </div>
    </main>
  );
}
