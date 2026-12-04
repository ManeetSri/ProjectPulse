"use client";
/**
 * The one branded loading indicator. The static logo is drawn at once and stays whenever the
 * animation is not wanted (reduced motion) or cannot be had (player or file failed to load).
 * The player and the animation file are fetched only when a loader is actually on screen.
 */
import clsx from "clsx";
import { useEffect, useState, useSyncExternalStore, type ComponentType } from "react";
import { BrandLogo, BrandMark } from "./brand";

type Variant = "fullscreen" | "inline" | "compact";
type Player = ComponentType<{ src: string; loop: boolean; autoplay: boolean; className: string; subscriptions: { ready: () => void; error: () => void } }>;

const FILES = { default: "projectpulse-loader", ai: "projectpulse-ai-loader", fullscreen: "projectpulse-fullscreen-loader" } as const;
const BOX: Record<Variant, number> = { fullscreen: 232, inline: 96, compact: 44 };
// Inside the 512 unit canvas the symbol is 340 high; the full-screen lockup is 283 high.
const SYMBOL = 340 / 512, LOCKUP = 283 / 512;

const REDUCED = "(prefers-reduced-motion: reduce)";
const watchMotion = (changed: () => void) => {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
/** The server cannot know the preference, so it renders the still logo. */
const useReducedMotion = () => useSyncExternalStore(watchMotion, () => window.matchMedia(REDUCED).matches, () => true);

let player: Promise<Player> | null = null;
const loadPlayer = () => (player ??= import("./lottie-player").then((m) => m.LottieLight as unknown as Player).catch((e) => { player = null; throw e; }));

function Animation({ file, onState }: { file: string; onState: (state: "playing" | "failed") => void }) {
  const [Lottie, setLottie] = useState<Player | null>(null);
  useEffect(() => {
    let live = true;
    loadPlayer().then((component) => { if (live) setLottie(() => component); }, () => { if (live) onState("failed"); });
    return () => { live = false; };
  }, [onState]);
  if (!Lottie) return null;
  return <Lottie src={`/brand/animations/${file}.json`} loop autoplay className="pp-motion absolute inset-0" subscriptions={{ ready: () => onState("playing"), error: () => onState("failed") }} />;
}

export function ProjectPulseLoader({ variant = "inline", animation = "default", message, label = "Loading…", className }: {
  variant?: Variant;
  animation?: "default" | "ai";
  /** Shown under the loader and announced to screen readers. */
  message?: string;
  /** Announced when there is no visible message. */
  label?: string;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const [state, setState] = useState<"waiting" | "playing" | "failed">("waiting");
  const full = variant === "fullscreen";
  const size = BOX[variant];
  const file = animation === "ai" ? FILES.ai : full ? FILES.fullscreen : FILES.default;
  const lockup = file === FILES.fullscreen;
  const animated = !reduced && state !== "failed";
  return (
    <div role="status" aria-live="polite" data-loader={animated && state === "playing" ? "animated" : "static"}
      className={clsx("flex flex-col items-center justify-center text-center", full ? "pp-appear min-h-dvh gap-3 bg-bg p-6" : "gap-2", className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }} aria-hidden>
        {!(animated && state === "playing") && (
          <span className="absolute inset-0 flex items-center justify-center">
            {lockup ? <BrandLogo layout="stacked" height={Math.round(size * LOCKUP)} /> : <BrandMark size={Math.round(size * SYMBOL)} />}
          </span>
        )}
        {animated && <Animation file={file} onState={setState} />}
      </div>
      {message ? <p className="text-[13px] text-muted">{message}</p> : <span className="sr-only">{label}</span>}
    </div>
  );
}
