"use client";
import clsx from "clsx";
import { X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "./ui";

type ConfirmOptions = { title: string; body?: string; confirmLabel?: string; danger?: boolean };
/** A confirmation with a text field. `mustEqual` requires typing that exact text. */
type PromptOptions = ConfirmOptions & { inputLabel: string; mustEqual?: string };
type Feedback = {
  toast: (message: string, kind?: "success" | "error") => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
};

const Ctx = createContext<Feedback | null>(null);
export function useFeedback() {
  const value = useContext(Ctx);
  if (!value) throw new Error("FeedbackProvider is missing");
  return value;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const dialog = ref.current;
    if (mounted && dialog && !dialog.open) dialog.showModal();
  }, [mounted]);
  if (!mounted) return null;
  return createPortal(
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }} aria-label={title}
      className={clsx("m-auto max-h-[92vh] w-[calc(100vw-1.5rem)] rounded-xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/50", wide ? "max-w-2xl" : "max-w-lg")}>
      <div className="flex max-h-[92vh] flex-col">
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-muted hover:bg-surface-2" aria-label="Close"><X size={18} /></button>
        </header>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </dialog>,
    document.body,
  );
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; message: string; kind: string }[]>([]);
  const [pending, setPending] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const next = useRef(0);

  const toast = useCallback<Feedback["toast"]>((message, kind = "success") => {
    const id = ++next.current;
    setToasts((t) => [...t, { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 7000 : 3500);
  }, []);
  const confirm = useCallback<Feedback["confirm"]>((options) => new Promise((resolve) => setPending({ ...options, resolve })), []);
  const answer = (ok: boolean) => { pending?.resolve(ok); setPending(null); };
  const [asking, setAsking] = useState<(PromptOptions & { resolve: (value: string | null) => void }) | null>(null);
  const [typed, setTyped] = useState("");
  const prompt = useCallback<Feedback["prompt"]>((options) => new Promise((resolve) => { setTyped(""); setAsking({ ...options, resolve }); }), []);
  const reply = (value: string | null) => { asking?.resolve(value); setAsking(null); };

  return (
    <Ctx.Provider value={{ toast, confirm, prompt }}>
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
            <label className="mb-1 block text-xs font-medium text-muted" htmlFor="prompt-input">{asking.inputLabel}</label>
            <input id="prompt-input" autoFocus className="control" maxLength={500} autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
            <div className="mt-5 flex justify-end gap-2">
              <Button onClick={() => reply(null)}>Cancel</Button>
              <Button type="submit" variant={asking.danger ? "danger" : "primary"} disabled={!!asking.mustEqual && typed !== asking.mustEqual}>{asking.confirmLabel ?? "Confirm"}</Button>
            </div>
          </form>
        </Modal>
      )}
      {/* popover renders in the top layer, so toasts stay visible above open dialogs */}
      <Toasts items={toasts} />
    </Ctx.Provider>
  );
}

function Toasts({ items }: { items: { id: number; message: string; kind: string }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el?.showPopover) return;
    if (el.matches(":popover-open")) el.hidePopover();
    if (items.length) el.showPopover();
  }, [items]);
  return (
    <div ref={ref} popover="manual" aria-live="polite" className="fixed inset-auto right-4 bottom-4 m-0 w-80 max-w-[calc(100vw-2rem)] border-0 bg-transparent p-0">
      <div className="flex flex-col gap-2">
        {items.map((t) => (
          <div key={t.id} role={t.kind === "error" ? "alert" : "status"}
            className={clsx("rounded-lg border border-line bg-surface px-4 py-3 text-sm text-ink shadow-lg border-l-4", t.kind === "error" ? "border-l-danger" : "border-l-success")}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
