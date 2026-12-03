"use client";
import { Keyboard, KeyRound, LayoutGrid, LogOut, ScrollText, ShieldCheck, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { LEGAL_PAGES } from "@/lib/legal";
import { signOut } from "@/lib/sign-out";
import { Modal } from "../feedback";
import { MenuList, Popover } from "../menu";
import { useWorkspace } from "../workspace-context";
import { ThemeSegmented } from "./theme";

const SHORTCUTS: [string, string][] = [["⌘ K  or  Ctrl K", "Search and commands"], ["↑ ↓", "Move through menus and results"], ["Enter", "Open the highlighted item, or submit a form"], ["Esc", "Close the menu, dialog or side panel"]];

export function UserMenu({ trigger, triggerClass, align = "end", onNavigate }: { trigger: ReactNode; triggerClass?: string; align?: "start" | "end"; onNavigate?: () => void }) {
  const ws = useWorkspace();
  const router = useRouter();
  const [help, setHelp] = useState(false);
  const base = `/w/${ws.workspace.id}`;
  const leave = async () => { await signOut(); router.push("/login"); router.refresh(); };
  return (
    <>
      <Popover label="Account menu" align={align} width={248} trigger={trigger} triggerClass={triggerClass}>
        {(close) => (
          <>
            <div className="border-b border-line px-3 py-2.5">
              <p className="truncate font-medium">{ws.profile.full_name || ws.profile.email}</p>
              <p className="truncate text-xs text-muted">{ws.profile.email}</p>
            </div>
            <MenuList close={() => { close(); onNavigate?.(); }} items={[
              { label: "Profile", icon: UserRound, href: `${base}/settings?tab=profile` },
              { label: "Password & security", icon: KeyRound, href: `${base}/settings?tab=security` },
              { label: "All workspaces", icon: LayoutGrid, href: "/workspaces" },
              { label: "Keyboard shortcuts", icon: Keyboard, onSelect: () => setHelp(true) },
              ...LEGAL_PAGES.map((p) => ({ label: p.label, icon: p.href === "/privacy" ? ShieldCheck : ScrollText, href: p.href })),
            ]} />
            <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2"><span className="text-xs text-muted">Theme</span><ThemeSegmented /></div>
            <div className="border-t border-line"><MenuList close={close} items={[{ label: "Sign out", icon: LogOut, onSelect: () => void leave() }]} /></div>
          </>
        )}
      </Popover>
      {help && (
        <Modal title="Keyboard shortcuts" onClose={() => setHelp(false)}>
          <dl className="divide-y divide-line">{SHORTCUTS.map(([key, what]) => <div key={key} className="flex items-center justify-between gap-4 py-2 text-[13px]"><dt className="text-muted">{what}</dt><dd><kbd className="rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap">{key}</kbd></dd></div>)}</dl>
        </Modal>
      )}
    </>
  );
}
