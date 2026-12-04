# ProjectPulse — Signature Lottie Loading Animation Package

## Overview
This package contains production-ready Bodymovin/Lottie JSON animations, static vector assets (SVG), and a preview GIF for **ProjectPulse** (`Concept 01: The Nexus Flow`).

## Files Included
- `projectpulse-loader.json` — Primary application loader (centred Nexus Flow symbol, transparent background).
- `projectpulse-fullscreen-loader.json` — Full-screen loader composition with brand mark bar underneath.
- `projectpulse-ai-loader.json` — AI processing loader variation with slightly more expressive inner pulse cadence.
- `projectpulse-static.svg` — Static standalone Nexus Flow vector symbol for reduced-motion (`prefers-reduced-motion: reduce`) and crisp vector rendering.
- `projectpulse-static-black.svg` / `projectpulse-static-white.svg` — Monochrome compatible static vector assets.
- `projectpulse-loader-preview.gif` — Looping visual preview GIF.

## Technical Specifications
- **Canvas Dimensions:** `512 × 512 px`
- **Frame Rate:** `30 FPS`
- **Loop Duration:** `105 frames` (`3.5 seconds` seamless infinite loop)
- **Background:** Transparent (`assets: []`, native vector shapes)
- **Brand Colours:**
  - Deep Emerald Green: `#1A4D3A` (`rgb(26, 77, 58)`)
  - Soft Sage Accent: `#6B8E7B` (`rgb(107, 142, 123)`)
  - Charcoal Wordmark Reference: `#222629` (`rgb(34, 38, 41)`)

## File Sizes
- `projectpulse-ai-loader.json`: `3,078 bytes`
- `projectpulse-fullscreen-loader.json`: `4,106 bytes`
- `projectpulse-loader-preview.gif`: `108,459 bytes`
- `projectpulse-loader.json`: `3,081 bytes`
- `projectpulse-static-black.svg`: `809 bytes`
- `projectpulse-static-white.svg`: `809 bytes`
- `projectpulse-static.svg`: `809 bytes`

## React / Next.js Integration & Reduced Motion Guidance

```tsx
"use client";

import React, { useEffect, useState } from "react";
import Lottie from "lottie-react";
import primaryLoader from "./projectpulse-loader.json";

export function ProjectPulseLoader() {
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  if (reducedMotion) {
    return (
      <img
        src="/brand/projectpulse-static.svg"
        alt="ProjectPulse"
        width={64}
        height={64}
      />
    );
  }

  return (
    <Lottie
      animationData={primaryLoader}
      loop
      autoplay
      style={{ width: 64, height: 64 }}
    />
  );
}
```
