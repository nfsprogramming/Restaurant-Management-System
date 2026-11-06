# Obsidian Restaurant Intelligence Platform — UI/UX Transformation
## Product Requirements Document

## Overview
- **Summary**: Complete transformation of the existing Restaurant Management System frontend into a premium, production-grade Restaurant Intelligence Platform. The redesign spans the entire application shell, design system, every admin/staff/customer page, and introduces new operational intelligence UX patterns (Attention Queue, Command Palette, Evidence Drawer, Operational Status Bar, and enhanced page hierarchies).
- **Purpose**: Evolve the product from a CRUD-style restaurant management dashboard into a cohesive operational intelligence platform that communicates State → Context → Priority → Evidence → Action on every screen. Every major UX pattern must answer: What is happening? → What needs attention? → Why is it happening? → What can I do next?
- **Target Users**: ADMIN operators, STAFF (front-of-house + kitchen), and CUSTOMER storefront users. Primary emphasis is the ADMIN/STAFF operational workspace.

---

## Goals
1. Implement the **Obsidian Restaurant Intelligence Design System**: dark-first, precise, calm, premium, technical, warm, minimal, data-rich, human.
2. Redesign the **Global Application Shell** with role-aware grouped navigation, collapsible sidebar, global status bar, integrated search, and refined top bar.
3. Redesign **every staff/admin page** from card-wall layouts into narrative, operational hierarchies: Operational State → Pressure → Attention → Live Operations → Trends → Intelligence.
4. Introduce **Attention Queue UX** — a shared pattern for surfacing items that need review with What/Why/Source/Freshness/Action.
5. Introduce **Global Command Palette** (⌘/Ctrl + K) with role-filtered navigation and actions.
6. Introduce **Evidence Drawer UX** — a signature "Why?" interaction for intelligence claims.
7. Introduce **Global Operational Status** — LIVE / DEGRADED / OFFLINE / STALE / SYNCING state propagated consistently.
8. Implement unified **Loading / Empty / Error / Stale state** patterns across every screen with real data freshness metadata.
9. Implement **Light Mode** as a properly designed sibling theme (not a simple inversion).
10. Deliver **Responsive UX** across Desktop / Tablet / Mobile with priority-first mobile adaptation.
11. Meet strong **Accessibility** standards: contrast, keyboard navigation, focus management, ARIA semantics, motion reduction, non-color status signals.
12. Preserve **every existing backend contract, RBAC rule, and user workflow**. No removal of functionality. No client-side duplication of business logic.

---

## Non-Goals
- No creation of new backend API endpoints, database tables, or business logic. All intelligence surfaces use only data currently available via the existing backend contracts (GET /api/v1/dashboard, /kitchen/orders, /reports/sales, /tables, /orders, /menu, /billing, /notifications, /users).
- No fake charts, fake numbers, fake realtime, or fabricated AI scores. Where the design directive references "Novelties 1–10", only implement the visual/UX layer if the data actually exists in the API; otherwise render an explicit Intelligence Unavailable / Insufficient Data empty state.
- No introduction of heavy 3rd-party dependencies (chart libraries, animation libraries, UI kits) without explicit necessity. Prefer custom, lightweight implementations on top of the existing React + React Router stack.
- No new route modules for features not in the backend (Reservations, Inventory standalone, Copilot, Digital Twin, Settings hub are out of scope unless the backend supports them — audit currently shows they are absent).
- No desktop-only redesign. Mobile responsiveness is a hard requirement.

---

## Background & Context
### Current Frontend Architecture (Audit 2026-10-02)
- **Stack**: React 19, React Router 7, TypeScript 6, Vite 8, Vitest 5, oxlint.
- **Dependencies**: Only react, react-dom, react-router-dom. No UI kit, no charting lib, no state management lib.
- **Files audited**:
  - Design tokens: [index.css](file:///e:/Restuarant%20Management%20System/frontend/src/index.css) (1044 lines) — tokens partially aligned with Obsidian palette (#080808 bg, #E53935 red, #FF8A00 orange, Inter font)
  - Page styles: [pages.css](file:///e:/Restuarant%20Management%20System/frontend/src/styles/pages.css) (542 lines) — kitchen KDS, table tiles, order rows, reports, mini/rank lists
  - Layout: [AppShell.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/components/layout/AppShell.tsx), [Sidebar.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/components/layout/Sidebar.tsx), [TopBar.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/components/layout/TopBar.tsx), [MobileNav.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/components/layout/MobileNav.tsx), [navConfig.ts](file:///e:/Restuarant%20Management%20System/frontend/src/components/layout/navConfig.ts)
  - UI components: [Button.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/components/ui/Button.tsx), [Cards.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/components/ui/Cards.tsx), [Fields.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/components/ui/Fields.tsx), [Overlays.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/components/ui/Overlays.tsx), [Icons.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/components/ui/Icons.tsx)
  - Routes: [routes/index.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/routes/index.tsx) — 14 staff/admin + 4 customer pages
  - Pages audited in depth: DashboardPage, OrdersPage, KitchenPage, LoginPage

### Current Navigation Model (from navConfig.ts)
Staff/ADMIN see 3 groups:
- **Operations**: Dashboard, Orders, Kitchen, Tables, Menu, Billing
- **Administration** (ADMIN only): Users & Roles
- **Insights**: Reports, Notifications

Customer sees none (bottom-nav storefront).

### Existing UX Strengths to Preserve
1. RBAC-aware navigation and route gating (RealtimeIndicator, ApiStatus already exist in TopBar).
2. Strong realtime foundation: SSE/WS channels exist via [realtime-provider.tsx](file:///e:/Restuarant%20Management%20System/frontend/src/realtime/realtime-provider.tsx).
3. Polling + realtime dual-update pattern already in Dashboard/Orders/Kitchen.
4. Role-gated pages and component-level `hasRole()` checks already present.
5. Empty, error, loading states with skeletons — already present but need visual elevation and consistency.
6. Status badges with tone system (Tone type in utils/status.ts).
7. Drawer/Modal components already present, keyboard escape and focus traps partially implemented.

### Existing UX Gaps Addressed by This Spec
1. Dashboard is a card-wall of 4 stat cards + 2 panels → needs Operational State / Pressure / Attention / Live hierarchy.
2. Orders page is filter-tabs + data table → needs narrative grouping (Active/Preparing/Ready/Completed/History) and operational context.
3. Kitchen is 4-column KDS → correct pattern, but needs density, elapsed-time/priority, and visual pressure indicators.
4. Shell has no Status Bar, no Command Palette, no Attention Queue, no Evidence pattern.
5. Light mode absent.
6. Navigation groups exist (Operations/Admin/Insights) but sidebar visual lacks the depth/shaping of Obsidian direction.
7. State blocks (Empty/Loading/Error) exist but are generic and lack freshness/context metadata.
8. Stale-data and offline UX are entirely absent.

---

## Functional Requirements

### Design System Foundation
- **FR-1**: Centralize Obsidian design tokens in `index.css` with complete coverage: colors (dark + light), spacing 4-8-12-16-20-24-32-40-48 scale, radius hierarchy (sm/md/lg/pill with usage mapping to page-sections / cards / dialogs / floating / tables / nav), typography scale (Display/Page Title/Section Title/Card Title/Body/Secondary/Caption/Metric/Monospace), z-index scale, breakpoints (≥1024 desktop, 640–1023 tablet, ≤639 mobile), motion durations with `prefers-reduced-motion` honored.
- **FR-2**: Light mode theme via `data-theme="light"` or `@media (prefers-color-scheme: light)` with warm off-white bg, soft charcoal text, warm gray surfaces, controlled red/orange accents, low-contrast borders, minimal shadows. Must feel like the same product.
- **FR-3**: Comprehensive component state coverage: every interactive component supports default / hover / focus / active / disabled / loading / success / error / selected / readonly visual states.
- **FR-4**: Shared intelligence/signal label visual language: LIVE, OBSERVED, HISTORICAL, PREDICTED, DERIVED, RECOMMENDATION, STALE, DEGRADED, OFFLINE, UNAVAILABLE, INSUFFICIENT DATA — each rendered consistently across the product.

### Global Shell & Navigation
- **FR-5**: Redesign `AppShell.tsx` with an operational status bar integrated into the shell (position: immediately below TopBar OR within TopBar — whichever produces visual coherence), showing connection state + data freshness.
- **FR-6**: Enhance `Sidebar.tsx` with:
  - Explicit grouped section labels (Operations / Business / Insights — using only groups that actually have content; Intelligence group only if we create the dashboard-level intelligence panel as a conceptual grouping without new routes)
  - Smooth expand/collapse animation preserving tooltips when collapsed
  - Improved active-state styling aligned with Obsidian shape/depth language (not current orange underline only)
  - Collapsed width and expanded width matched to tokens
- **FR-7**: Enhance `TopBar.tsx` with:
  - Brand/context region
  - Prominent integrated global search input (client-side fuzzy over routes only for now; do not fetch full DB)
  - Status indicator region
  - Notification bell with unread count (preserve existing)
  - User chip + logout (preserve existing)
- **FR-8**: Global Command Palette (⌘/Ctrl + K):
  - Overlay-style, glass-accented, keyboard-navigable list
  - Items: Navigate to each permitted route, plus Search order / Open kitchen / Find table / View menu item / Open reports / View notifications (actioning currently-limited to navigation + opening search focus)
  - RBAC-filtered: CUSTOMER cannot see admin routes
  - Esc to close, / to focus global search
- **FR-9**: Mobile bottom navigation refinement per Obsidian directive: compact, subtle, fixed, minimal shadow, role-aware destinations only.

### Attention Queue & Evidence UX
- **FR-10**: Attention Queue component — mounted inside the Dashboard (primary location) and accessible via Command Palette / Notifications entry. Each queue item renders:
  - What (title + type label)
  - Why (1-line reason grounded in real data: e.g. "Order #ORD1042 in PREPARING 18m vs avg 10m" only if we can compute the comparison from existing data; if not, omit the "Why" computed value and show only factual state)
  - Source (module: Kitchen / Orders / Tables / Notifications)
  - Freshness (relative timestamp: "6m ago")
  - Primary action CTA
- **FR-11**: Evidence Drawer component — signature "Why?" interaction. Triggered by clicking any inline "Why?" link or intelligence badge. Drawer renders: Source, Observed (hard numbers from API), Historical (if comparison data exists), Predicted (if any), Freshness (last-poll timestamp), Limitations (caveats). Trustworthy/technical tone — no marketing fluff.

### Page Redesigns (Staff/Admin)
- **FR-12**: Dashboard Redesign — Operational Overview layout:
  1. Greeting + Operational State banner (good evening / operating normally / LIVE + updated Xs ago)
  2. Pressure row: Kitchen / Orders / Tables — Normal/Elevated/High/Watch (computed from realtime counts against thresholds: e.g. >10 Preparing = Elevated; >15 = High)
  3. Attention section (count + inline Attention Queue list)
  4. Live Operations: Active orders list + Floor snapshot
  5. Trends/Top Items panel (preserve existing admin-only top-sellers logic)
  No: 4 generic KPI cards in a row as the primary narrative.
- **FR-13**: Orders Redesign — Operational Workflow:
  - Tabs grouped: ALL / Active (Pending+Preparing+Ready+Served) / Completed / History (COMPLETED+CANCELLED) — the actual status enum (PENDING, PREPARING, READY, SERVED, COMPLETED, CANCELLED)
  - Filter toolbar: Search (orderId / table), Status chip multi-filter
  - Table view (desktop) with enhanced row: orderId → table → items → total → status badge → action (view / advance if eligible)
  - Mobile: order cards instead of table
  - Create-order drawer preserved, elevated visually
- **FR-14**: Order Detail Redesign — Command Workspace:
  - Order meta header (id, table, created-at, server)
  - ITEMS block
  - ORDER FLOW visual timeline (Created → Kitchen → Preparing → Ready → Served → Paid/Completed) with current stage highlighted, each stage with elapsed time
  - Intelligence block: preparation time vs historical average (only if computable from current page data; else render "Insufficient history" inline)
  - Actions block: advance-status buttons (role-gated), billing action
- **FR-15**: Kitchen Redesign — dense, low-distraction KDS:
  - Keep 4-column (Incoming / Preparing / Ready / Served) model — correct pattern
  - Each card: Elapsed time (minutes-since-created or minutes-since-entered-stage) prominently displayed with pressure coloring: <8m normal, 8–15m amber, >15m red
  - Priority ordering: oldest first per column
  - Larger touch targets, tight spacing
  - Stage-advance button prominent
- **FR-16**: Tables Redesign — Visual Map + interaction:
  - Table-grid preserved, but each tile includes:
    - Multi-signal status (not just color): shape + border + tiny status dot + label
    - Cap + Occupant info (if OCCUPIED, show linked orderId when available)
    - Click opens a contextual drawer (not navigation) with table info + active order summary + suggested actions (mark available / create order / view reservation if any existed)
  - Filter row: All / Available / Occupied / Reserved
- **FR-17**: Menu Management, Billing, Reports, Users, Notifications — visual elevation to match Obsidian system. Preserve existing behaviors and data contracts exactly. Apply: new panel shapes, refined tables, consistent toolbars, unified empty/loading/error states, intelligence badges where feasible.

### Login & Customer Storefront
- **FR-18**: Login Page redesign to Obsidian premium: brand panel + form card with refined typography, better spacing, motion accents, preserved seeded-account hint and error handling.
- **FR-19**: Customer storefront (CustomerMenuPage, CartPage, OrdersPage, OrderPage) — apply Obsidian light-touch visuals aligned to the same tokens, ensure navigation pattern is role-consistent.

### Unified State UX (Loading / Empty / Error / Stale / Offline)
- **FR-20**: Loading state system — never render 0/fake numbers. Use skeletons with shimmer only on progressive content; page-level loading spinner only for route transitions.
- **FR-21**: Empty state system — contextual, not "No data." Each empty panel includes: title, description, last-updated, and (if appropriate) primary CTA.
- **FR-22**: Error state system — useful, includes last successful update timestamp + Retry button, actual error message.
- **FR-23**: Stale data UX — when last-polled > 60s ago, surface a "STALE · Updated Xm ago" badge on affected data regions. Severity based on operational importance: billing / kitchen stale = higher prominence.
- **FR-24**: Offline UX — global OFFLINE status indicator in Status Bar. Show last-sync timestamp. Any locally-queued actions (if the client adds queuing) show Draft/Queued/Syncing/Confirmed states. (Current frontend has no offline queue — so show read-only stale mode awareness only, no fake persistence.)

### Motion & Micro-interactions
- **FR-25**: Page transitions: fade + subtle translate on route change. Shared-element for drawer/modal where applicable.
- **FR-26**: Micro-interaction system: button press (scale), row hover (bg+translate-y-1), selection (outline), status change (subtle highlight → fade), save/success (checkmark flash), error (shake). Realtime updates: row highlight (2s duration) then fade to normal.
- **FR-27**: Strict `prefers-reduced-motion` support — already partially in place; expand to cover all new animations.

### Accessibility
- **FR-28**: Focus visible style preserved and applied to every interactive element (buttons, links, tabs, chips, inputs, selects, table rows).
- **FR-29**: Non-color status signals: every status uses icon + shape + text label in addition to color. No "color-only" indicators.
- **FR-30**: Semantic HTML: `<nav>`, `<main>`, `<article>`, `<section>`, `<header>`, `<footer>`, `<table>` with `<th scope=...>`, proper `<dialog>` semantics via role=dialog + aria-modal.
- **FR-31**: All Drawer/Modal/Command Palette support: Esc to close, focus trap on open, focus return on close, scroll lock on body while open.
- **FR-32**: Keyboard shortcuts documented in Command Palette.

---

## Non-Functional Requirements
- **NFR-1**: Build performance — `npm run build` succeeds with TS strict mode, oxlint passes, production bundle size increase < 15% over current (current bundle is minimal; new components must stay lean).
- **NFR-2**: Runtime performance — LCP < 2.5s, no long tasks > 50ms on dashboard/orders/kitchen. 60 FPS on animations. No memory leaks from event listeners or SSE subscriptions (verify cleanup patterns in realtime-client).
- **NFR-3**: Test compatibility — existing tests in `frontend/tests/` (`vitest run`) must continue to pass without modification. No breaking changes to public component props API without backward-compat wrapper.
- **NFR-4**: Type safety — strict TypeScript mode. No `any`. New components fully typed.
- **NFR-5**: Responsive fidelity — Desktop ≥1024px full shell; Tablet 640-1023 collapsed sidebar + stacked panels; Mobile ≤639 bottom nav + stacked + priority-first content. All interactive elements 44×44px touch targets on mobile.
- **NFR-6**: Contrast — WCAG AA minimum (4.5:1 normal text, 3:1 large text) for dark + light themes. Audit all new token color combinations.
- **NFR-7**: Backward compatibility — every existing user workflow preserved. Every API call unchanged. No endpoint URL changes, no DTO shape assumptions beyond what `api/types.ts` already declares.

---

## Constraints
### Technical
- React 19 + React Router 7 + TypeScript 6 + Vite 8 only. No addition of state management libraries (Redux, Zustand), UI libraries (MUI, Radix, shadcn), chart libraries (Recharts, D3), animation libraries (Framer Motion, GSAP), or icon fonts unless strictly unavoidable. Continue using inline SVG icons via `Icons.tsx`.
- If a lightweight bar-chart progress indicator (e.g., reports bar-list) is implemented via pure CSS, it is permitted. Complex charts: render as CSS bars or skip (no library).
- All CSS must live in `index.css` + `pages.css` + `customer.css`. No CSS modules, no CSS-in-JS, no Tailwind integration (consistent with existing patterns).

### Business
- Strict RBAC: every navigation item, command palette entry, action button, page component authorized via existing `useAuth()` + `hasRole()` + `<RoleGate>`. Backend remains authoritative — client-side hiding is UX convenience only, never security.
- No fake intelligence. "Insufficient data" / "Unavailable" states preferred over fabricated metrics.

### Dependencies
- Backend availability: all data originates from existing backend-node API (port 5000). No external services.
- Browser targets: modern evergreen browsers only (Vite default).

---

## Assumptions
1. No backend modifications are possible within this transformation. All new UX components must synthesize data from responses of existing endpoints.
2. Intelligence-style "Pressure" thresholds can be hardcoded client-side (e.g. Kitchen column > X items = Elevated) — these are presentation-only thresholds, not business logic rules.
3. The existing realtime system (SSE channel via realtime-client) provides enough events to drive Attention Queue / Status Bar freshness.
4. Desktop Chrome available for visual QA via the integrated browser verification tooling.

---

## Acceptance Criteria

### AC-1: Obsidian Design Tokens Implemented and Consistent
- **Type**: `rule`
- **Given**: the frontend application is loaded
- **When**: inspecting CSS variables and rendered surfaces
- **Then**: all Obsidian tokens exist (colors dark+light, spacing scale, radius hierarchy, typography scale 9 levels, z-index, breakpoints, motion); no scattered magic numbers; all pages/components use tokens exclusively
- **Pass Condition**: visual audit of all pages shows consistent use of tokens; grep of `index.css` and `pages.css` for literal hex values outside `:root` tokens returns 0 matches (except SVG data URLs which are excluded)
- **Evidence**: `GetDiagnostics` clean; screenshot-based visual audit; grep command output

### AC-2: Light Mode Theme Present and Cohesive
- **Type**: `rubric`
- **Dimension**: Light mode visual cohesion and accessibility
- **Scale**: 1–5
- **Anchors**: 1 = missing or simple inversion with cold whites; 3 = implemented with warm off-white + charcoals but one or two accent-color inconsistencies; 5 = warm off-white background, soft charcoal typography, subtle warm gray surfaces, controlled red/orange, low-contrast borders, minimal shadows, same product personality as dark mode, passes WCAG AA contrast
- **Pass Threshold**: ≥ 4
- **Evidence**: toggle theme in both browser prefers-color-scheme and manual selector; screenshot dark + light side-by-side; contrast checker output for 5 key text pairs

### AC-3: Global Shell Contains Status Bar + Enhanced Sidebar + TopBar Search
- **Type**: `rule`
- **Given**: user is authenticated as ADMIN
- **When**: viewing any staff page
- **Then**: (a) Status Bar area shows LIVE/DEGRADED/OFFLINE/SYNCING/STALE indicator + relative freshness; (b) Sidebar uses grouped sections with labels matching Operations/Business/Insights (or actual existing groups) and supports expanded/collapsed with tooltips; (c) TopBar contains a visible search input in addition to notification bell + user chip + logout
- **Pass Condition**: three individual checks all pass
- **Evidence**: screenshots of shell in expanded/collapsed/mobile; keyboard test Collapse button; DOM inspection for search input aria-label

### AC-4: Command Palette Functional and RBAC-Aware
- **Type**: `rule`
- **Given**: user signed in
- **When**: pressing ⌘/Ctrl+K
- **Then**: (a) palette opens with all role-authorized routes listed and filterable by typing; (b) selecting an entry navigates correctly; (c) Esc closes palette; (d) STAFF user does not see Users route; (e) CUSTOMER storefront shows only customer routes
- **Pass Condition**: five sub-conditions all satisfied
- **Evidence**: keyboard sequence recordings; role-based view comparison screenshots; navigation verification

### AC-5: Dashboard Has Operational Hierarchy (Not Card Wall)
- **Type**: `rubric`
- **Dimension**: Dashboard operational narrative quality
- **Scale**: 1–5
- **Anchors**: 1 = 4 generic stat cards top row; 3 = adds greeting + pressure row but still feels KPI-card-heavy; 5 = clear 6-tier hierarchy: Operational State(greeting+status) → Pressure(Kitchen/Orders/Tables with computed levels) → Attention(count+queue) → Live Operations(orders+floor) → Trends(top items); each tier visually distinct; no 4-card KPI row as the first/primary content
- **Pass Threshold**: ≥ 4
- **Evidence**: full-page screenshot; visual hierarchy annotation

### AC-6: Attention Queue Renders What/Why/Source/Freshness/Action
- **Type**: `rule`
- **Given**: operational data exists (active orders, kitchen backlog)
- **When**: viewing the Dashboard Attention section
- **Then**: each item renders (a) concise What description, (b) Why grounded in API data (omitted if not computable — must not be fake), (c) Source module tag, (d) Freshness relative timestamp, (e) primary action button/link that routes to correct context
- **Pass Condition**: all 5 fields present or explicitly omitted (not fabricated)
- **Evidence**: screenshot with labels annotated; verify each action link target

### AC-7: Evidence Drawer Signature Interaction Works
- **Type**: `rule`
- **Given**: user is viewing Dashboard Pressure section or any intelligence badge with "Why?"
- **When**: clicking the "Why?" trigger
- **Then**: a right-side drawer opens containing Source (module), Observed (actual numbers from last fetch), Freshness (last-polled timestamp), Limitations (caveat line), Close button; Esc closes drawer; drawer returns focus to trigger on close
- **Pass Condition**: drawer opens, contains 4 required sections, keyboard/focus works
- **Evidence**: interaction recording; DOM focus inspection; drawer contents screenshot

### AC-8: Kitchen KDS Has Elapsed Time + Pressure Color + Density
- **Type**: `rubric`
- **Dimension**: Kitchen display operational clarity
- **Scale**: 1–5
- **Anchors**: 1 = 4 columns with no elapsed indicators; 3 = elapsed shown but no pressure coloring, spacing still loose; 5 = dense touch-friendly cards, per-column count badges prominently in header, elapsed time on every card with color scale (normal/amber/red), oldest-first ordering, advance button prominent and accessible
- **Pass Threshold**: ≥ 4
- **Evidence**: KDS full-page screenshot; verify ≥2 cards in each column with elapsed times and pressure visual

### AC-9: Order Detail Includes Visual Flow Timeline
- **Type**: `rule`
- **Given**: user navigates to /orders/:orderId for an order in PREPARING state
- **When**: inspecting the page content
- **Then**: ORDER FLOW timeline exists showing PENDING → PREPARING → READY → SERVED → COMPLETED with past stages marked done, PREPARING stage highlighted as current, elapsed time per stage (or stage entry timestamp if duration not computable); clicking any status-advance button preserves existing API calls unchanged
- **Pass Condition**: timeline renders, current stage visually distinct, times present, advance button triggers same `setOrderStatus` call
- **Evidence**: screenshot of order in PREPARING; browser network tab showing no-new API endpoints

### AC-10: Tables Support Contextual Drawer on Click
- **Type**: `rule`
- **Given**: any table tile in Tables page
- **When**: clicking tile
- **Then**: contextual drawer opens (no full-page nav) showing: table number, capacity, status, if OCCUPIED then linked orderId with link to order detail, actions appropriate for role; Esc closes; status indicators use non-color signals (dot + label + border) per tile
- **Pass Condition**: drawer opens with meta + (if applicable) order link; status has ≥2 signals beyond color
- **Evidence**: click interaction on OCCUPIED + AVAILABLE tile; screenshots; keyboard close test

### AC-11: Unified Loading/Empty/Error/Stale States
- **Type**: `rule`
- **Given**: every staff/admin page and customer page
- **When**: triggering loading, empty-result, API-error, and stale (mock with >60s since poll) conditions
- **Then**: no fake 0 values shown during load (skeletons or progressive only); empty states include title + description + last-updated; errors include last-success-time + Retry; stale regions show "STALE · Updated Xm ago" badge; Offline global indicator present in status bar if API unreachable
- **Pass Condition**: all 4 state types render correctly on at least Dashboard + Orders + Kitchen + Tables
- **Evidence**: screenshots for each of Loading/Empty/Error/Stale/Offline; DOM audit showing no 0-numbers-during-load

### AC-12: Mobile Responsive Fidelity
- **Type**: `rubric`
- **Dimension**: Mobile UX quality (≤639px viewport)
- **Scale**: 1–5
- **Anchors**: 1 = desktop shrunk with horizontal scroll and broken tables; 3 = mobile nav bar exists but tables render horizontally still; 5 = bottom nav refined, data-table pages convert to cards on mobile, dashboard hierarchy stacks Attention→Pressure→Live, touch targets ≥44×44, no horizontal scroll, dashboard priority-first
- **Pass Threshold**: ≥ 4
- **Evidence**: viewport 375×812 screenshots of Dashboard, Orders, Kitchen, Tables; manual click test; no horizontal scrollbar

### AC-13: Accessibility — Non-Color Status + Keyboard Nav
- **Type**: `rule`
- **Given**: entire application
- **When**: (a) using only keyboard Tab/Enter/Esc; (b) greyscaling the viewport
- **Then**: (a) every page is operable from login through advance-status on an order; Command Palette, Drawer, Modal, Tabs, Data rows all keyboard-reachable; (b) all status distinctions remain identifiable in greyscale (shape/icon/label present, not only color)
- **Pass Condition**: both keyboard full-flow and greyscale status tests pass
- **Evidence**: keyboard flow recording (login → order list → open order → close drawer → logout); greyscale screenshot of Dashboard+Kitchen showing status distinguishability

### AC-14: Respects Existing Backend Contracts (No Breaking Changes)
- **Type**: `rule`
- **Given**: all frontend pages
- **When**: running existing backend + executing `npm run test` in frontend, plus `npm run typecheck` and `npm run lint`
- **Then**: all tests pass; typecheck clean; lint clean; no new API endpoints called; no existing page behavior removed (create-order, advance-status, billing flow, reports view, users CRUD UI)
- **Pass Condition**: 4 exit codes 0 (typecheck, lint, tests, no-new-endpoints verified by grepping api/client wrappers)
- **Evidence**: terminal command output; test runner output summary

---

## Open Questions
- [ ] Q1: Should the theme toggle (dark ↔ light) be a user-preference persisted in localStorage, or strictly follow `prefers-color-scheme`? **Default decision**: localStorage toggle with system default — will implement unless user overrides.
- [ ] Q2: Are computed "Pressure" thresholds (Kitchen > X = Elevated) acceptable to hardcode client-side, or do these need to be surfaced from backend? **Default decision**: hardcode with inline "Why" caveat explaining source.
- [ ] Q3: Customer pages scope: should customer pages receive full Obsidian treatment or only token alignment (lighter touch)? **Default decision**: token alignment + shell elevation (no Attention Queue / Evidence Drawer on customer side — those are operations-only).
