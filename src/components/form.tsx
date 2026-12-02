"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import clsx from "clsx";
import { useEffect, useState, type ReactNode } from "react";
import { Controller, useForm, type FieldValues } from "react-hook-form";
import type { z } from "zod";
import { Modal } from "./feedback";
import { Button } from "./ui";

type Choice = { value: string; label: string };
export type Field = {
  name: string;
  label: string;
  type?: "text" | "email" | "password" | "url" | "number" | "date" | "time" | "textarea" | "select" | "checkbox" | "checklist";
  options?: Choice[] | ((values: FieldValues) => Choice[]);
  placeholder?: string;
  help?: string;
  half?: boolean;
  rows?: number;
  disabled?: boolean;
  hidden?: boolean;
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
};

export function Form({ fields, schema, defaults, submitLabel = "Save", onSubmit, onCancel, footer, onValues }: Props) {
  const { register, handleSubmit, watch, control, reset, formState: { errors, isSubmitting } } = useForm<FieldValues>({
    resolver: zodResolver(schema), defaultValues: defaults,
  });
  const values = watch();
  useEffect(() => {
    if (!onValues) return;
    const subscription = watch((v) => onValues(v));
    return () => subscription.unsubscribe();
  }, [watch, onValues]);
  return (
    <form noValidate onSubmit={handleSubmit(async (v) => { await onSubmit(v, () => reset(defaults)); })}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.filter((f) => !f.hidden).map((f) => {
          const options = typeof f.options === "function" ? f.options(values) : f.options ?? [];
          const error = errors[f.name]?.message as string | undefined;
          const id = `f-${f.name}`;
          const common = { id, disabled: f.disabled, "aria-invalid": !!error, className: clsx("control", error && "!border-danger") };
          return (
            <div key={f.name} className={f.half ? "" : "sm:col-span-2"}>
              {f.type === "checkbox" ? (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" id={id} disabled={f.disabled} className="mt-0.5 size-4 accent-[var(--accent)]" {...register(f.name)} />
                  <span>{f.label}</span>
                </label>
              ) : (
                <>
                  <label htmlFor={id} className="mb-1 block text-xs font-medium text-muted">{f.label}</label>
                  {f.type === "textarea" ? (
                    <textarea {...common} rows={f.rows ?? 3} placeholder={f.placeholder} {...register(f.name)} />
                  ) : f.type === "select" ? (
                    // The key re-applies the value when the available options change.
                    <select {...common} key={options.map((o) => o.value).join()} {...register(f.name)}>
                      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  ) : f.type === "checklist" ? (
                    <Controller control={control} name={f.name} render={({ field }) => {
                      const selected: string[] = field.value ?? [];
                      return (
                        <div id={id} className="max-h-40 overflow-y-auto rounded-lg border border-line p-1">
                          {options.length === 0 && <p className="px-2 py-1 text-sm text-muted">Nothing to choose from yet.</p>}
                          {options.map((o) => (
                            <label key={o.value} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-surface-2">
                              <input type="checkbox" className="size-4 accent-[var(--accent)]" disabled={f.disabled} checked={selected.includes(o.value)}
                                onChange={(e) => field.onChange(e.target.checked ? [...selected, o.value] : selected.filter((x) => x !== o.value))} />
                              {o.label}
                            </label>
                          ))}
                        </div>
                      );
                    }} />
                  ) : (
                    <input {...common} type={f.type ?? "text"} step={f.type === "number" ? "0.25" : undefined} min={f.type === "number" ? 0 : undefined} placeholder={f.placeholder}
                      autoComplete={f.type === "password" ? (f.name === "password" && defaults.current === undefined ? "current-password" : "new-password") : f.type === "email" ? "email" : undefined}
                      {...register(f.name)} />
                  )}
                </>
              )}
              {f.help && !error && <p className="mt-1 text-xs text-muted">{f.help}</p>}
              {error && <p className="mt-1 text-xs text-danger" role="alert">{error}</p>}
            </div>
          );
        })}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {footer && <div className="mr-auto">{footer}</div>}
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button type="submit" variant="primary" disabled={isSubmitting}>{isSubmitting ? "Saving…" : submitLabel}</Button>
      </div>
    </form>
  );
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
