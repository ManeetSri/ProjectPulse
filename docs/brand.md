# Brand: logo, icons and loading animation

## What was supplied, and what is used

| Supplied | Kept as | Used for |
|---|---|---|
| Application icon (image) | `brand/source/app-icon.webp` | `logo.png`, `icon-192.png`, `icon-512.png`; colours of the favicon and home-screen icons |
| Lockup with wordmark (image) | `brand/source/logo-lockup.webp` | Wordmark outline and the stacked proportions |
| Standalone symbol (image) | `brand/source/symbol.webp` | Symbol outline |
| `projectpulse-loader.json`, `-ai-loader.json`, `-fullscreen-loader.json` | `brand/source/animation/` | Timing and movement of the loaders; their drawing is not used |
| `projectpulse-static.svg`, `-static-black.svg`, `-static-white.svg` | `brand/source/animation/` | Not used |
| `projectpulse-loader-preview.gif`, `README.md` | `brand/source/animation/` | Reference only |

The supplied animation files and static SVGs draw different marks from the three logo images: the Lottie files render as a rough leaf-like outline that is faint on dark backgrounds, and the SVGs show a spiral variant. On 4 December 2026 the decision was to match the logo images. The originals are unchanged.

The logo images are raster files, so the outlines in `src/lib/brand/paths.json` were traced from them (0.2% of the symbol's pixels and 0.6% of the wordmark's differ from the source). If you have the original vector artwork, replace the paths in that file and run `npm run icons`. The images carry an image generator's watermark in one corner; it is outside every area used.

## Generated files

`npm run icons` (`scripts/icons.mjs`) writes all of these. Do not edit them by hand.

| File | Used by |
|---|---|
| `public/brand/logo/projectpulse-symbol-{light,dark}.svg` | For use outside the application |
| `public/brand/logo/projectpulse-logo-{light,dark}.svg` | Side by side; for use outside the application |
| `public/brand/logo/projectpulse-logo-stacked-{light,dark}.svg` | Stacked; for use outside the application |
| `public/favicon.ico` (16, 32, 48) | `src/app/layout.tsx` |
| `public/icons/favicon.svg`, `favicon-16x16.png`, `favicon-32x32.png` | `src/app/layout.tsx` |
| `public/apple-touch-icon.png` (180) | `src/app/layout.tsx` |
| `public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | `src/app/manifest.ts`; `icon-192.png` also in `public/firebase-messaging-sw.js` |
| `public/icons/badge.png` | `public/firebase-messaging-sw.js` |
| `public/icons/logo.png` (128) | Email header (`src/lib/email/layout.ts`, `supabase/templates/*.html`) |
| `public/brand/animations/projectpulse-{loader,fullscreen-loader,ai-loader}.json` | `src/components/loader.tsx` |

Icon addresses are unchanged from before, so email already sent and templates already pasted into Supabase show the new icon once deployed. Inside the application the logo is not loaded from these files: `src/components/brand.tsx` draws the same outlines inline so it follows the theme.

"light" and "dark" name the theme a file is made for.

## Colours

| Token | Light theme | Dark theme |
|---|---|---|
| `--brand-mark` | emerald `#1a4d3a` | sage `#6b8e7b` |
| `--brand-word` | charcoal `#222629` | `#edeff2` (white in the exported files) |
| `--accent` | `#1a4d3a` | `#6b8e7b` |

Emerald, sage and charcoal come from the supplied palette. Hover, soft and line shades of the accent are tints of them (`src/app/globals.css`). The application icon's own colours are read from its image. Status colours and chart series are unchanged. The wordmark exists only as artwork; interface text still uses Inter.

## Logo use

- `BrandLogo` (side by side): sidebar, workspace list, invitation, privacy and terms, email confirmation, setup.
- `BrandLogo layout="stacked"`: sign in, sign up, forgot and reset password.
- `BrandMark` (symbol only): collapsed sidebar, workspace list on phones.
- Keep clear space of at least a quarter of the symbol's width around the logo, and never set its width and height independently.

## Loading

`ProjectPulseLoader` in `src/components/loader.tsx`:

```tsx
<ProjectPulseLoader variant="compact" message="Loading preview…" />
<ProjectPulseLoader animation="ai" message="Analysing the bug report…" />
```

| Situation | What is shown |
|---|---|
| Opening a workspace (`src/app/w/loading.tsx`) | Full-screen animation with the wordmark |
| A workspace page with no placeholder of its own | Inline animation |
| File preview | Compact animation |
| AI generation, including workspace planning | AI animation with what was asked for (`src/lib/ai/waiting.ts`) |
| Tables, board, dashboard, drawers, dialogs | Existing skeletons |
| Buttons and quick actions | Existing small spinner |

The player (`lottie-react`, light build, re-exported alone by `src/components/lottie-player.ts` so the full engine is not bundled; about 51 kB compressed) and the animation file are fetched only when a loader is on screen. The still logo shows first, and stays when the device asks for reduced motion or either fetch fails. No progress figure is shown, because none is known.
