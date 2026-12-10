"use client";
import { useIsClient } from "@/lib/client-store";
import clsx from "clsx";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { armSound, play } from "@/lib/sound";
import { addToast, DURATION, updateToast, type Toast, type ToastAction, type ToastKind } from "@/lib/toasts";
import { Button, IconButton } from "./ui";

type ConfirmOptions = { title: string; body?: string; confirmLabel?: string; danger?: boolean };
/** A confirmation with a text field. `mustEqual` requires typing that exact text. */
type PromptOptions = ConfirmOptions & { inputLabel: string; mustEqual?: string };
type Feedback = {
  /** Shows a message and returns its id, so work in progress can be updated when it ends. */
  toast: (message: string, kind?: ToastKind, action?: ToastAction) => number;
  updateToast: (id: number, message: string, kind: ToastKind, action?: ToastAction) => void;
  dismissToast: (id: number) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
};

const Ctx = createContext<Feedback | null>(null);

type Announcement = { id: number; text: string; urgent: boolean } | null;
const AnnounceCtx = createContext<Announcement>(null);

/**
 * Speaks status messages. One sits at the page root and one inside every dialog, because while a
 * modal dialog is open everything outside it is hidden from assistive technology. The regions stay
 * mounted and only their content changes, which is what screen readers announce reliably.
 */
function LiveRegion() {
  const message = useContext(AnnounceCtx);
  const [since] = useState(() => message?.id ?? 0);
  const fresh = message && message.id > since ? message : null;
  return (
    <>
      <div className="sr-only" role="status">{fresh && !fresh.urgent && <span key={fresh.id}>{fresh.text}</span>}</div>
      <div className="sr-only" role="alert">{fresh?.urgent && <span key={fresh.id}>{fresh.text}</span>}</div>
    </>
  );
}
export function useFeedback() {
  const value = useContext(Ctx);
  if (!value) throw new Error("FeedbackProvider is missing");
  return value;
}

type Guard = { setDirty: (dirty: boolean) => void; requestClose: () => void };
const GuardCtx = createContext<Guard | null>(null);
/** Lets a form inside a dialog protect unsaved input from an accidental close. */
export const useModalGuard = () => useContext(GuardCtx);

type ModalProps = {
  title: ReactNode;
  /** Required when `title` is not plain text. */
  label?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  description?: ReactNode;
  /** "drawer" slides in from the right, "sheet" from the bottom, "command" sits near the top. */
  variant?: "dialog" | "drawer" | "sheet" | "command";
  actions?: ReactNode;
};

export function Modal({ title, label, onClose, children, wide, description, variant = "dialog", actions }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const mounted = useIsClient();
  const [asking, setAsking] = useState(false);
  const dirty = useRef(false);
  const pressed = useRef<EventTarget | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!mounted || !dialog) return;
    const before = document.activeElement as HTMLElement | null;
    if (!dialog.open) {
      dialog.showModal();
      // Forms start on their first field; panels start on themselves rather than on the first button.
      const field = dialog.querySelector<HTMLElement>("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not(:disabled), textarea:not(:disabled), select:not(:disabled)");
      if (variant === "drawer" || variant === "sheet") dialog.focus();
      else field?.focus();
    }
    return () => { if (before?.isConnected) before.focus(); };
  }, [mounted, variant]);
  const requestClose = useCallback(() => { if (dirty.current) setAsking(true); else onClose(); }, [onClose]);
  const setDirty = useCallback((value: boolean) => { dirty.current = value; if (!value) setAsking(false); }, []);
  if (!mounted) return null;
  const name = label ?? (typeof title === "string" ? title : "Dialog");
  return createPortal(
    <dialog ref={ref} tabIndex={-1} aria-label={name}
      // React passes these up from a dialog opened inside this one; only our own count.
      onCancel={(e) => { if (e.target !== ref.current) return; e.preventDefault(); requestClose(); }}
      onPointerDown={(e) => { pressed.current = e.target; }}
      // Only a click that starts and ends on the backdrop closes; dragging a selection out does not.
      onClick={(e) => { if (e.target === ref.current && pressed.current === ref.current) requestClose(); }}
      className={clsx("overflow-hidden outline-none border-line-strong bg-surface p-0 text-ink shadow-dialog backdrop:bg-black/50",
        variant === "dialog" && clsx("anim-pop m-auto max-h-[92dvh] w-[calc(100vw-1.5rem)] rounded-xl border", wide ? "max-w-2xl" : "max-w-md"),
        variant === "command" && "anim-pop mx-auto mt-[10dvh] mb-auto max-h-[76dvh] w-[calc(100vw-1.5rem)] max-w-xl rounded-xl border max-sm:m-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:w-full max-sm:max-w-none max-sm:rounded-none max-sm:border-0",
        variant === "drawer" && "anim-drawer mr-0 ml-auto h-dvh max-h-dvh w-full max-w-4xl border-l",
        variant === "sheet" && "anim-sheet mx-0 mt-auto mb-0 max-h-[85dvh] w-full max-w-none rounded-t-xl border-t")}>
      <div className={clsx("flex flex-col", variant === "drawer" ? "h-dvh" : variant === "command" ? "max-h-[76dvh] max-sm:h-dvh max-sm:max-h-dvh" : variant === "sheet" ? "max-h-[85dvh]" : "max-h-[92dvh]")}>
        {variant !== "command" && (
          <header className="flex items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-semibold">{title}</h2>
              {description && <p className="text-xs text-muted">{description}</p>}
            </div>
            {actions}
            <IconButton label="Close" onClick={requestClose}><X size={16} /></IconButton>
          </header>
        )}
        <GuardCtx.Provider value={{ setDirty, requestClose }}>
          <div className={clsx("min-h-0 flex-1 overflow-y-auto", variant !== "command" && "p-4 sm:p-5")}>{children}</div>
        </GuardCtx.Provider>
        {asking && (
          <div role="alertdialog" aria-label="Discard changes?" className="anim-pop flex flex-wrap items-center justify-end gap-2 border-t border-warning-line bg-warning-soft px-4 py-3">
            <p className="mr-auto text-sm text-warning">You have unsaved changes.</p>
            <Button small autoFocus onClick={() => setAsking(false)}>Keep editing</Button>
            <Button small variant="danger" onClick={() => { dirty.current = false; onClose(); }}>Discard</Button>
          </div>
        )}
      </div>
      <LiveRegion />
    </dialog>,
    document.body,
  );
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [pending, setPending] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const next = useRef(0);
  const [announcement, setAnnouncement] = useState<Announcement>(null);
  const spoken = useRef(0);

  const announce = useCallback((text: string, kind: ToastKind) => {
    setAnnouncement({ id: ++spoken.current, text, urgent: kind === "error" });
    if (kind === "error") play("error");
  }, []);
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback<Feedback["toast"]>((message, kind = "success", action) => {
    const id = ++next.current;
    setToasts((t) => addToast(t, { id, message, kind, action }));
    announce(message, kind);
    return id;
  }, [announce]);
  const change = useCallback<Feedback["updateToast"]>((id, message, kind, action) => {
    setToasts((t) => updateToast(t, id, { message, kind, action }));
    announce(message, kind);
  }, [announce]);
  useEffect(() => armSound(), []);
  const confirm = useCallback<Feedback["confirm"]>((options) => new Promise((resolve) => setPending({ ...options, resolve })), []);
  const answer = (ok: boolean) => { pending?.resolve(ok); setPending(null); };
  const [asking, setAsking] = useState<(PromptOptions & { resolve: (value: string | null) => void }) | null>(null);
  const [typed, setTyped] = useState("");
  const prompt = useCallback<Feedback["prompt"]>((options) => new Promise((resolve) => { setTyped(""); setAsking({ ...options, resolve }); }), []);
  const reply = (value: string | null) => { asking?.resolve(value); setAsking(null); };

  return (
    <Ctx.Provider value={{ toast, updateToast: change, dismissToast, confirm, prompt }}>
    <AnnounceCtx.Provider value={announcement}>
      {children}
      {pending && (
        <Modal title={pending.title} onClose={() => answer(false)}>
          {pending.body && <p className="text-sm text-muted">{pending.body}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => answer(false)}>Cancel</Button>
            <Button variant={pending.danger ? "danger" : "primary"} onClick={() => answer(true)}>{pending.confirmLabel ?? "Confirm"}</Button>
          </div>
        </Modal>
      )}
      {asking && (
        <Modal title={asking.title} onClose={() => reply(null)}>
          <form onSubmit={(e) => { e.preventDefault(); if (!asking.mustEqual || typed === asking.mustEqual) reply(typed); }}>
            {asking.body && <p className="mb-3 text-sm text-muted">{asking.body}</p>}
            <label className="mb-1 block text-xs font-medium" htmlFor="prompt-input">{asking.inputLabel}</label>
            <input id="prompt-input" autoFocus className="control" maxLength={500} autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
            <div className="mt-5 flex justify-end gap-2">
              <Button onClick={() => reply(null)}>Cancel</Button>
              <Button type="submit" variant={asking.danger ? "danger" : "primary"} disabled={!!asking.mustEqual && typed !== asking.mustEqual}>{asking.confirmLabel ?? "Confirm"}</Button>
            </div>
          </form>
        </Modal>
      )}
      {/* popover renders in the top layer, so toasts stay visible above open dialogs */}
      <Toasts items={toasts} dismiss={dismissToast} />
      <LiveRegion />
    </AnnounceCtx.Provider>
    </Ctx.Provider>
  );
}

function Toasts({ items, dismiss }: { items: Toast[]; dismiss: (id: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const ids = items.map((t) => t.id).join();
  useEffect(() => {
    const el = ref.current;
    if (!el?.showPopover) return;
    // Re-shown when the set changes, which puts the stack above any dialog opened since.
    if (el.matches(":popover-open")) el.hidePopover();
    if (ids) el.showPopover();
  }, [ids]);
  return (
    <div ref={ref} popover="manual" className="fixed inset-auto top-[max(3.5rem,calc(env(safe-area-inset-top)+0.5rem))] right-3 left-3 m-0 w-auto max-w-none overflow-visible border-0 bg-transparent p-0 text-ink sm:right-5 sm:left-auto sm:w-100">
      <div className="flex max-h-[calc(100dvh-max(3.5rem,calc(env(safe-area-inset-top)+0.5rem))-1rem)] flex-col gap-2.5 overflow-y-auto p-1">
        {items.map((t) => <ToastCard key={t.id} toast={t} dismiss={dismiss} />)}
      </div>
    </div>
  );
}

const TOAST_STYLE: Record<ToastKind, { icon: typeof Info; tone: string; name: string }> = {
  success: { icon: CheckCircle2, tone: "text-success", name: "Success" },
  error: { icon: AlertCircle, tone: "text-danger", name: "Error" },
  warning: { icon: AlertTriangle, tone: "text-warning", name: "Warning" },
  info: { icon: Info, tone: "text-info", name: "Information" },
  loading: { icon: Loader2, tone: "animate-spin text-muted", name: "In progress" },
};

function ToastCard({ toast, dismiss }: { toast: Toast; dismiss: (id: number) => void }) {
  const [held, setHeld] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const duration = DURATION[toast.kind];
  const close = useCallback(() => { setLeaving(true); setTimeout(() => dismiss(toast.id), 160); }, [dismiss, toast.id]);
  // Pointing at or tabbing into a message keeps it there while it is being read.
  useEffect(() => {
    if (held || duration === null) return;
    const timer = setTimeout(close, duration);
    return () => clearTimeout(timer);
  }, [held, duration, close, toast.round]);
  const { icon: Icon, tone, name } = TOAST_STYLE[toast.kind];
  return (
    <div onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}
      className={clsx("flex shrink-0 items-start gap-3 rounded-xl border bg-elevated p-3.5 text-sm leading-6 text-ink shadow-pop", leaving ? "toast-out" : "toast-in",
        toast.kind === "error" ? "border-danger-line" : toast.kind === "warning" ? "border-warning-line" : "border-line-strong")}>
      <Icon size={20} className={clsx("mt-0.5 shrink-0", tone, toast.kind === "success" && "success-pop")} aria-label={name} role="img" />
      <div className="min-w-0 flex-1">
        <p className="wrap-anywhere">{toast.message}</p>
        {toast.action && <button type="button" className="mt-1 text-sm font-semibold text-accent-text hover:underline" onClick={() => { close(); toast.action!.run(); }}>{toast.action.label}</button>}
      </div>
      <IconButton label="Dismiss" className="-my-1 -mr-1 !size-8" onClick={close}><X size={16} /></IconButton>
    </div>
  );
}
