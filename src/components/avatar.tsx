"use client";
import clsx from "clsx";
import { createContext, useContext, useState } from "react";
import { initials } from "@/lib/format";

/** Pictures by display name, for the people the current workspace can see. */
export const AvatarImages = createContext<Record<string, string>>({});

const COLOURS = ["bg-accent-soft text-accent-text", "bg-info-soft text-info", "bg-warning-soft text-warning", "bg-selected text-ink"];

/** A person's picture, or their initials when they have none or it cannot be loaded. */
export function Avatar({ name, size = 24, className, src }: { name: string; size?: number; className?: string; src?: string }) {
  const images = useContext(AvatarImages);
  const url = src ?? images[name];
  const [broken, setBroken] = useState("");
  const base = clsx("inline-flex shrink-0 rounded-full border border-line", className);
  if (url && broken !== url) {
    // A plain <img>: the source is a permission-checked redirect to a short-lived link.
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt="" aria-hidden title={name} src={url} width={size} height={size} onError={() => setBroken(url)} className={clsx(base, "object-cover")} style={{ width: size, height: size }} />;
  }
  const hash = [...name].reduce((n, c) => n + c.charCodeAt(0), 0);
  return (
    <span className={clsx(base, "items-center justify-center font-semibold", COLOURS[hash % COLOURS.length])} style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.4)) }} title={name} aria-hidden>
      {initials(name)}
    </span>
  );
}

export const avatarUrl = (userId: string, path: string) => `/api/avatars/${userId}?v=${encodeURIComponent(path.split("/").pop() ?? "")}`;
