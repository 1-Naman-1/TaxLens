# TaxLens India — Visual & UI Style Guide

Design philosophy: **Linear, Raycast, Vercel**. TaxLens India is a serious professional Indian income-tax research workspace — restrained, high-contrast, crisp, and legible for dense statutory analysis.

---

## 1. Color Tokens (Restrained Neutral Monochrome)

| Token | Hex | Usage |
| --- | --- | --- |
| `--bg-canvas` | `#FAFAFA` | Primary application canvas |
| `--bg-surface` | `#FFFFFF` | Cards, primary reading pane, inputs, drawers |
| `--bg-subtle` | `#F4F4F5` | Sidebar, secondary panels, code/citation blocks, hover states |
| `--bg-active` | `#E4E4E7` | Active navigation item background (subtle fill) |
| `--border-hairline` | `#E4E4E7` | Standard `1px` crisp structural borders |
| `--border-strong` | `#D4D4D8` | Input borders and focused container edges |
| `--text-primary` | `#09090B` | Headings, body copy, statutory quotes |
| `--text-secondary` | `#52525B` | Labels, metadata, helper guidance |
| `--text-muted` | `#71717A` | Timestamps, placeholders, empty-state descriptions |
| `--accent-solid` | `#18181B` | Primary action buttons (`Sign in`, `Start Research`) |
| `--accent-solid-hover` | `#27272A` | Primary button hover |
| `--accent-contrast` | `#FFFFFF` | Text on `--accent-solid` |
| `--status-caution-bg` | `#FEFCE8` | Legal caveats, missing-fact alerts, unverified notices |
| `--status-caution-border` | `#EAB308` (at 35% opacity) | Subtle caveat border |
| `--status-caution-text` | `#854D0E` | Readable muted amber text |
| `--status-error-bg` | `#FEF2F2` | Auth errors, API failures |
| `--status-error-border` | `#FCA5A5` | Error box border |
| `--status-error-text` | `#991B1B` | Error message text |

### Strict Visual Prohibitions (PRD Section 11.1 & 11.3)
- **NO** purple/indigo AI gradients or shimmering AI badges.
- **NO** neon accents, glow effects, or heavy multi-layered drop shadows.
- **NO** decorative AI illustrations, sparkles, or mascot graphics.
- **NO** misleading green `"Verified"` badges simply because a URL exists. Verification status badges must only reflect genuine source-check states (and remain neutral/muted until Phase 2–7 checks are implemented).

---

## 2. Typography

- **UI Sans:** `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`
- **Monospace (citations, section numbers, timestamps, hashes):** `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace`

| Role | Size / Line-Height | Weight | Tracking |
| --- | --- | --- | --- |
| Page Title | `20px / 28px` | `600` | `-0.02em` |
| Section Heading | `14px / 20px` | `600` | `-0.01em` |
| Card / Label Heading | `12px / 16px` | `600` | `0.02em` (uppercase optional for micro-labels) |
| Legal Body Text | `14px / 23px` (`~1.65`) | `400` | `0` |
| Statutory Quote | `13.5px / 22px` | `400` | `0`, max width `68ch` |
| Metadata / Caption | `12px / 16px` | `400` | `0` |

---

## 3. Layout, Borders, Spacing & Accessibility

- **Borders:** `1px solid #E4E4E7` divides sidebar, main workspace, and collapsible source evidence drawer. Prefer crisp 1px borders over drop shadows.
- **Radius:** `6px` (`rounded-md`) for inputs/buttons/small badges; `8px` (`rounded-lg`) for panels and cards.
- **Spacing:** `4px` base grid (`p-3`, `p-4`, `p-6`, `gap-4`, `gap-6`).
- **Reading Measure:** Limit long prose/analysis containers to `max-w-3xl` (`~68–72ch`) for comfortable scanning of Indian income-tax provisions.
- **Keyboard & Focus:** Every interactive element uses `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1`.
- **Persistent Disclaimer:** A slim, non-intrusive footer or bottom strip remains visible across authenticated views reminding the user that TaxLens India is an AI-assisted research tool requiring verification by a qualified Chartered Accountant.
