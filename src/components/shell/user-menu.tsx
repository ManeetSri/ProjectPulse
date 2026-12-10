"use client";
import { Bell, Keyboard, KeyRound, LayoutGrid, LogOut, ScrollText, ShieldCheck, UserRound } from "lucide-react";
import { useState, type ReactNode } from "react";
import { optionOf, ROLES } from "@/lib/constants";
import { LEGAL_PAGES } from "@/lib/legal";
import { signOut, startOver } from "@/lib/sign-out";
import { Modal } from "../feedback";
import { MenuList, Popover } from "../menu";
import { Avatar } from "../ui";
import { useWorkspace } from "../workspace-context";
import { ThemeSegmented } from "./theme";

const SHORTCUTS: [string, string][] = [["⌘ K  or  Ctrl K", "Search and commands"], ["↑ ↓", "Move through menus and results"], ["Enter", "Open the highlighted item, or submit a form"], ["Esc", "Close the menu, dialog or side panel"]];

export function UserMenu({ trigger, triggerClass, align = "end", onNavigate }: { trigger: ReactNode; triggerClass?: string; align?: "start" | "end"; onNavigate?: () => void }) {
  const ws = useWorkspace();
  const [help, setHelp] = useState(false);
  const base = `/w/${ws.workspace.id}`;
  const leave = async () => { await signOut(); startOver("/login"); };
  return (
    <>
      <Popover label={`${ws.profile.full_name || "Your account"} ${ws.profile.email}. Account menu`} align={align} width={264} trigger={trigger} triggerClass={triggerClass}>
        {(close) => (
          <>
            <div className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
              <Avatar name={ws.profile.full_name || ws.profile.email} size={34} />
              <div className="min-w-0">
                <p className="truncate font-medium">{ws.profile.full_name || ws.profile.email}</p>
                <p className="truncate text-xs text-muted">{ws.profile.email}</p>
                <p className="truncate text-xs text-faint">{optionOf(ROLES, ws.role).label}</p>
              </div>
            </div>
            <MenuList label="Account" close={close} items={[
              { label: "Profile", icon: UserRound, href: `${base}/settings?tab=profile` },
              { label: "Password & security", icon: KeyRound, href: `${base}/settings?tab=security` },
              { label: "My notifications", icon: Bell, href: `${base}/settings?tab=notifications` },
              { label: "All workspaces", icon: LayoutGrid, href: "/workspaces" },
              { label: "Keyboard shortcuts", icon: Keyboard, onSelect: () => setHelp(true) },
              ...LEGAL_PAGES.map((p) => ({ label: p.label, icon: p.href === "/privacy" ? ShieldCheck : ScrollText, href: p.href })),
            ].map((item) => ("href" in item ? { ...item, onSelect: onNavigate } : item))} />
            <div className="space-y-1 border-t border-line px-3 py-2"><p className="text-xs text-muted">Theme</p><ThemeSegmented /></div>
            <div className="border-t border-line"><MenuList label="Session" close={close} items={[{ label: "Sign out", icon: LogOut, onSelect: () => void leave() }]} /></div>
          </>
        )}
      </Popover>
      {help && (
        <Modal title="Keyboard shortcuts" onClose={() => setHelp(false)}>
          <dl className="divide-y divide-line">{SHORTCUTS.map(([key, what]) => <div key={key} className="flex items-center justify-between gap-4 py-2 text-sm"><dt className="text-muted">{what}</dt><dd><kbd className="rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-xs whitespace-nowrap">{key}</kbd></dd></div>)}</dl>
        </Modal>
      )}
    </>
  );
}
