import Image from "next/image";

/** The ProjectPulse logo. Decorative: the name is always written or labelled beside it. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return <Image src="/icons/logo.png" alt="" width={size} height={size} unoptimized priority className="shrink-0" />;
}
