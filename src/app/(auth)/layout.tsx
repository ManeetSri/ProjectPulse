import { BrandLogo } from "@/components/brand";
import type { ReactNode } from "react";
import { LegalLinks } from "@/components/legal";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-sidebar p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center"><BrandLogo layout="stacked" height={88} /></div>
        <div className="card p-6">{children}</div>
        <LegalLinks className="mt-4" />
      </div>
    </main>
  );
}
