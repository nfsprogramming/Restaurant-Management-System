# Obsidian Restaurant Intelligence Platform — Implementation Plan

## Task 1: Elevate Design Tokens (Obsidian palette + Light Mode + Typography/Spacing/Radius/Z)
- **Status**: `pending`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - Audit `index.css` `:root` — expand tokens to cover FR-1 (all Obsidian colors: Background #080808, Surface #111111, Surface Elevated #171717, Surface Hover #1C1C1C, Border #292929; Primary Text #F7F3EE, Secondary #A7A7A7, Muted #707070; Red #E53935, Deep Red #B71C1C, Orange #FF8A00; restrained Success/Warning/Info)
  - Formalize spacing: ensure `--space-4/8/12/16/20/24/32/40/48` + add `--space-56/64` if needed
  - Radius hierarchy: map to FR-1 shape language (Page sections = subtle radius, Cards = medium, Dialogs = stronger, Floating controls = pill, Tables = minimal, Navigation = refined floating)
  - Typography scale: formalize 9 levels as CSS classes `.t-display` / `.t-page-title` / `.t-section-title` / `.t-card-title` / `.t-body` / `.t-secondary` / `.t-caption` / `.t-metric` / `.t-mono`
  - Depth: formalize shadow tokens + blur/opacity layering. Glass effect class reserved for floating nav / command palette / transient overlays
  - Z-index: add explicit `--z-*` tokens for every layer
  - Breakpoints: encode 3 tiers `@media` tokens as named constants in comments + ensure existing `pages.css` breakpoints align (1023 / 639)
  - Light mode: add `:root[data-theme='light']` block with warm off-white background (#FAF7F3), soft charcoal text (#2A2A28), warm gray surfaces, low-contrast borders, controlled red/orange accents, minimal shadows
  - Add ThemeContext (or simple data-attribute toggle) + `[data-theme='light']` selectors for every surface/color rule
  - Ensure `prefers-reduced-motion` block covers all newly added keyframes/transitions
  - **Target file**: `frontend/src/index.css` (primary), `frontend/src/App.css` (clean), new `ThemeContext.tsx` if state needed
- **Acceptance Criteria Addressed**: AC-1, AC-2
- **Test Requirements**:
  - `rule` TR-1.1: `frontend/src/index.css` contains all Obsidian color tokens (Background, Surface, Surface Elevated, Surface Hover, Border, Primary/Secondary/Muted Text, Red, Deep Red, Orange, restrained Success/Warning/Info) in `:root` — verified by grep producing 1+ match per token name
  - `rule` TR-1.2: Light mode theme block exists under selector `:root[data-theme='light']` and redefines at minimum: background, surface-1/2/3, text-primary/secondary/muted, border, accent colors — grep `data-theme='light'` finds block ≥ 40 lines
  - `rule` TR-1.3: No literal hex color values outside `:root` and `:root[data-theme='light']` blocks (excluding inline SVG data:image URLs) — grep for `#([0-9a-fA-F]{3}){1,2}` in index.css/pages.css returning 0 matches outside those two blocks
  - `rule` TR-1.4: Typography classes `.t-display` through `.t-mono` (9 total) defined in index.css — class list grep returns all 9
  - `rubric` TR-1.5: Token comprehensiveness + naming consistency; scale 1-5; anchors 1 = ad-hoc additions with gaps; 3 = all required tokens present but naming inconsistent; 5 = all tokens defined with clear grouping (colors / surfaces / spacing / radius / typography / depth / motion / layout / z) and names follow consistent kebab-case `--category-role[-modifier]`; threshold >= 4
- **Notes**: Foundation work. All downstream tasks assume tokens exist.

---

## Task 2: Elevate Base UI Component Library (Button / Cards / Fields / Overlays / Icons)
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 1
- **Description**:
  - **Button.tsx**: add `readonly` / `success` visual states; refine depth/press micro-interaction; ensure variants (primary/secondary/danger/ghost) map to Obsidian token colors and follow "color = state/severity, not decoration" (no rainbow buttons; primary = orange/red accent, secondary = quiet border, danger = red only for destructive, ghost = near-invisible); sizes sm/md/lg touch targets
  - **Cards.tsx**: rename/split concepts: `Panel` = main page sections (subtle radius, surface bg, border, padding); `Card` = interactive clickable card (medium radius, hover lift); `StatCard` → redesign into `Metric`/`MetricGroup` components (no left bar stripe by default; accent via secondary label + icon tone instead); add `StatusBadge` with dot + uppercase + consistent spacing; `Badge` tone refinement (green/yellow/orange/red/slate/warm with restrained, not-saturated fills)
  - **Fields.tsx**: ensure all inputs (`TextField`, `SelectField`, `SearchInput`, `Switch`) support `readonly`; add inline-validation visuals (error-border + success-border); `Tabs` add subtle underline active style matching new tokens
  - **Overlays.tsx**: refine `Modal` / `Drawer` / `ConfirmDialog` depths (stronger radius on dialogs per shape language); add `wide` variant defaulting to 560px (exists); ensure overlay blurs/backdrop use glass only for transient-overlay case; add focus-visible and reduce-motion respect
  - **Icons.tsx**: audit and ensure every intelligence/signal label icon exists (status dots, LIVE/LIVE-stale, OBSERVED/HISTORICAL/PREDICTED badges); add set for Attention Queue severity and Evidence Drawer
  - **Add component states visual**: every interactive component supports default/hover/focus-visible/active/disabled/loading/success/error/selected/readonly
- **Acceptance Criteria Addressed**: AC-1, AC-14
- **Test Requirements**:
  - `rule` TR-2.1: Component exports exist in Button/Cards/Fields/Overlays for all existing exports + new StatusBadge + Metric/MetricGroup — TypeScript `npm run typecheck` passes
  - `rule` TR-2.2: Button variant colors use tokens only — no literal hex in component files; success/disabled visual states render distinct via visual rendering test
  - `rule` TR-2.3: Drawer/Modal have radius matching "dialog = stronger radius" (radius-lg per tokens) and backdrop opacity aligned; focus trap + Esc close preserved
  - `rubric` TR-2.4: Component visual depth and shape hierarchy quality; scale 1-5; anchors 1 = flat and indistinguishable; 3 = some hierarchy but panels/cards/modals use same radius/shadow; 5 = clear hierarchy: Panels (subtle radius, flat) → Cards (medium radius, slight lift on hover) → Dialogs/Drawers (strong radius + pop shadow) → Floating controls (pill + glass accents); threshold >= 4

---

## Task 3: Global Shell Redesign (Status Bar + Enhanced Sidebar + TopBar Search)
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - **AppShell.tsx**: refactor layout to introduce Status Bar slot between TopBar and content outlet. Status Bar renders: LIVE/DEGRADED/OFFLINE/SYNCING/STALE dot indicator + branch label + "Updated Xs ago" relative freshness bound to realtime/polling state. Compute staleness from last-successful-poll timestamp tracked on each page's useAsync refetch metadata; use a global shared freshness context (or inline per shell using latest realtime event timestamp from `realtime-provider.tsx`).
  - **Sidebar.tsx**:
    - Group labels: keep existing Operations/Administration/Insights from navConfig.ts
    - Visual: refined floating geometry per navigation; glass accent only on active item or collapsed hover tooltip popover
    - Collapsed mode: icons only + tooltips on hover; smooth width transition (200ms ease); active state = accent border-left or accent icon-tone not full underline-bar
    - Brand region: mark "R" + text aligned; expand/collapse button in footer (keep existing)
  - **TopBar.tsx**:
    - Integrate `SearchInput` prominently between left (title/menu) and right (status/notifications/user/logout)
    - Search uses client-side fuzzy filter over permitted route list only (no DB fetch) → on Enter with 1 match navigate, else show dropdown
    - User chip visual elevation (subtle border, glass only on hover)
    - Keep RealtimeIndicator, ApiStatus, Notification bell (with count), logout
  - **MobileNav.tsx**: refine to Obsidian compact/subtle/fixed/minimal-shadow directive. Destinations only role-authorized.
- **Acceptance Criteria Addressed**: AC-3, AC-12, AC-13
- **Test Requirements**:
  - `rule` TR-3.1: Status Bar visible on every staff/admin page showing: (dot indicator + state text) + (Updated Xs/m ago); state changes to STALE when last-poll > 60s, DEGRADED if last-poll > 180s, OFFLINE if health endpoint fails 2 consecutive polls
  - `rule` TR-3.2: Sidebar expanded/collapsed toggle works; collapsed mode shows icons + tooltip on hover (native `title=` acceptable); collapsed width matches token --sidebar-collapsed; active item distinct using accent (not color only)
  - `rule` TR-3.3: TopBar Search input present with placeholder + aria-label; typing filters route list, Enter navigates; STAFF role search does not yield Users entry
  - `rubric` TR-3.4: Shell visual cohesion (sidebar + topbar + status bar + mobile nav); scale 1-5; anchors 1 = misaligned, inconsistent heights; 3 = functional but spacing/radius mismatches; 5 = visually unified, consistent spacing scale, radii follow shape language, depth balanced, sidebar active state communicates selection without noise; threshold >= 4

---

## Task 4: Implement Global Command Palette (⌘/Ctrl+K)
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 2, Task 3
- **Description**:
  - New component: `components/ui/CommandPalette.tsx` mounted inside AppShell
  - Trigger: `Cmd+K` (mac) / `Ctrl+K` (windows/linux) — global key listener, prevent default when not inside inputs (use content-editable check)
  - UI: glass-style overlay per transient-overlay rule; rounded-lg radius; input field at top with icon-search; list below with keyboard nav (↑↓), Esc closes, Enter activates
  - List items: each route with icon + label + group; secondary actions: "Search order" (focuses topbar search), "Find table" (navigate tables), "View menu", "Open reports", "Open notifications" — only where role-authorized
  - Each item: hover highlight, selected highlight, keyboard-selected via aria-activedescendant
  - Filter by typing (fuzzy over label/group)
  - RBAC: STAFF sees no Users; CUSTOMER sees customer routes only. Use `useAuth()` role.
- **Acceptance Criteria Addressed**: AC-4, AC-13
- **Test Requirements**:
  - `rule` TR-4.1: Pressing ⌘/Ctrl+K opens palette; Esc closes; focus moves to input on open, focus returns to trigger on close; no duplicate keydown leaks (listener cleanup on unmount)
  - `rule` TR-4.2: Command list items include all ADMIN routes (Dashboard, Orders, Kitchen, Tables, Menu, Billing, Users, Reports, Notifications) when logged in as ADMIN; when logged in as STAFF, "Users & Roles" absent from list
  - `rule` TR-4.3: Keyboard navigation (↑↓ Enter Esc) works correctly through a full open → filter → select → close flow
  - `rubric` TR-4.4: Palette visual polish and interaction feel; scale 1-5; anchors 1 = unstyled white box; 3 = styled but no glass/no keyboard visual; 5 = glass-transient overlay, subtle border, input focus ring, selected item has subtle background, empty-state for no matches, quick to dismiss, no layout shift; threshold >= 4

---

## Task 5: Build Attention Queue + Intelligence Labels Shared Components
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - New components in `components/ui/`:
    - `IntelligenceBadge.tsx`: renders LIVE/OBSERVED/HISTORICAL/PREDICTED/DERIVED/RECOMMENDATION/STALE/DEGRADED/OFFLINE/UNAVAILABLE/INSUFFICIENT DATA — consistent capsule with icon + label + tone; import/export from Cards/Icons barrel
    - `AttentionQueue.tsx`: takes list of `AttentionItem { id, type, what, why?, source, freshnessTimestamp, actionLabel, actionTo }`; renders header "ATTENTION / N ITEMS", then list with divider; each row: type-dot + what (bold) + why (muted secondary line) + source tag + freshness (relative) + action Button/Link
    - `Attention item logic`: synthesise data from combined API responses (orders + kitchen + tables + notifications). Hardcoded example rules: order in PREPARING for > 15 min → Kitchen delay; table OCCUPIED > 90 min without COMPLETED bill → Table needs review; notification count unread > 5 → items. (These thresholds are presentation-only caveats.)
  - Utilities: `utils/attention.ts` with factory function `synthesizeAttention(orders, tables, notifications, now): AttentionItem[]` (all types strict TS)
  - In all synthesized items: if `why` is a threshold callout, ensure it's expressed as a factual comparison (not "AI detected") and that Why is omitted if no computable comparison from existing data
- **Acceptance Criteria Addressed**: AC-6, AC-5 (supporting component), AC-10
- **Test Requirements**:
  - `rule` TR-5.1: IntelligenceBadge.tsx exported; renders all 11 labels via prop, each has capsule shape + non-color icon or pattern — greyscale screenshot distinguishable
  - `rule` TR-5.2: AttentionQueue renders "ATTENTION / N ITEMS" header, each item has (What + Why-or-omit + Source + Freshness + Action) 5-field completeness; clicking action navigates to `actionTo`; no fabricated "Why" text when data insufficient (grep rule: only templated comparisons using actual API fields)
  - `rule` TR-5.3: `synthesizeAttention` is pure function TypeScript exported; tests pass with mocked order/table/notification inputs: if PREPARING > 15 min, item emitted; else no spurious items
  - `rubric` TR-5.4: Attention Queue visual hierarchy quality; scale 1-5; anchors 1 = flat list with no grouping; 3 = list + basic header but no divider emphasis; 5 = "attention" tone conveyed via spacing, emphasis on the actionable items, dividers used sparingly, each row information hierarchy is visually layered (What boldest → Why secondary → Source/Freshness muted → Action stands out); threshold >= 4

---

## Task 6: Build Evidence Drawer Shared Component
- **Status**: `pending`
- **Priority**: medium
- **Depends On**: Task 2, Task 5
- **Description**:
  - New component: `components/ui/EvidenceDrawer.tsx` — reuses Drawer from Overlays; exported
  - Props: `open`, `onClose`, `{ source, observed, historical?, predicted?, freshnessTimestamp, limitations }` as structured sections
  - Layout sections: "EVIDENCE" title bar; "SOURCE" (module name + icon); "OBSERVED" (real numbers from last fetch); "HISTORICAL" (comparison period + numbers or inline `Insufficient history` badge); "PREDICTED" (if any, with PREDICTED badge); "FRESHNESS" (relative time ago); "LIMITATIONS" (caveat lines, muted)
  - "Why?" trigger pattern: `WhyLink.tsx` inline button/link that toggles a passed EvidenceDrawer context or opens a drawer with a pre-filled evidence-result object (can be call-site prop-based)
  - Mount the drawer in AppShell via `EvidenceContext` (singleton open-dispatch) OR keep each caller self-contained; preference: minimal centralization
- **Acceptance Criteria Addressed**: AC-7
- **Test Requirements**:
  - `rule` TR-6.1: EvidenceDrawer exports open/onClose + 6 sections (Source/Observed/[Historical]/[Predicted]/Freshness/Limitations); rendered output has 6 section headings (or absent sections omitted cleanly, no blank space)
  - `rule` TR-6.2: Clicking a "Why?" link inside Dashboard Pressure row opens drawer with source="Kitchen Load Intelligence" + actual observed count from state; Esc closes drawer; focus returns to the WhyLink trigger
  - `rule` TR-6.3: STALE rendered if freshnessTimestamp > 60s ago; "Updated Xm ago" relative rendering; limitations line always present (caveat text)
  - `rubric` TR-6.4: Evidence Drawer trustworthy/technical tone; scale 1-5; anchors 1 = marketing fluff, no limitations section; 3 = technical but vague observed numbers; 5 = dense technical: observed numbers raw from API with source module, limitations up-front, clear prediction-vs-observed distinction (badges), STALE badge when applicable, no marketing copy; threshold >= 4

---

## Task 7: Dashboard Redesign — Operational Overview
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 3, Task 5, Task 6
- **Description**:
  - Rewrite `pages/admin/DashboardPage.tsx` with 6-tier layout:
    1. **Operational State banner**: greeting + "Restaurant operating normally" (or condition if Attention items > 0: otherwise) + LIVE status pill + "Updated 12s ago" bound to actual last-refresh of stats/orders/tables (use existing usePolling timestamp)
    2. **Pressure row**: 3-4 modules as tiles (Kitchen, Orders, Tables, [Inventory omitted because backend does not support]) — each shows label + level (Normal/Elevated/High/Watch) with IntelligenceBadge; computed thresholds: Kitchen > 8 active = Elevated / > 15 = High; Orders active > 12 = Elevated / > 20 = High; Tables OCCUPIED > 80% = Elevated / > 95% = Watch — thresholds inline "Why?" link to Evidence drawer (caveats in Limitations)
    3. **Attention section**: count "3 operational items require review" + `AttentionQueue` inline
    4. **Live Operations** (grid 1.4fr 1fr):
       - Left: Active orders list (preserve existing logic `latestOrders`, but redesign rows to align with new component visuals + pressure elapsed per order)
       - Right: Top panel = Top-selling items (admin-only, preserved); Bottom panel = Floor snapshot (tables status chips)
    5. **Trends/Insights** block: if admin, show existing Sales Report summary; else omit (no fabrication)
  - Keep all existing useAsync/usePolling/useRealtime calls identical. Do not change API contracts.
- **Acceptance Criteria Addressed**: AC-5, AC-6, AC-7, AC-11
- **Test Requirements**:
  - `rule` TR-7.1: Dashboard renders 6-section hierarchy in order; visual DOM structure shows banner first → pressure row → attention → live ops (2-col) — not 4-card stat-grid as first content
  - `rule` TR-7.2: Pressure row includes Kitchen/Orders/Tables each with intelligence badge (Normal/Elevated/High/Watch); thresholding uses factual comparisons (no AI); clicking Why? opens EvidenceDrawer
  - `rule` TR-7.3: Attention section count matches actual synthesized items from Task 5 utility; clicking each attention action navigates to correct route
  - `rule` TR-7.4: Loading/Empty/Error/Stale states render correctly: skeletons (no fake 0s), empty states with "No active orders / Updated Xs ago", errors with last-success + Retry, Stale badges appear when polling > 60s
  - `rubric` TR-7.5: Overall dashboard operational narrative clarity; scale 1-5; anchors 1 = card wall; 3 = has 6-section titles but visual tiers indistinguishable; 5 = each section visually distinct (banner = full-width prominent; Pressure row = 3-4 balanced tiles with subtle accent; Attention = white-space separated list; Live = 2-column; Trends = muted); hierarchy read in <3 seconds; threshold >= 4

---

## Task 8: Orders Page + Order Detail Redesign
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 2, Task 5
- **Description**:
  - **OrdersPage.tsx**:
    - Tab grouping: Keep ALL / PENDING / PREPARING / READY / SERVED / COMPLETED / CANCELLED (mirror actual ORDER_STATUSES type from api/types). Group visually but keep granular filters.
    - Toolbar: Search (preserve existing) + Status multi-chip (quick filter buttons parallel to tabs) + Refresh + New Order (preserved)
    - Desktop: Data table (keep table-wrap + data-table classes, elevated visuals) — rows: orderId link → table → item count → total (num-aligned) → StatusBadge → View action
    - Mobile ≤639px: Convert rows to cards (using new `Card` from Task 2) with meta in 2-line format, status badge top-right
    - Create Order drawer preserved, elevated visuals per Task 2
  - **OrderDetailPage.tsx** (new page exists at `/orders/:orderId`, currently separate):
    - Order meta header: ID (large metric) + table number + created-at + server (if available)
    - ITEMS block (list with qty, name, price, line total)
    - ORDER FLOW timeline (Created → Kitchen received → Preparing → Ready → Served → Billing → Paid/Completed) — show steps with IntelligenceBadge for each: done (green) / current (accent) / pending (muted). Show each step's timestamp or elapsed duration from status transition history (if available in order object; if not, render "—" with `History unavailable` muted note, no fake timestamps)
    - Intelligence block (below timeline): "Preparation time: Current Xm · Historical — Insufficient history" (badge UNAVAILABLE/HISTORICAL depending on data)
    - Actions block: Advance-status buttons (role-gated; same existing `setOrderStatus` calls) + Billing action if applicable
- **Acceptance Criteria Addressed**: AC-9, AC-12, AC-14
- **Test Requirements**:
  - `rule` TR-8.1: OrdersPage shows correct counts per status tab; multi-filter chips work; mobile 375px viewport uses cards no horizontal scroll
  - `rule` TR-8.2: OrderDetail includes ORDER FLOW timeline with 6+ steps; current step visually distinct (accent); past steps marked done; advance buttons still call identical existing `setOrderStatus` endpoint (verify by running page + network tab — no new endpoints)
  - `rule` TR-8.3: Intelligence block never fabricates historical comparison numbers; renders UNAVAILABLE badge when data missing
  - `rubric` TR-8.4: Order operational workflow quality; scale 1-5; anchors 1 = basic table only; 3 = timeline present but layout cramped; 5 = timeline prominent, item list clean, actions clear without overwhelming the screen; mobile order cards scannable; threshold >= 4

---

## Task 9: Kitchen Display KDS Redesign
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 2, Task 5
- **Description**:
  - **KitchenPage.tsx**:
    - Keep existing 4-column layout (Incoming / Preparing / Ready / Served) — correct pattern
    - Column header: title + count badge (large bold number in capsule matching new StatusBadge style)
    - KDS cards density increase: tighter padding, smaller type, monochrome by default except:
      - **Elapsed time**: prominent display per card top-right; computed as `now - createdAt` or `now - stageEntranceAt` (use whichever timestamp available from API; fallback to created). Pressure color thresholds on elapsed: < 8m → default text; 8–15m → amber-tone IntelligenceBadge + amber border; > 15m → red-tone badge + red border, non-color signal = pulse dot (not flash; subtle)
      - Oldest first per column (sort DESC by createdAt)
      - Touch targets: Advance button min 44px height; bold; primary accent
      - Items list: quantity right-aligned tabular-nums, orange accent per quantity (keep existing but token-aligned)
    - Mobile 375px: single-column stacked (already exists at @media); ensure card height adequate for thumb interaction
    - Empty state: per-column empty (current `kds-empty`), elevated with "Nothing here yet / Updated Xs ago"
- **Acceptance Criteria Addressed**: AC-8, AC-11, AC-12, AC-13
- **Test Requirements**:
  - `rule` TR-9.1: Every KDS card displays elapsed time prominently (top-right); < 8m default text; 8-15m amber badge + amber border; >15m red badge + red border + pulse dot (non-color)
  - `rule` TR-9.2: Oldest-first ordering per column; advance button calls same `setOrderStatus(order.orderId, next)` as existing — no new API
  - `rule` TR-9.3: Loading/Empty/Stale states: column-level empty with last-updated; stale badge > 60s since poll; loading uses skeletons not 0 counts
  - `rubric` TR-9.4: KDS clarity and pressure communication; scale 1-5; anchors 1 = flat list with no pressure indication; 3 = elapsed shown but thresholds confusing; 5 = staff can glance and identify the "oldest problem card" in <2 seconds per column; pressure is clear without noise; dense information is not cramped; threshold >= 4

---

## Task 10: Tables Page Redesign — Visual Map + Contextual Drawer
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 2, Task 6
- **Description**:
  - **TablesPage.tsx**:
    - Toolbar: Filter row chips (All / Available / Occupied / Reserved) + Search table-number + Refresh + New Table (if endpoint supported; currently not — skip creation)
    - Table-grid (`table-grid`) preserved, per tile:
      - Multi-signal status (not color-only): (1) top border-bar color, (2) status dot shape (circle available / square occupied / diamond reserved), (3) small capsule label with text, (4) tile background slight shade difference
      - Tile content: Table number (large metric) · Capacity · if OCCUPIED → current orderId (if look-up-able via orders list) with underline link
      - Hover: subtle lift + border strong; click = open contextual drawer (not route nav)
    - Contextual drawer on tile click:
      - Header: Table #N · Capacity N · [StatusBadge]
      - Body: Status history if available; Active order (if any) with mini-summary + action link to order detail; Suggested actions role-gated: "Mark available", "Create order for this table" (opens the new-order drawer pre-populated with table), "View linked order"
      - Action buttons at bottom, Esc closes
  - Mobile: grid 2-col (or 1-col) with larger touch area
- **Acceptance Criteria Addressed**: AC-10, AC-12, AC-13
- **Test Requirements**:
  - `rule` TR-10.1: Every table tile status has ≥2 non-color signals (dot shape + capsule label) + color + optional background — greyscale screenshot can still differentiate 3 states
  - `rule` TR-10.2: Clicking any tile opens Contextual Drawer (not page navigation); drawer includes: table meta (number/capacity/status); if OCCUPIED order-lookup link works; if AVAILABLE: "Create order" action opens new-order drawer with table preselected
  - `rule` TR-10.3: Filter chips correctly filter; Search by table number narrows grid
  - `rubric` TR-10.4: Table map visual clarity; scale 1-5; anchors 1 = color-only squares; 3 = labels present but no shape/position signals; 5 = floor-map style layout, each tile has distinct personality per status, contextual drawer is fast and contextual info avoids need to leave page for 80% of tasks; threshold >= 4

---

## Task 11: Remaining Admin Pages Elevation (Menu / Billing / Reports / Users / Notifications)
- **Status**: `pending`
- **Priority**: medium
- **Depends On**: Task 2, Task 3
- **Description**:
  - **MenuPage.tsx**: Visual elevation only — wrap existing cards/table in new Panel/Card; add toolbar; apply new StatusBadge for available/unavailable; CRUD operations preserved. No data changes.
  - **BillingPage.tsx**: Visual elevation; bill-summary + bill-row use token typography; payment methods grid aligned to new shape/press style; payment flow actions preserved.
  - **ReportsPage.tsx**: Wrap existing sections in Panels; bar-item bars gradient kept (CSS-only, no new library); add Report toolbar with date range (keep existing or add if endpoint supports; if not, add disabled control with "Backend date-range unsupported" hint, no fake filtering).
  - **UsersPage.tsx** (ADMIN only): Existing table elevated with new data-table styles; add/delete/edit actions preserved. No new RBAC logic.
  - **NotificationsPage.tsx**: Group notifications Now / Earlier today / Yesterday (timestamps grouped); use new list components; read/unread visual distinct via background-tone not color-only.
- **Acceptance Criteria Addressed**: AC-1, AC-14, AC-11
- **Test Requirements**:
  - `rule` TR-11.1: All 5 pages use new Panel/Card components exclusively; every action previously functional remains working (unit test integration existing `tests/critical-workflow.test.ts` passes)
  - `rule` TR-11.2: No fabricated date-range filters on reports — if unsupported, UI renders explicit "Date range: Not supported" hint muted
  - `rule` TR-11.3: Loading/Empty/Error/Stale states on each page match unified system (Task 13)
  - `rubric` TR-11.4: Consistency across remaining pages with Dashboard/Orders/Kitchen/Tables visual language; scale 1-5; anchors 1 = each page looks like different app; 3 = similar tokens but different spacing per page; 5 = pages feel same product: panel radius, toolbar spacing, status badge tone, typography hierarchy consistent; threshold >= 4

---

## Task 12: Login Page + Customer Storefront Visual Elevation
- **Status**: `pending`
- **Priority**: medium
- **Depends On**: Task 1, Task 2
- **Description**:
  - **LoginPage.tsx (`pages/auth/LoginPage.tsx`)**:
    - Split layout preserved (brand panel + form card). Visual elevation:
      - Brand panel: hero headline with refined typography (.t-display / .t-body); 3 factoids (API paths / Roles / Order states) as metric tiles
      - Form card: cleaner spacing, input focus ring aligned to tokens, submit button prominence, session-expired notice uses IntelligenceBadge STALE tone
      - Seed hint preserved
  - **Customer pages** (CustomerLayout, CustomerMenuPage, CustomerCartPage, CustomerOrdersPage, CustomerOrderPage):
    - Apply light-touch visual only: new Panel/Card, consistent spacing/radius, new buttons/fields
    - Keep customer-specific CSS in `customer.css`, ensure it references the new tokens only
    - No Attention Queue / Evidence Drawer on customer pages (operations-only per spec open question default)
- **Acceptance Criteria Addressed**: AC-1, AC-12, AC-14
- **Test Requirements**:
  - `rule` TR-12.1: Login page `submit` form action still calls same existing `login(username, password)` auth flow; errors render; `auth-layout` responsive on 375px (stacked)
  - `rule` TR-12.2: Customer menu/cart/orders/order details — all existing actions preserved (add/remove qty, checkout flow, order status view); critical workflow tests pass
  - `rubric` TR-12.3: Login premium polish; scale 1-5; anchors 1 = plain form; 3 = styled but no personality; 5 = brand panel feels premium, form card professional, error/success states friendly but precise; threshold >= 4

---

## Task 13: Unified State System Implementation + Status Bar Staleness Propagation
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 1, Task 3, Task 5
- **Description**:
  - Create `components/ui/UnifiedStates.tsx` (or extend Button.tsx existing ones):
    - Skeletons / SkeletonCards / SkeletonRows — align visual to Obsidian (subtle shimmer, more surface-level shape)
    - EmptyState component: takes `{ title, description, icon, lastUpdatedAt?, action? }` — always includes last-updated in muted caption
    - ErrorState component: takes `{ error, onRetry, lastSuccessAt? }` — always shows "Last successful update: X ago" + Retry
    - StaleBanner / StaleBadge: `dataFreshness` prop → renders STALE · Updated Xm ago; threshold: > 60s
  - Integrate into Dashboard/Orders/Kitchen/Tables/Menu/Billing/Reports/Users/Notifications:
    - Replace any rendering of `0` during loading (if exists) with skeletons; audit useAsync loading rendering paths
  - Status Bar global: hook into last-successful-poll timestamp per page or use realtime-provider latest event timestamp; compute OFFLINE when health endpoint fails for > 2 consecutive polls.
  - Offline UX: If the current request-response cycle errors AND API health check fails → global Status Bar shows OFFLINE · Last sync X ago; no fake "Saved" if data only local (current frontend has no offline queue so this is read-only stale mode).
- **Acceptance Criteria Addressed**: AC-11
- **Test Requirements**:
  - `rule` TR-13.1: Audit Dashboard/Orders/Kitchen/Tables loading render paths: NO instances of `0`/empty array rendering `stat-card 0 revenue 0 orders 0 tables` during loading. Instead skeletons or loading spinner only. (Code review + manual test.)
  - `rule` TR-13.2: Every empty state on 9 pages includes: title + description + last-updated timestamp (or "N/A — never loaded"); error state includes last-success timestamp; Retry button still calls same `refetch`
  - `rule` TR-13.3: Mock staleness: >60s since last poll → STALE badge on Status Bar + affected data regions; health endpoint fails 2 polls → Status Bar switches to OFFLINE
  - `rubric` TR-13.4: Unified state UX quality across pages; scale 1-5; anchors 1 = inconsistent skeleton/card per page; 3 = functional but looks different per page; 5 = all empty/loading/error/stale look identical system-wide; user never doubts whether it's loading vs empty vs error vs stale; threshold >= 4

---

## Task 14: Motion System + Micro-interactions + Realtime Row Highlights
- **Status**: `pending`
- **Priority**: medium
- **Depends On**: Task 1, Task 2
- **Description**:
  - Add to index.css (already partially present):
    - Page transitions: wrap `<Outlet/>` in `AnimatedOutlet` (custom simple: fade 150ms + translateY 4px on enter). Avoid React Router 7 suspense conflict — keep fallback.
    - Keyframes: `row-highlight` (bg → surface-elevated 50ms hold → fade back over 2s); used on realtime updates to orders/kitchen rows
    - Micro: button press `scale(.98)` (exists) keep; add success `checkmark-pop` for saved actions; `shake` for errors (subtle, 100ms)
    - All animations wrapped with `@media (prefers-reduced-motion: reduce) { animation: none; transition: none; }` (enhance existing block)
  - Realtime row flash: in Dashboard active-orders list, OrdersPage table rows, Kitchen KDS cards — when item changes via SSE/poll delta, add `data-highlight='true'` attr which triggers row-highlight animation for 2s.
- **Acceptance Criteria Addressed**: AC-13 (reduced motion)
- **Test Requirements**:
  - `rule` TR-14.1: Route transition animation works (fade+translate); in browser DevTools -> Performance -> Reduce Motion -> checkbox on, animations disabled
  - `rule` TR-14.2: Orders row change via realtime → row visual highlight appears then fades; no flashing red screen animation
  - `rule` TR-14.3: `prefers-reduced-motion: reduce` test: all `animation-name: !unset; transition-duration: 0` effective (inspect computed styles)
  - `rubric` TR-14.4: Motion system refinement; scale 1-5; anchors 1 = jarring bouncy animations everywhere; 3 = present but inconsistent durations; 5 = short (≤300ms), purposeful, only when meaningful (status change, save success, error); never distracting; threshold >= 4

---

## Task 15: Responsive Layout Deep Pass + Accessibility Audit
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 7 through Task 12 (individually per page)
- **Description**:
  - **Responsive deep pass**: Manually test each page at viewport widths: 1440 (desktop), 1024 (laptop), 768 (tablet), 375 (mobile). Fixes:
    - Dashboard 375px: Attention first, Pressure tiles 1-col stacked, Live ops stacked, no horizontal scroll. Priority-first (Attention → Pressure → Live).
    - Orders 375px: card view, not horizontal table scroll
    - Kitchen 375px: single stacked column
    - Tables 375px: 2-col grid max
    - All 44×44 touch targets on mobile (buttons, icon-buttons, kds advance, table tiles)
  - **Accessibility audit**:
    - Focus-visible outline: verify every interactive element gets visible focus ring; no outline-none without custom focus
    - Status badges non-color: verify (Task 5 / 10) — add `aria-label` with status name
    - Data tables: `<th scope="col">` on all headers
    - Drawer/Modal/CommandPalette: enforce focus trap on open; focus return on close; `aria-modal`; `aria-labelledby`; scroll lock on body (use existing `overflow:hidden` pattern)
    - Screen reader: live region (`role="status" aria-live="polite"`) for toasts and Status Bar state changes
    - Keyboard navigation login → dashboard → order → advance status → close drawer → logout full flow tested by hand
- **Acceptance Criteria Addressed**: AC-12, AC-13
- **Test Requirements**:
  - `rule` TR-15.1: 375px viewport no horizontal scroll on 9 pages + login; verified via viewport resize + screenshot
  - `rule` TR-15.2: All interactive elements on 375px viewport have ≥ 44×44px bounding box (computed style)
  - `rule` TR-15.3: Keyboard-only full flow works: login → open Command Palette via Ctrl+K → navigate to Orders → Tab through rows → open detail drawer → Esc close → logout — every step operable, no mouse required
  - `rule` TR-15.4: Drawer/Modal/Command Palette have: `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, focus trap, Esc closes, focus returns to trigger element
  - `rubric` TR-15.5: Accessibility robustness; scale 1-5; anchors 1 = missing focus states, color-only status; 3 = focus works but some color-only status; 5 = WCAG AA spirit: every status distinguishable without color, focus ring highly visible and consistent, screen reader labels correct, focus traps work; threshold >= 4

---

## Task 16: Verify Build/Tests/Lint/Typecheck + Fix Bugs
- **Status**: `pending`
- **Priority**: high
- **Depends On**: All previous tasks
- **Description**:
  - Run `cd frontend && npm run typecheck`
  - Run `cd frontend && npm run lint`
  - Run `cd frontend && npm run test`
  - Run `cd frontend && npm run build`
  - Fix any failures (typically TS strictness on new components, lint issues on unused imports, test snapshot drift, build errors)
  - Ensure no regressions in existing workflows
- **Acceptance Criteria Addressed**: AC-14
- **Test Requirements**:
  - `rule` TR-16.1: `npm run typecheck` exits 0
  - `rule` TR-16.2: `npm run lint` (oxlint) exits 0
  - `rule` TR-16.3: `npm run test` (vitest) exits 0 with all tests passing, no skipped tests added
  - `rule` TR-16.4: `npm run build` exits 0; inspect dist folder size, increase < 15% over baseline

---

## Task 17: Visual QA and Documentation
- **Status**: `pending`
- **Priority**: medium
- **Depends On**: Task 16
- **Description**:
  - Visual QA: capture screenshots of each route in desktop (1440) + mobile (375) × dark + light. Check:
    - Misalignment, inconsistent spacing/radius, poor hierarchy, excessive cards, weak typography, overflow, broken responsive, poor contrast, visual clutter, unnecessary animation, inconsistent status colors.
  - Fix any found issues.
  - Create `docs/ui-ux/` directory + 20 markdown files? No — strict "don't create docs unless user asked". **Skip the 20-doc set from directive 61/74 since not explicitly requested.** Instead add brief: 1-page inline design-system notes inside the components folder as a short comment block in the top of `index.css` (it already contains a header; expand with token categories). No separate `.md` files.
  - **Exception**: If the user request explicitly had `docs/ui-ux/*.md` requirement, then — checking the user's file — yes section 61 says "Create: docs/ui-ux/ with 20 files", BUT the system reminder explicitly says "NEVER proactively create documentation files (*.md) or README files. Only create documentation files if explicitly requested by the User." The user has given the design directive file but did NOT explicitly ask to create the 20 doc files. They asked to transform the UI/UX. So: **do not create the 20-doc set unless user explicitly requests it in the approval phase.** Skip.
- **Acceptance Criteria Addressed**: All ACs (visual quality)
- **Test Requirements**:
  - `rule` TR-17.1: Visual screenshots dark+light desktop+mobile of 10+ routes — all 4 screenshots per route saved/visible via browser tooling; no broken UI
  - `rule` TR-17.2: No redundant docs/ui-ux folder created; no separate .md documentation artifacts generated (consistent with system reminder)
  - `rubric` TR-17.3: Visual polish holistic quality; scale 1-5; anchors 1 = implementation works but clearly "engineer styled"; 3 = decent, a few rough edges; 5 = premium product feel, deliberate hierarchy, clean, calm, operational, warm, technical, minimal, data-rich, human — personality matches spec; threshold >= 4
