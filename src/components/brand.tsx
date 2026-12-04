/**
 * The ProjectPulse logo, drawn from the outlines of the approved artwork. Colours are theme
 * tokens (--brand-mark, --brand-word), so light, dark and system themes need no second file.
 * The same drawings exist as files in public/brand/logo/ for use outside the application.
 */
import clsx from "clsx";
import paths from "@/lib/brand/paths.json";

const { symbol, wordmark, lockup } = paths;

const Symbol = ({ transform }: { transform?: string }) => (
  <g fill="var(--brand-mark)" fillRule="evenodd" transform={transform}><path d={symbol.arc} /><path d={symbol.ribbon} /></g>
);

/** The standalone symbol, for tight spaces. Decorative unless given a label. */
export function BrandMark({ size = 28, label, className }: { size?: number; label?: string; className?: string }) {
  return (
    <svg viewBox={`0 0 ${symbol.width} ${symbol.height}`} width={Math.round((size * symbol.width) / symbol.height)} height={size}
      className={clsx("shrink-0", className)} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      <Symbol />
    </svg>
  );
}

// Side by side: the capitals are 42% of the symbol's height. Stacked: the proportions of the supplied lockup.
const ACROSS = { scale: (symbol.height * 0.42) / wordmark.height, gap: Math.round(symbol.width * 0.28) };
const STACK = { scale: lockup.symbolHeight / symbol.height, height: lockup.symbolHeight + lockup.gap + wordmark.height };

/** The symbol with the wordmark. `height` is the height of the whole logo. */
export function BrandLogo({ layout = "horizontal", height = 24, className }: { layout?: "horizontal" | "stacked"; height?: number; className?: string }) {
  const stacked = layout === "stacked";
  const box = stacked
    ? { width: wordmark.width, height: STACK.height }
    : { width: Math.ceil(symbol.width + ACROSS.gap + wordmark.width * ACROSS.scale), height: symbol.height };
  return (
    <svg viewBox={`0 0 ${box.width} ${box.height}`} width={Math.round((height * box.width) / box.height)} height={height}
      role="img" aria-label="ProjectPulse" className={clsx("max-w-full shrink-0", className)}>
      <Symbol transform={stacked ? `translate(${(wordmark.width - symbol.width * STACK.scale) / 2} 0) scale(${STACK.scale})` : undefined} />
      <path fill="var(--brand-word)" fillRule="evenodd" d={wordmark.d}
        transform={stacked ? `translate(0 ${lockup.symbolHeight + lockup.gap})` : `translate(${symbol.width + ACROSS.gap} ${(symbol.height - wordmark.height * ACROSS.scale) / 2}) scale(${ACROSS.scale})`} />
    </svg>
  );
}
