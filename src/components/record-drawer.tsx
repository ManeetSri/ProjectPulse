"use client";
import { Maximize2 } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Modal } from "./feedback";
import { iconButtonClass } from "./ui";

/** A record opened over the page it was clicked on. Closing returns there with filters intact. */
export function RecordDrawer({ title, children }: { title: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <Modal title={title} variant="drawer" onClose={() => router.back()}
      // A plain link reloads the same address, which renders the full page.
      actions={<a href={pathname} aria-label="Open full page" title="Open full page" className={iconButtonClass}><Maximize2 size={15} /></a>}>
      {children}
    </Modal>
  );
}
