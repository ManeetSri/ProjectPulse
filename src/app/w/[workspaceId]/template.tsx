import type { ReactNode } from "react";

/** A short fade as each section opens. Opacity only, so nothing shifts. */
export default function Template({ children }: { children: ReactNode }) {
  return <div className="anim-page">{children}</div>;
}
