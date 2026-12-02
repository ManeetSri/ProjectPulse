import type { ReactNode } from "react";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-lg bg-accent font-bold text-white">P</span>
          <span className="text-lg font-semibold">ProjectPulse</span>
        </div>
        <div className="card p-6">{children}</div>
      </div>
    </main>
  );
}
