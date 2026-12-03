import type { ReactNode } from "react";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-sidebar p-4">
      <div className="w-full max-w-sm">
        <div className="mb-5 flex items-center justify-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-md bg-accent font-bold text-accent-fg">P</span>
          <span className="text-base font-semibold tracking-tight">ProjectPulse</span>
        </div>
        <div className="card p-6">{children}</div>
      </div>
    </main>
  );
}
