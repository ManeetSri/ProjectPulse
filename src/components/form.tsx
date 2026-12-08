"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import clsx from "clsx";
import { ChevronDown, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Controller, useForm, useWatch, type FieldValues } from "react-hook-form";
import type { z } from "zod";
import { passwordFill } from "@/lib/auth-messages";
import { Modal, useFeedback, useModalGuard } from "./feedback";
import { Button, Notice } from "./ui";

type Choice = { value: string; label: string; /** Shown under a radio choice. */ hint?: string };
export type Field = {
  name: string;
  label: string;
  type?: "text" | "email" | "password" | "url" | "number" | "date" | "time" | "textarea" | "select" | "checkbox" | "checklist" | "radio";
  options?: Choice[] | ((values: FieldValues) => Choice[]);
  placeholder?: string;
  help?: string;
  /** Shown in a warning box under the field, for a choice with consequences. */
  warning?: string;
  /** For number fields; quarter steps suit hours, whole numbers need "1". */
  step?: string;
  half?: boolean;
  rows?: number;
  disabled?: boolean;
  hidden?: boolean;
  required?: boolean;
  /** Starts a titled group of fields. */
  section?: string;
  /** Rarely needed: kept under "More options", where it still saves its value. */
  advanced?: boolean;
};

type Props = {
  fields: Field[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema: z.ZodType<any, any>;
  defaults: FieldValues;
  submitLabel?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onSubmit: (values: any, reset: () => void) => Promise<boolean | void>;
  onCancel?: () => void;
  footer?: ReactNode;
  /** Notified on every change, for dialogs whose options depend on a chosen value. */
  onValues?: (values: FieldValues) => void;
  /** Start with "More options" open, for example when it already holds something. */
  moreOpen?: boolean;
};

export function Form({ fields, schema, defaults, submitLabel = "Save", onSubmit, onCancel, footer, onValues, moreOpen }: Props) {
  const { register, handleSubmit, getValues, control, reset, formState: { errors, isSubmitting, isDirty } } = useForm<FieldValues>({
    resolver: zodResolver(schema), defaultValues: defaults,
  });
  const values = useWatch({ control }) as FieldValues;
  const guard = useModalGuard();
  useEffect(() => { guard?.setDirty(isDirty); }, [guard, isDirty]);
  // A dialog may replace its form with a result; the form that is gone has nothing left to lose.
  const lastGuard = useRef(guard);
  useEffect(() => { lastGuard.current = guard; }, [guard]);
  useEffect(() => () => lastGuard.current?.setDirty(false), []);
  // Outside a dialog, leaving the page with unsaved edits asks first.
  useUnsavedWarning(isDirty && !guard);
  useEffect(() => { onValues?.(getValues()); }, [values, onValues, getValues]);
  const visible = fields.filter((f) => !f.hidden);
  const basic = visible.filter((f) => !f.advanced), extra = visible.filter((f) => f.advanced);
  const [more, setMore] = useState(!!moreOpen);
  // An error is never left out of sight.
  const showMore = more || extra.some((f) => errors[f.name]);
  // A dialog that loaded data first mounts its form late; move the focus in then.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!guard || !form.current || form.current.contains(document.activeElement)) return;
    form.current.querySelector<HTMLElement>("input:not([type=checkbox]):not(:disabled), textarea:not(:disabled), select:not(:disabled)")?.focus();
    // Only when the form first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const field = (f: Field, index: number) => {
          const options = typeof f.options === "function" ? f.options(values) : f.options ?? [];
          const error = errors[f.name]?.message as string | undefined;
          const id = `f-${f.name}`;
          const describedBy = error ? `${id}-error` : f.help ? `${id}-help` : undefined;
          const common = { id, disabled: f.disabled, "aria-invalid": !!error, "aria-required": f.required || undefined, "aria-describedby": describedBy, className: "control" };
          return (
            <Fragment key={f.name}>
              {f.section && <h3 className={clsx("border-b border-line pb-1.5 text-xs font-semibold sm:col-span-2", index > 0 && "mt-2")}>{f.section}</h3>}
              <div className={f.half ? "min-w-0" : "min-w-0 sm:col-span-2"}>
                {f.type === "checkbox" ? (
                  <label className="flex items-start gap-2 text-[13px]">
                    <input type="checkbox" id={id} disabled={f.disabled} className="check mt-0.5" {...register(f.name)} />
                    <span>{f.label}</span>
                  </label>
                ) : (
                  <>
                    {/* A group of choices has no single control for a <label> to name. */}
                    {f.type === "checklist" || f.type === "radio"
                      ? <p id={`${id}-label`} className="mb-1 text-xs font-medium">{f.label}{f.required && <span aria-hidden className="ml-0.5 text-danger">*</span>}</p>
                      : <label htmlFor={id} className="mb-1 block text-xs font-medium">{f.label}{f.required && <span aria-hidden className="ml-0.5 text-danger">*</span>}</label>}
                    {f.type === "radio" ? (
                      <div role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={describedBy} aria-invalid={!!error} aria-required={f.required || undefined} className="space-y-1.5">
                        {options.map((o) => (
                          <label key={o.value} className="flex cursor-pointer items-start gap-2.5 rounded-md border border-line-strong px-3 py-2 hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40">
                            <input type="radio" value={o.value} disabled={f.disabled} className="check mt-0.5" {...register(f.name)} />
                            <span className="min-w-0"><span className="block text-[13px] font-medium">{o.label}</span>{o.hint && <span className="block text-xs text-muted">{o.hint}</span>}</span>
                          </label>
                        ))}
                      </div>
                    ) : f.type === "textarea" ? (
                      <textarea {...common} rows={f.rows ?? 3} placeholder={f.placeholder} {...register(f.name)} />
                    ) : f.type === "select" ? (
                      // The key re-applies the value when the available options change.
                      <select {...common} key={options.map((o) => o.value).join()} {...register(f.name)}>
                        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    ) : f.type === "checklist" ? (
                      <Controller control={control} name={f.name} render={({ field }) => <Checklist id={id} options={options} selected={field.value ?? []} onChange={field.onChange} disabled={f.disabled} />} />
                    ) : (
                      <input {...common} type={f.type ?? "text"} step={f.type === "number" ? f.step ?? "0.25" : undefined} min={f.type === "number" ? 0 : undefined} placeholder={f.placeholder}
                        autoComplete={f.type === "password" ? passwordFill(f.name, fields.map((x) => x.name)) : f.type === "email" ? "email" : undefined}
                        {...register(f.name)} />
                    )}
                  </>
                )}
                {f.help && !error && <p id={`${id}-help`} className="mt-1 text-xs text-muted">{f.help}</p>}
                {f.warning && <div className="mt-2"><Notice tone="warning">{f.warning}</Notice></div>}
                {error && <p id={`${id}-error`} className="mt-1 text-xs text-danger" role="alert">{error}</p>}
              </div>
            </Fragment>
          );
  };
  return (
    <form ref={form} noValidate onSubmit={handleSubmit(async (v) => {
      // A confirmed save becomes the new baseline, so it no longer counts as unsaved.
      if ((await onSubmit(v, () => reset(defaults))) === true) reset(getValues(), { keepValues: true });
    })}>
      <div className="grid grid-cols-1 gap-x-3 gap-y-3.5 sm:grid-cols-2">{basic.map(field)}</div>
      {extra.length > 0 && (
        <>
          <button type="button" aria-expanded={showMore} onClick={() => setMore(!showMore)} className="mt-3.5 flex items-center gap-1 text-[13px] font-medium text-accent-text hover:underline">
            <ChevronDown size={14} className={clsx("transition-transform", !showMore && "-rotate-90")} aria-hidden />{showMore ? "Fewer options" : "More options"}
          </button>
          {/* Hidden, not removed, so what is already there is saved either way. */}
          <div hidden={!showMore} className={clsx("mt-3 grid-cols-1 gap-x-3 gap-y-3.5 sm:grid-cols-2", showMore && "grid")}>{extra.map(field)}</div>
        </>
      )}
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {footer && <div className="mr-auto">{footer}</div>}
        {onCancel && <Button onClick={guard ? guard.requestClose : onCancel}>Cancel</Button>}
        <Button type="submit" variant="primary" disabled={isSubmitting}>{isSubmitting && <Loader2 size={14} className="animate-spin" aria-hidden />}{isSubmitting ? "Saving…" : submitLabel}</Button>
      </div>
    </form>
  );
}

function useUnsavedWarning(active: boolean) {
  const { confirm } = useFeedback();
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    // In-app navigation does not unload the page, so links are checked as they are clicked.
    const click = (e: MouseEvent) => {
      const link = (e.target as HTMLElement).closest?.("a[href]");
      if (!link || link.getAttribute("target") === "_blank" || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      const href = link.getAttribute("href")!;
      void confirm({ title: "Discard unsaved changes?", body: "What you have typed on this page has not been saved.", confirmLabel: "Discard", danger: true })
        .then((leave) => { if (leave) router.push(href); });
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => { window.removeEventListener("beforeunload", unload); document.removeEventListener("click", click, true); };
  }, [active, confirm, router]);
}

function Checklist({ id, options, selected, onChange, disabled }: { id: string; options: Choice[]; selected: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const [term, setTerm] = useState("");
  const shown = options.filter((o) => o.label.toLowerCase().includes(term.trim().toLowerCase()));
  return (
    <div id={id} role="group" aria-labelledby={`${id}-label`} className="rounded-md border border-line-strong bg-input">
      {options.length > 6 && <input aria-label="Search options" className="w-full border-b border-line bg-transparent px-2.5 py-1.5 text-[13px] outline-none" placeholder={`Search ${options.length} options`} value={term} onChange={(e) => setTerm(e.target.value)} />}
      <div className="max-h-40 overflow-y-auto p-1">
        {options.length === 0 && <p className="px-2 py-1 text-xs text-muted">Nothing to choose from yet.</p>}
        {options.length > 0 && shown.length === 0 && <p className="px-2 py-1 text-xs text-muted">No match.</p>}
        {shown.map((o) => (
          <label key={o.value} className="flex items-center gap-2 rounded px-2 py-1 text-[13px] hover:bg-hover">
            <input type="checkbox" className="check" disabled={disabled} checked={selected.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...selected, o.value] : selected.filter((x) => x !== o.value))} />
            {o.label}
          </label>
        ))}
      </div>
      {selected.length > 0 && <p className="border-t border-line px-2.5 py-1 text-[11px] text-muted">{selected.length} selected</p>}
    </div>
  );
}

/**
 * Lets something outside a form (an accepted suggestion) fill some of its fields. The form is
 * started again with what was typed so far plus the new values.
 */
export function useFormSeed<T extends FieldValues>(initial: T) {
  const [seed, setSeed] = useState({ n: 0, defaults: initial });
  const [values, setValues] = useState<T>(initial);
  const onValues = useCallback((v: FieldValues) => setValues((before) => (JSON.stringify(before) === JSON.stringify(v) ? before : { ...before, ...v })), []);
  const patch = (change: Partial<T>) => setSeed((s) => ({ n: s.n + 1, defaults: { ...s.defaults, ...values, ...change } }));
  return { key: seed.n, defaults: seed.defaults, values, onValues, patch };
}

/** A button that opens a form in a dialog and closes it when the submit succeeds. */
export function FormButton({ label, title, variant, small, wide, children, onOpenChange, ...form }: Omit<Props, "onCancel"> & {
  label: ReactNode; title: string; variant?: "primary" | "secondary" | "ghost" | "danger"; small?: boolean; wide?: boolean;
  children?: ReactNode; onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpenState] = useState(false);
  const setOpen = (v: boolean) => { setOpenState(v); onOpenChange?.(v); };
  return (
    <>
      <Button variant={variant} small={small} onClick={() => setOpen(true)}>{label}</Button>
      {open && (
        <Modal title={title} wide={wide} onClose={() => setOpen(false)}>
          {children}
          <Form {...form} onCancel={() => setOpen(false)} onSubmit={async (v, reset) => {
            if ((await form.onSubmit(v, reset)) !== false) setOpen(false);
          }} />
        </Modal>
      )}
    </>
  );
}
