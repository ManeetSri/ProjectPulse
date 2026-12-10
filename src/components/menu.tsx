"use client";
import clsx from "clsx";
import { Check, MoreHorizontal, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKey, type ReactNode } from "react";
import { iconButtonClass } from "./ui";

type Align = "start" | "end";

/**
 * A floating panel anchored to its trigger. It uses the browser's top layer, so it is never
 * clipped by scrolling tables and stays above open dialogs.
 */
export function Popover({ label, trigger, triggerClass, children, align = "end", width = 224, role = "dialog", onOpen }: {
  label: string; trigger: ReactNode; triggerClass?: string; children: (close: () => void) => ReactNode; align?: Align; width?: number;
  role?: "menu" | "dialog" | "listbox"; onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useCallback((refocus = false) => { setOpen(false); if (refocus) button.current?.focus(); }, []);

  const place = useCallback(() => {
    const anchor = button.current?.getBoundingClientRect(), el = panel.current;
    if (!anchor || !el) return;
    const w = Math.min(width, window.innerWidth - 16);
    el.style.width = `${w}px`;
    const left = align === "end" ? anchor.right - w : anchor.left;
    el.style.left = `${Math.max(8, Math.min(left, window.innerWidth - w - 8))}px`;
    const below = window.innerHeight - anchor.bottom - 12, above = anchor.top - 12;
    const up = el.scrollHeight > below && above > below;
    el.style.maxHeight = `${Math.max(120, up ? above : below)}px`;
    el.style.top = up ? "auto" : `${anchor.bottom + 4}px`;
    el.style.bottom = up ? `${window.innerHeight - anchor.top + 4}px` : "auto";
  }, [align, width]);

  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !el) return;
    el.showPopover?.();
    place();
    const target = el.querySelector<HTMLElement>("[data-autofocus]") ?? (role === "menu" ? el.querySelector<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])") : null);
    target?.focus();
    const observer = new ResizeObserver(place);
    observer.observe(el.firstElementChild ?? el);
    return () => observer.disconnect();
  }, [open, place, role]);

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { const t = e.target as Node; if (!panel.current?.contains(t) && !button.current?.contains(t)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); } };
    const moved = (e: Event) => { if (!panel.current?.contains(e.target as Node)) place(); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key, true);
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", place);
    };
  }, [open, close, place]);

  const arrows = (e: ReactKey) => {
    if (e.key === "Tab" && role === "menu") return close();
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    if (e.target instanceof HTMLInputElement && (e.key === "Home" || e.key === "End")) return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not([aria-disabled=true]), [role=option]") ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <>
      <button ref={button} type="button" aria-label={label} title={label} aria-haspopup={role} aria-expanded={open} aria-controls={open ? id : undefined}
        className={triggerClass ?? iconButtonClass}
        onClick={(e) => { e.stopPropagation(); if (!open) onOpen?.(); setOpen(!open); }}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); onOpen?.(); setOpen(true); } }}>
        {trigger}
      </button>
      {open && (
        <div ref={panel} id={id} popover="manual" role={role === "menu" ? "menu" : undefined} aria-label={label} onKeyDown={arrows} onClick={(e) => e.stopPropagation()}
          className="anim-pop fixed inset-auto z-50 m-0 overflow-y-auto rounded-lg border border-line-strong bg-elevated p-0 text-left text-sm font-normal text-ink shadow-pop">
          <div>{children(() => setOpen(false))}</div>
        </div>
      )}
    </>
  );
}

export type MenuItem =
  | { type?: "item"; label: string; icon?: LucideIcon; href?: string; onSelect?: () => void; danger?: boolean; disabled?: boolean; selected?: boolean; hint?: string }
  | { type: "separator" }
  | { type: "label"; label: string };

export const menuItemClass = "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm outline-none pointer-coarse:min-h-11 hover:bg-hover focus-visible:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/** `label` names the list as a menu of its own, for panels that also hold other things. */
export function MenuList({ items, close, label }: { items: MenuItem[]; close: () => void; label?: string }) {
  return (
    <div className="py-1" role={label ? "menu" : undefined} aria-label={label}>
      {items.map((item, i) => {
        if (item.type === "separator") return <div key={i} role="separator" className="my-1 border-t border-line" />;
        if (item.type === "label") return <p key={i} className="px-3 py-1 text-xs font-medium text-faint uppercase">{item.label}</p>;
        const body = (
          <>
            {item.icon && <item.icon size={15} className="shrink-0" aria-hidden />}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.hint && <span className="text-xs text-faint">{item.hint}</span>}
            {item.selected && <Check size={14} className="shrink-0 text-accent-text" aria-hidden />}
          </>
        );
        const common = { className: clsx(menuItemClass, item.danger && "text-danger"), role: item.selected === undefined ? "menuitem" : "menuitemradio", "aria-checked": item.selected, "aria-disabled": item.disabled || undefined, tabIndex: -1 };
        return item.href && !item.disabled
          ? <Link key={i} {...common} href={item.href} onClick={() => { close(); item.onSelect?.(); }}>{body}</Link>
          : <button key={i} type="button" {...common} onClick={() => { if (item.disabled) return; close(); item.onSelect?.(); }}>{body}</button>;
      })}
    </div>
  );
}

export function Menu({ label, items, trigger, triggerClass, align, width }: { label: string; items: MenuItem[]; trigger?: ReactNode; triggerClass?: string; align?: Align; width?: number }) {
  if (!items.length) return null;
  return (
    <Popover role="menu" label={label} align={align} width={width ?? 200} triggerClass={triggerClass} trigger={trigger ?? <MoreHorizontal size={16} aria-hidden />}>
      {(close) => <MenuList items={items} close={close} />}
    </Popover>
  );
}

/** A label shown beside an icon-only link when hovered or focused. */
export function Tip({ label, children, disabled }: { label: string; children: ReactNode; disabled?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const show = () => {
    const at = ref.current?.getBoundingClientRect(), el = bubble.current;
    if (!at || !el || disabled) return;
    el.showPopover?.();
    el.style.top = `${at.top + at.height / 2 - el.offsetHeight / 2}px`;
    el.style.left = `${at.right + 8}px`;
  };
  const hide = () => { if (bubble.current?.matches(":popover-open")) bubble.current.hidePopover(); };
  return (
    <span ref={ref} className="block" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} onClick={hide}>
      {children}
      {!disabled && <span ref={bubble} popover="manual" role="tooltip" className="pointer-events-none fixed inset-auto m-0 rounded-md border border-line-strong bg-elevated px-2 py-1 text-xs whitespace-nowrap text-ink shadow-pop">{label}</span>}
    </span>
  );
}
