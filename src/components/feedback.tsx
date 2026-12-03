"use client";
import clsx from "clsx";
import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, IconButton } from "./ui";

type ConfirmOptions = { title: string; body?: string; confirmLabel?: string; danger?: boolean };
/** A confirmation with a text field. `mustEqual` requires typing that exact text. */
type PromptOptions = ConfirmOptions & { inputLabel: string; mustEqual?: string };
type Feedback = {
  toast: (message: string, kind?: "success" | "error") => void;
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
  /** "drawer" slides in from the right, "nav" from the left, "command" sits near the top. */
  variant?: "dialog" | "drawer" | "nav" | "command";
  actions?: ReactNode;
};

export function Modal({ title, label, onClose, children, wide, description, variant = "dialog", actions }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mounted, setMounted] = useState(false);
  const [asking, setAsking] = useState(false);
  const dirty = useRef(false);
  const pressed = useRef<EventTarget | null>(null);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const dialog = ref.current;
    if (!mounted || !dialog) return;
    const before = document.activeElement as HTMLElement | null;
    if (!dialog.open) {
      dialog.showModal();
      // Forms start on their first field; panels start on themselves rather than on the first button.
      const field = dialog.querySelector<HTMLElement>("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not(:disabled), textarea:not(:disabled), select:not(:disabled)");
      if (variant === "drawer" || variant === "nav") dialog.focus();
      else field?.focus();
    }
    return () => { if (before?.isConnected) before.focus(); };
  }, [mounted, variant]);
  const requestClose = useCallback(() => { if (dirty.current) setAsking(true); else onClose(); }, [onClose]);
  const setDirty = useCallback((value: boolean) => { dirty.current = value; if (!value) setAsking(false); }, []);
  if (!mounted) return null;
  const name = label ?? (typeof title === "string" ? title : "Dialog");
  return createPortal(
    <dialog ref={ref} tabIndex={-1} aria-label={name} onCancel={(e) => { e.preventDefault(); requestClose(); }}
      onPointerDown={(e) => { pressed.current = e.target; }}
      // Only a click that starts and ends on the backdrop closes; dragging a selection out does not.
      onClick={(e) => { if (e.target === ref.current && pressed.current === ref.current) requestClose(); }}
      className={clsx("overflow-hidden outline-none border-line-strong bg-surface p-0 text-ink shadow-pop backdrop:bg-black/55",
        variant === "dialog" && clsx("anim-pop m-auto max-h-[92dvh] w-[calc(100vw-1.5rem)] rounded-lg border", wide ? "max-w-2xl" : "max-w-md"),
        variant === "command" && "anim-pop mx-auto mt-[10dvh] mb-auto max-h-[76dvh] w-[calc(100vw-1.5rem)] max-w-xl rounded-lg border",
        variant === "drawer" && "anim-drawer mr-0 ml-auto h-dvh max-h-dvh w-full max-w-4xl border-l",
        variant === "nav" && "anim-nav mr-auto ml-0 h-dvh max-h-dvh w-72 max-w-[85vw] border-r")}>
      <div className={clsx("flex flex-col", variant === "drawer" || variant === "nav" ? "h-dvh" : variant === "command" ? "max-h-[76dvh]" : "max-h-[92dvh]")}>
        {variant !== "command" && variant !== "nav" && (
          <header className="flex items-center gap-3 border-b border-line px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-semibold">{title}</h2>
              {description && <p className="text-xs text-muted">{description}</p>}
            </div>
            {actions}
            <IconButton label="Close" onClick={requestClose}><X size={16} /></IconButton>
          </header>
        )}
        <GuardCtx.Provider value={{ setDirty, requestClose }}>
          <div className={clsx("min-h-0 flex-1 overflow-y-auto", (variant === "dialog" || variant === "drawer") && "p-4 sm:p-5")}>{children}</div>
        </GuardCtx.Provider>
        {asking && (
          <div role="alertdialog" aria-label="Discard changes?" className="anim-pop flex flex-wrap items-center justify-end gap-2 border-t border-warning-line bg-warning-soft px-4 py-3">
            <p className="mr-auto text-[13px] text-warning">You have unsaved changes.</p>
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

type Toast = { id: number; message: string; kind: string };

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [pending, setPending] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const next = useRef(0);
  const [announcement, setAnnouncement] = useState<Announcement>(null);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback<Feedback["toast"]>((message, kind = "success") => {
    const id = ++next.current;
    setToasts((t) => [...t.slice(-3), { id, message, kind }]);
    setAnnouncement({ id, text: message, urgent: kind === "error" });
    setTimeout(() => dismiss(id), kind === "error" ? 7000 : 3500);
  }, [dismiss]);
  const confirm = useCallback<Feedback["confirm"]>((options) => new Promise((resolve) => setPending({ ...options, resolve })), []);
  const answer = (ok: boolean) => { pending?.resolve(ok); setPending(null); };
  const [asking, setAsking] = useState<(PromptOptions & { resolve: (value: string | null) => void }) | null>(null);
  const [typed, setTyped] = useState("");
  const prompt = useCallback<Feedback["prompt"]>((options) => new Promise((resolve) => { setTyped(""); setAsking({ ...options, resolve }); }), []);
  const reply = (value: string | null) => { asking?.resolve(value); setAsking(null); };

  return (
    <Ctx.Provider value={{ toast, confirm, prompt }}>
    <AnnounceCtx.Provider value={announcement}>
      {children}
      {pending && (
        <Modal title={pending.title} onClose={() => answer(false)}>
          {pending.body && <p className="text-[13px] text-muted">{pending.body}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => answer(false)}>Cancel</Button>
            <Button variant={pending.danger ? "danger" : "primary"} onClick={() => answer(true)}>{pending.confirmLabel ?? "Confirm"}</Button>
          </div>
        </Modal>
      )}
      {asking && (
        <Modal title={asking.title} onClose={() => reply(null)}>
          <form onSubmit={(e) => { e.preventDefault(); if (!asking.mustEqual || typed === asking.mustEqual) reply(typed); }}>
            {asking.body && <p className="mb-3 text-[13px] text-muted">{asking.body}</p>}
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
      <Toasts items={toasts} dismiss={dismiss} />
      <LiveRegion />
    </AnnounceCtx.Provider>
    </Ctx.Provider>
  );
}

function Toasts({ items, dismiss }: { items: Toast[]; dismiss: (id: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el?.showPopover) return;
    if (el.matches(":popover-open")) el.hidePopover();
    if (items.length) el.showPopover();
  }, [items]);
  return (
    <div ref={ref} popover="manual" className="fixed inset-auto right-4 bottom-4 m-0 w-88 max-w-[calc(100vw-2rem)] border-0 bg-transparent p-0">
      <div className="flex flex-col gap-2">
        {items.map((t) => (
          <div key={t.id} className="anim-pop flex items-start gap-2.5 rounded-lg border border-line-strong bg-elevated py-2.5 pr-2 pl-3 text-[13px] text-ink shadow-pop">
            {t.kind === "error" ? <AlertCircle size={16} className="mt-0.5 shrink-0 text-danger" aria-label="Error" role="img" /> : <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" aria-label="Success" role="img" />}
            <p className="min-w-0 flex-1 break-words">{t.message}</p>
            <IconButton label="Dismiss" className="!size-6" onClick={() => dismiss(t.id)}><X size={13} /></IconButton>
          </div>
        ))}
      </div>
    </div>
  );
}
