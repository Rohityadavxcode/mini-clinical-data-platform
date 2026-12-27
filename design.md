# Design System — CLINIQ DATA

**Brand:** CLINIQ DATA — *Privacy-First Clinical Research Platform*  
**Aesthetic:** Calm, minimal, high-trust healthcare SaaS (inspired by Linear, Vercel, Stripe, and Notion). Light surfaces, deep navy ink, restrained blue accents, zero gratuitous gradients or glassmorphism clutter.

## Color Tokens (`frontend/src/styles/tokens.css`)
| Token | Hex | Usage |
|---|---|---|
| `--color-primary` | `#2563EB` | Active navigation, primary actions, key chart series |
| `--color-primary-dark` | `#1D4ED8` | Hover / active states, accent text |
| `--color-bg` | `#F8FAFC` | Application canvas, table headers |
| `--color-surface` | `#FFFFFF` | Cards, sidebar, header, dialogs |
| `--color-text` | `#0F172A` | Headings, primary copy, KPI values |
| `--color-text-secondary` | `#64748B` | Subtitles, labels, metadata |
| `--color-border` | `#E2E8F0` | Subtle dividers and card strokes |
| `--color-success` | `#16A34A` | Healthy status, accepted rows, released counts |
| `--color-warning` | `#D97706` | Rejected/audited rows, suppression warnings |
| `--color-error` | `#DC2626` | Errors, API offline, failed pipeline runs |

## Typography
- Primary font: `Inter` (loaded via Google Fonts, system sans fallback).
- Monospace font: system monospace for Run IDs, Query IDs, SNOMED/LOINC codes, and paths.
- Numerical values use `font-variant-numeric: tabular-nums` (`.tabular`) so columns align cleanly.

## Reusable Component Inventory
- **Primitives (`src/components/common/ui.tsx`):** `Button`, `IconButton`, `StatusBadge`, `Tooltip`, `StatCard`, `ChartCard`, `SearchBar`, `FilterDropdown`, `EmptyState`, `ErrorState`, `LoadingSkeleton`, `Pagination`, `ConfirmationDialog`.
- **Tables (`src/components/common/DataTable.tsx`):** Typed generic table with built-in client pagination and empty state.
- **Motion (`src/components/common/CountUp.tsx` + `AppShell.tsx`):** Subtle one-time count-up, `layoutId` active sidebar pill, fade/slide route transitions (160–220 ms), wrapped in `<MotionConfig reducedMotion="user">`.
- **Shell (`src/components/layout/AppShell.tsx`):** Fixed desktop collapsible sidebar (248px / 72px), sticky translucent header with breadcrumb & live status badge, mobile slide-in drawer below `860px`.

## Responsive Breakpoints
- `> 1100px`: 4-column stat grids, 7-column pipeline flow, full sidebar.
- `860px – 1100px`: 2-column stat grids, 4-column pipeline flow.
- `<= 860px`: Mobile drawer sidebar, single-column chart grids, stacked topbar metadata.
- `<= 560px`: Single-column stat cards, scrollable tables, hidden secondary header timestamp.
