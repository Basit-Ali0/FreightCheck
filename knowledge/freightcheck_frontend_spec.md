# FreightCheck — Frontend Spec

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)

---

## Purpose

Every page, component, hook, and API call the frontend needs, and the visual language it follows. This document prevents arbitrary UI decisions that drift from the backend contract or from each other.

Stack and dependency rules: **Implementation Rules §4 and §6** (React 18, Vite, TypeScript strict, Tailwind, shadcn/ui on Radix, TanStack Query, Zustand, React Router, PDF.js, Recharts). Types come from `src/types/index.ts` (Data Models §4). Routes and bodies: **API Contract**. Review behaviour: **HITL Review Spec**. Terms: `CONTEXT.md` (the UI says *Shipment* where the data says *Audit session*; they are one-to-one).

### What changed from v1

| Area | Change |
|---|---|
| Product | From three pages (upload, list, report) to a product UI: inbox, new shipment, shipment with source viewer and review, metrics, integrations, study mode, login |
| Look | From utilitarian to the soft, pastel, rounded dashboard style of the four reference screenshots (§2) |
| Intake | One drop zone for 1–6 PDFs instead of three labelled slots |
| Progress | Streaming events with a polling fallback instead of polling only |
| Documents | In scope: a PDF viewer with source-text highlighting |
| Review | Dispositions, resolution preview and approval, review completion, audit-log activity |
| State | TanStack Query for server state; Zustand for UI state only |
| Charts | Allowed on the metrics page |

---

## 1. Information Architecture

### 1.1 Routes

| Route | Page | Purpose |
|---|---|---|
| `/login` | `LoginPage` | Admin password (not shown in demo mode) |
| `/` | redirect | To `/shipments` |
| `/shipments` | `InboxPage` | Shipment list with filters, queue tab, summary cards |
| `/shipments/new` | `NewShipmentPage` | Upload a packet (or pick a demo sample) |
| `/shipments/:id` | `ShipmentPage` | One shipment: progress, report, source viewer, review |
| `/metrics` | `MetricsPage` | Published evaluation results |
| `/integrations` | `IntegrationsPage` | Keys, webhooks, MCP, ERP, email |
| `/study` | `StudyPage` | Review-time study runner (admin) |
| `/sessions/:id` | redirect | To `/shipments/:id` (keeps v1 deep links working) |
| `*` | `NotFoundPage` | |

Deep links to `/shipments/:id` (optionally `?exception=<id>&tab=<tab>`) are the canonical way to share a specific audit and exception.

### 1.2 Authentication gate

On load the app calls `GET /health` (public). If `demo_mode` is true, it runs anonymously with a **Demo** ribbon and hides write controls the credential cannot use. Otherwise it requires a token: no token means redirect to `/login`. A `401` anywhere clears the token and redirects to `/login` with a toast. `GET /auth/me` determines which controls to show (for example integrations is admin only).

### 1.3 Visual tone

Calm, spacious, and trustworthy. This is an auditing tool that should feel modern and friendly without being playful: soft pastel surfaces for scanning, strong black for primary actions, and severity colours used for meaning only. Desktop first (1280 px and up). Below 1024 px layouts stack gracefully; a mobile design is a non-goal.

---

## 2. Visual Language

### 2.1 Reference

The look follows four reference dashboards supplied by the owner (a student-management product, used **only** for style: shell, cards, chips, tables, filters, tabs). Take from them:

| Element | Treatment |
|---|---|
| App shell | Soft gradient canvas (a pale grey-green fading toward lavender and mint) with one large white panel, very rounded (about 28 px), holding the content; a left sidebar sits on the canvas, outside the panel |
| Sidebar | Dark rounded-hexagon logo mark at the top with a collapse toggle; a muted "Main menu" label; items are an icon plus label; the **active item is a white rounded pill**; a lower group (Settings, Account) with the account card at the bottom |
| Top bar | Inside the panel, a bordered rounded bar: breadcrumb on the left, small bordered square icon buttons on the right (search, review-queue indicator) |
| Page header | Large semibold title with a muted one-line subtitle; actions on the right |
| Summary cards | Rows of rounded cards. Two styles: white bordered cards with icon, title, large number and a tiny chart; and **pastel-tinted cards** (lavender, peach, butter, mint) with a white circular icon, a number, a label, and a chevron |
| Filters | A pill button "Filter" with a black circular count badge |
| Tabs | Pill tabs; the **active tab is solid black** (with a small check icon), inactive tabs are muted grey pills |
| Primary action | Solid black pill with a plus icon |
| Tables | Borderless rows, muted small column headers, generous row height, pastel status chips with a small leading icon |
| Typography | A clean neutral sans, high contrast for titles, grey for secondary text |

Do not take: the education-specific content, avatars as decoration, calendar views (unless a feature needs one), or the notification dot semantics (FreightCheck has no notification system).

### 2.2 Tokens

Defined in `tailwind.config.ts` and `src/styles/tokens.css` as CSS variables; components use the semantic token, never a raw hex. Values are starting points; adjust within the same character and keep contrast at WCAG AA or better.

| Token | Use | Value |
|---|---|---|
| `canvas` | Page background gradient | `#E9ECEA` to `#EFEAF4` (diagonal, very soft) |
| `surface` | Main panel, cards | `#FFFFFF` |
| `surface-muted` | Subtle blocks, inactive pills | `#F4F5F6` |
| `border` | Hairlines | `#E7E9EC` |
| `ink` | Primary text, black pills | `#111111` |
| `ink-muted` | Secondary text | `#6B7280` |
| `tint-lavender` / `accent-lavender` | Information cards | `#F1EFFE` / `#7C5CFC` |
| `tint-peach` / `accent-peach` | Progress and attention cards | `#FFF1E8` / `#E0763A` |
| `tint-butter` / `accent-butter` | Warning-adjacent cards | `#FFF7E0` / `#D99A00` |
| `tint-mint` / `accent-mint` | Positive cards | `#E7F7F1` / `#2BA882` |
| `sev-critical` / `sev-critical-tint` | Critical | `#D64545` / `#FDEBEB` |
| `sev-warning` / `sev-warning-tint` | Warning | `#D9822B` / `#FFF1E0` |
| `sev-info` / `sev-info-tint` | Info | `#3B82C4` / `#E8F2FB` |
| `sev-passed` / `sev-passed-tint` | Passed | `#2BA882` / `#E7F7F1` |
| `conf-high`, `conf-medium`, `conf-low`, `conf-very-low` | Confidence | green `#1F8F5F`, amber `#D99A00`, orange `#E0763A`, red `#D64545` |
| `focus` | Focus ring | `#7C5CFC` |

Radii: `rounded-pill` for chips and buttons, 16 px for cards, 28 px for the main panel. Spacing is a 4 px grid. Shadows are one soft elevation for popovers and dialogs; cards use borders, not shadows. Motion: 150 ms ease for hover, focus, and tab changes; a skeleton shimmer for loading; **everything honours `prefers-reduced-motion`**. Light mode only.

**Typography**: Inter (variable, self-hosted via fontsource). Title 28 px semibold, section 18 px semibold, body 14 px, caption 12 px muted. **Monospace** (`font-mono`) for ids, container numbers, BoL and invoice numbers, check ids, and document text.

### 2.3 Chips and semantic mappings

All chips are pill-shaped, tinted background with a darker text and a small leading icon. **Colour is never the only signal**: every chip has text.

| Domain | Values → chip |
|---|---|
| Session status | `received` neutral "Received"; `processing` peach "Processing" with a spinner; `complete` mint "Complete"; `awaiting_review` butter "Needs review"; `failed` neutral-dark "Failed"; `resolved` lavender "Resolved" |
| Severity | `critical` red "Critical"; `warning` orange "Warning"; `info` blue "Info" |
| Disposition | `accepted` mint "Confirmed"; `rejected` neutral "False alarm"; `corrected` lavender "Corrected"; none: outlined "To decide" |
| ERP sync | `not_applicable` hidden; `pending` peach "Sync pending"; `pushed` mint "In ERP"; `failed` red "Sync failed" |
| Confidence | `≥ 0.9` green "high"; `0.7–0.89` amber "medium"; `0.5–0.69` orange "low"; `< 0.5` red "very low"; tooltip with the exact value and rationale |
| Grounding | `grounded` check icon; `ungrounded` warning icon "Not found in text"; `unverifiable_scanned` scan icon "Scanned page"; `not_applicable` none |
| Data class | `synthetic` neutral "Synthetic"; `real` amber "Real documents" (always shown for real) |
| Source | upload, email, API, MCP icons with text |
| Auto-clear | mint "Auto-cleared" |

---

## 3. Application Shell

`AppShell` wraps every page except `/login`.

- **Sidebar** (`Sidebar`): logo "FreightCheck"; group **Main menu**: Shipments (with a count badge for the review queue), New shipment, Metrics; group **Settings**: Integrations; bottom: account card (the role: "Admin", "API key", or "Demo visitor") and a sign-out action. Collapsible to icons; the state is remembered in `sessionStorage`.
- **Top bar** (`TopBar`): `Breadcrumbs` and two icon buttons: **Search** (opens the command palette, `⌘K` / `Ctrl K`) and **Review queue** (a badge with the queue count; click goes to `/shipments?tab=attention`).
- **Command palette** (`CommandPalette`, `cmdk`): search shipments by Bill of Lading, invoice, or PO number (the list route's `q` parameter), jump to pages, and run "New shipment".
- **Demo ribbon** (`DemoBanner`): "Demo: read-only. Sample audits replay recorded results." visible in demo mode.
- **Toasts** (`sonner`): success, error, and "taking longer than expected" messages.
- Global error boundary showing `ErrorDisplay` with the request id.

---

## 4. Pages

### 4.1 `LoginPage` (`/login`)

A centred card on the canvas: password field, "Sign in" black pill. Errors from `POST /auth/login` show inline (`detail`). On success the token is stored in the auth store (`sessionStorage`) and the user goes to the page they came from.

### 4.2 `InboxPage` (`/shipments`)

**Header**: title "Shipments", subtitle "Documents in, exceptions out", black pill "New shipment".

**Summary cards** (a row of four pastel cards, each a button that applies the matching filter):

| Card | Tint | Value |
|---|---|---|
| Needs attention | lavender | review-queue total |
| Processing | peach | sessions in `processing` |
| Critical open | red-tint | sessions in the queue with critical exceptions |
| Resolved | mint | sessions in `resolved` |

Values come from the totals of list calls with `limit=1`.

**Tabs** (pill tabs): **All** · **Needs attention** (the queue; count) · **Processing** · **Resolved**. The active tab is solid black. The `tab` query parameter holds it.

**Filter** button with count badge opens a popover: status (multi), severity, source, needs review, data class. A search field applies `q`.

**Table** (`ShipmentTable`):

| Column | Content |
|---|---|
| Shipment | Primary identifier (Bill of Lading number, else invoice number, else short id) in mono, with the other identifiers muted beneath; all through `DocText` |
| Status | Status chip; `ERP sync` chip beside it when relevant |
| Exceptions | Critical, warning, and info count chips (`—` until the report exists) and an "undispositioned" figure ("2 to decide") |
| Review | An amber icon with a count of review reasons when `needs_human_review` |
| Source | Icon and word |
| Age | Relative time ("12 minutes ago"), absolute on hover |
| | Chevron |

Row click opens `/shipments/:id`. 25 per page with prev/next. In the **Needs attention** tab, rows are in queue order and show the oldest open age.

**States**: loading skeleton rows; empty ("No shipments yet" with a black "New shipment" button); error with retry.

Data: `useSessions(filters)` and `useReviewQueue()`; refetch on window focus; processing rows refresh every 10 seconds while any is visible.

### 4.3 `NewShipmentPage` (`/shipments/new`)

**Layout**: header "New shipment"; a large rounded drop zone ("Drop PDFs here, or browse"; up to 6 files, 10 MB each); the staged file list; an options panel; a bottom action bar.

**Staged files** (`StagedFile` rows): name, size, a **type selector** (`Auto-detect` default, or Bill of Lading, Commercial Invoice, Packing List) that becomes `label`, and a remove button. Client-side checks: PDF only (by type and extension), size limit, file-count limit; violations show inline on the row and the file is not added. Page counts are checked by the server.

**Options**:
- **Documents are**: a segmented control `Synthetic test data` / `Real documents` (`data_class`). Selecting Real shows a note: "Real documents are only sent to AI providers approved not to train on them."
- **Run audit immediately** (default on): sends `auto_run=true`.
- **Link ERP order** (optional, collapsed): a search field over `GET /reference-orders?query=`, showing matching orders to choose.
- A muted retention line from `/health`: "Originals are kept for N days, then deleted."

**Action**: black pill "Create shipment" (disabled with no valid files; spinner while uploading). On success go to `/shipments/:id`. A `201` with `files_rejected` shows a toast listing them and continues.

**Errors**: map `error` codes to the messages of Error Handling §13; `packet_limit_exceeded` and `no_valid_files` appear above the drop zone with the per-file `errors`.

**Demo mode**: the drop zone is replaced by a **sample picker** (cards from `GET /demo/samples`) with "Run sample audit" (`POST /demo/run-sample`), labelled as a replay.

State: a Zustand `uploadState` store holds staged files, labels, and options across the brief navigation.

### 4.4 `ShipmentPage` (`/shipments/:id`)

A dispatcher on `session.status`. The page data comes from `useSession(id)`; the stream hook (§6.2) keeps it live while `processing`.

**Header** (all states): breadcrumb "Shipments › <primary identifier>"; title (identifier, mono) with the status chip; a meta row: source, data class chip, created time, duration, cost (`$0.021`), parent session link ("Re-run of …") and child links; actions on the right: **Re-run** (opens the re-run dialog), and an overflow menu (**Open originals**, **Delete originals** for admins, **Copy link**).

**Banners** (stacked under the header when applicable): `ReviewBanner` (reasons from `review_reasons`, each in `DocText`); `AutoClearBanner` ("Auto-cleared: <reasons>" with a Revoke button); `ErrorBanner` for `failed`; `ReplayBanner` ("This audit used recorded results") for demo sessions; `OriginalsBanner` ("Originals expired; cited text is shown instead") when `original_deleted`.

#### Status views

| Status | Content |
|---|---|
| `received` | **PacketView**: the files with the page map (§5.6), per-file type selectors, ERP order linker, and a black "Run audit" button (`POST /audit`) |
| `processing` | **ProcessingView** (§5.1) |
| `complete`, `awaiting_review`, `resolved` | **ReportView** (below) |
| `failed` | `ErrorDisplay` with `error_message`; "Re-run" and "Open originals" |

#### ReportView

1. **Stat cards** (pastel, a row of five): Critical (red tint), Warning (orange tint), Info (blue tint), Passed (mint), **ERP match** (lavender: "Matched <order>" with a link to the order detail, "No order found", or "No ERP connected").
2. **Summary sentence**: `report.summary` in large text via `DocText`.
3. **Tabs** (pill tabs, solid black when active): **Exceptions** (default) · **Documents** · **Fields** · **Trajectory** · **Activity**. The `tab` query parameter holds it.

**Exceptions tab** — the review workspace, a two-pane layout:

- **Left pane** (about 35%), `ExceptionList`: exceptions grouped by severity (critical first); each item shows the check name (human label from the catalogue), the severity chip, the documents involved as small chips, and the Disposition chip. A toggle "Only to decide" hides dispositioned items. Below, a collapsed "Passed checks (N)" list and "Skipped checks (N)" with reasons.
- **Right pane**, `ExceptionDetail` for the selected exception (`?exception=<id>`; the first undispositioned one by default):
  1. Header: severity chip, `field` and `check_id` in mono, origin ("Rule", "Semantic", "Planner", "System").
  2. Description (`DocText`).
  3. **EvidenceComparison**: two columns A and B, each with the document label, the value (`DocText`, list values one per line), and a **source chip** ("p. 3 · Commercial Invoice") that opens the viewer at that source. If a side is the ERP, it shows the order id and links to it.
  4. **SourceViewer** (§5.3): the original page with the cited text highlighted. At 1440 px and wider both sources A and B are shown side by side; below that, a two-tab switcher.
  5. **ResolutionPanel** (§5.4): action, addressee, drafted message, rationale, similar cases.
  6. **DispositionBar** (§5.5): *Confirm*, *Correct*, *False alarm*, plus *Approve resolution*.

Keyboard: `j`/`k` next and previous exception; `1`, `2`, `3` the three Disposition choices; `Shift+Enter` opens the approval dialog (never approves directly); `?` shows the shortcut list. After a Disposition is recorded, focus moves to the next undispositioned exception (a user setting, on by default).

- **Review footer** (sticky): "N to decide" and, for `awaiting_review`, the black **Complete review** button (enabled when no warning or critical exception lacks a Disposition; a note field in a small dialog; `POST /sessions/:id/review-complete`).

**Documents tab**: the `PageMap` (§5.6) for every file; three document cards (BoL, Invoice, Packing List) with page ranges, classification confidence, and an "ignored" or "missing" marker; each card has "Open" to view it. Extra pages typed "other" are listed.

**Fields tab**: three columns of extracted fields with `ConfidencePill`, a grounding icon, and the value (`DocText`). Clicking a field opens its source in the viewer drawer. When a Reference Order exists, a fourth column shows the ERP value for fields that have one.

**Trajectory tab**: `TrajectoryTimeline` (§5.7) in static mode, with a per-call usage table (model, prompt version, tokens, latency, cost) below.

**Activity tab**: the audit log for this session (`GET /sessions/:id/audit-log`) as a timeline: who did what and when, no document text.

### 4.5 `MetricsPage` (`/metrics`)

Reads `GET /metrics/eval-runs/latest`. Purpose: let an evaluator see measured quality at a glance, honestly.

**Header**: title "Evaluation", subtitle describing the dataset; segmented controls for **tier** (`Synthetic`, `Real-format`, `Real`) and **split** (`Test` default); the run's date, dataset version, manifest hash prefix, models, prompt versions, and git commit in a muted line, with a link to the run's JSON.

**Always-visible notice** (lavender banner): "Measured on generated shipments. Recall applies to the injected error types, not to every error that real documents can contain."

**Sections**:

1. **Headline** (`HeadlineGrid`): cards for each PRD metric: name, target, observed, a Pass/Miss chip, and `k/n` where applicable. Tiers without thresholds show observed values only.
2. **Baselines** (`BaselineChart`): grouped bars for precision, recall, and F1 for rules only, model only, and hybrid, with a small table of critical miss rate, cost, and latency beneath.
3. **Calibration** (`ReliabilityChart`): the reliability diagram (confidence against accuracy, with the diagonal) and the bin table.
4. **Detection by family** (`FamilyChart`): recall per mutation family, with "n too small" markers.
5. **Latency and cost**: p50 and p95 table with the phase breakdown.
6. **Cross-model comparison**: a table (primary against comparison), labelled informational.
7. **Review-time study**: when published: medians by condition, the ratio, human recall and precision, and the caveats.

Empty state when nothing is published: "No evaluation has been published yet." In demo mode the page is public.

### 4.6 `IntegrationsPage` (`/integrations`)

Admin only. Tabs: **API keys** · **Webhooks** · **MCP** · **ERP** · **Email**.

- **API keys**: table (name, prefix, scope chip, created, last used, status); **Create key** dialog (name, scope with a short explanation of each) → a **secret reveal dialog** showing the key once with a Copy button and the warning "You won't be able to see this again"; Revoke with a confirm dialog.
- **Webhooks**: list with active toggle; **Create** dialog (HTTPS URL, event checkboxes) → one-time signing secret reveal; per-row **Deliveries** drawer (status, attempts, response code, time), **Send test**, **Rotate secret**, **Delete**. A short "How to verify signatures" panel with the Python and JavaScript snippets from the Integrations Spec.
- **MCP**: the connection snippets from `GET /integrations/mcp-config` with Copy buttons (remote URL form and desktop-client JSON form), the list of six tools with their required scope, and a link to create a key.
- **ERP**: a status card (connector name, health chip, detail); **Test connection** (`POST /connector/test`); an order search box that shows what the connector can see (read only).
- **Email**: status card from `GET /intake/email/status`: configured or not, last poll, messages processed, recent errors.

### 4.7 `StudyPage` (`/study`)

Admin only. Implements HITL Review Spec §8.3.

1. **Start**: participant id field, the consent text and checkbox, "Begin".
2. **Item runner**: shows "Item i of 10". The condition decides the view: *manual*: the PDFs in a plain viewer with no FreightCheck output; *tool*: the normal shipment review UI for the seeded session. A visible timer starts when the item appears and stops on submit.
3. **Answer form**: decision (`Ready to file` / `Needs fixes`) and a list of discrepancies (document, canonical field dropdown, description). Submit calls `POST /study/results` and advances.
4. **Finish**: thanks, and the owner's CSV export link.

The study page is visually plainer than the rest (no sidebar) to keep both conditions comparable.

---

## 5. Key Components

All components live under `src/components/` in the folders in §10. Each takes typed props from `src/types/`.

### 5.1 `ProcessingView`

Shows live progress for a `processing` session.

- A vertical **step list** with one row per stage in graph order: Classify pages, Extract fields, Look up ERP order, Check documents (with "iteration N of up to M"), Draft resolutions, Compile report. Each row is pending, running (spinner), or done (check, with its duration from `node_log`). The step shown as running is the next stage after the last `node_completed`.
- **Budget meters**: tokens used out of the budget and elapsed seconds out of the time budget, from the trajectory.
- A **live timeline** of planner decisions and tool calls as they arrive (`TrajectoryTimeline` in live mode).
- An `aria-live="polite"` region announces step changes.
- If still `processing` after 180 seconds: a non-error note "Taking longer than expected" and a Refresh button.

### 5.2 `DocText`

Renders any document-derived string. Props: `{ value: string | number | null; maxLength?: number; mono?: boolean }`.

- Plain text only (React escaping), preserving line breaks; no links, no markdown, no HTML.
- Subtle monospace on a faint background so document origin is visible; long text truncates with "Show more".
- `null` renders as a muted "—".

Every string under the response's `untrusted_paths` must go through `DocText` (a lint rule or test flags direct rendering of known untrusted fields).

### 5.3 `SourceViewer`

Renders an original page with the cited text highlighted. Props: `{ sessionId: string; fileId: string; page: number; textSpan?: string; label?: string }`.

- Fetches `GET /sessions/:id/files/:file_id` with the `Authorization` header, builds a blob URL, and renders with `pdfjs-dist` (canvas plus text layer). The PDF.js worker is imported through Vite (`?url`).
- **Highlight**: normalise whitespace and case in the page text layer and in `textSpan`, locate the span as a run of text-layer items, and draw highlight rectangles over them. Scroll the highlight into view. If it cannot be found on the page, show a muted chip "Couldn't locate this exact text on the page" and display `textSpan` in a callout (the page still shows).
- **Scanned pages** (no text layer): show the page image and a callout with the cited text and "Scanned page: cannot be highlighted".
- `404 original_unavailable`: render `OriginalUnavailable`: "The original has expired. Cited text:" with the span in `DocText`.
- Controls: page prev/next within the file, zoom, "Open file in new tab" (via the blob URL), and a label chip ("Commercial Invoice, p. 3").
- Caches the loaded document per file in the viewer store; releases blob URLs on unmount.

### 5.4 `ResolutionPanel`

Props: `{ session: AuditSession; exception: ExceptionRecord }`.

- If `exception.resolution` is null: "No recommendation" (with the reason if the trajectory recorded `resolution_failed`) and, for `info`, nothing.
- Otherwise: an **action** chip (human label), the **addressee** chip, the **drafted message** (subject and body in a bordered block via `DocText`; "Edited" tag when edited), **Copy message**, **Edit** (opens `EditMessageDialog`), the **rationale**, and **Similar cases** (accordion: summary text, action, addressee, origin).
- **Approve resolution** (black pill) opens `ApprovalDialog`, which first calls `POST …/resolution/preview` and shows exactly what will happen (the message, and the ERP effect: "Adds a note to order X and sets status Y" or "No ERP push: <reason>"). Its confirm button calls approve with the returned `preview_hash`. After approval the panel shows an approval stamp (who, when, edited) and `ErpSyncChip` with **Retry** when failed.
- Buttons are disabled with an explanatory tooltip when the session status or the Disposition forbids approval (HITL Review Spec §3.3).

### 5.5 `DispositionBar`

Three segmented choices: **Confirm** (accepted), **Correct** (opens a small form: document, field, corrected value, optional note), **False alarm** (rejected, optional note). The current Disposition is highlighted; choosing another replaces it. Each action calls the disposition route, then updates the cache and advances focus. `review_seconds` is measured by `useActiveTimer` (visible and focused time on the exception, capped at 1,800 s) and sent with the call. Info exceptions show no bar.

### 5.6 `PageMap`

For each `PacketFile`, a horizontal strip of page cells coloured by assigned type (Bill of Lading, Invoice, Packing List, other) with the type letter, a tooltip with page number and confidence, and click-to-open in the viewer. Uncertain pages (confidence under the threshold) have a dashed outline. In `received` and `awaiting_review` states the Operator can select a range of pages and set its type; this stages `type_overrides` for **Re-run**.

### 5.7 `TrajectoryTimeline`

As v1, extended. Props: `{ plannerDecisions; toolCalls; nodeLog; mode: "live" | "static" }`.

- Items in time order: `NodeRow` (node completed, duration), `PlannerDecisionCard` (iteration badge, rationale in italic, chosen tool chips, terminate marker), `ToolCallRow` (tool name mono, args summary, status, duration; click expands full args and result JSON in a mono block, all via `DocText`).
- Live mode auto-scrolls on new items; static mode does not.

### 5.8 Other components

| Component | Purpose and key props |
|---|---|
| `StatusChip`, `SeverityChip`, `DispositionChip`, `ErpSyncChip`, `DataClassChip`, `SourceBadge` | The mappings in §2.3. Props: the enum value |
| `ConfidencePill` | `{ confidence: number; rationale?: string \| null; grounding?: GroundingStatus }` with tooltip |
| `StatCard`, `TintCard` | `{ label; value; icon; tint; onClick? }` for the pastel cards |
| `ShipmentTable`, `ShipmentRow` | The inbox table |
| `FilterPopover` | Filters with count badge |
| `ExceptionList`, `ExceptionListItem`, `ExceptionDetail`, `EvidenceComparison` | The review workspace |
| `ReviewBanner`, `AutoClearBanner`, `ErrorBanner`, `ReplayBanner`, `OriginalsBanner` | Banners (§4.4) |
| `ReferenceOrderPanel` | The ERP order summary and its lines, shown from an exception or the ERP stat card |
| `StagedFile`, `DropZone` | Intake |
| `RerunDialog` | Type overrides, ERP order link, run |
| `SecretRevealDialog` | One-time secret display with Copy and an explicit acknowledge |
| `KeyTable`, `WebhookTable`, `DeliveryDrawer` | Integrations |
| `HeadlineGrid`, `BaselineChart`, `ReliabilityChart`, `FamilyChart` | Metrics |
| `ErrorDisplay` | `{ error: ApiError \| Error; onRetry? }`: the plain message, request id, and a retry or link |
| `EmptyState`, `Skeleton*` | Empty and loading states |
| `ConfirmDialog` | Destructive confirmations (revoke key, delete originals) |

---

## 6. Data Layer

### 6.1 API client (`src/api/`)

`client.ts` wraps `fetch`: base URL from `VITE_API_URL`, the Bearer token from the auth store, JSON handling, and error parsing into `ApiError { status, error, detail, requestId, errors }` from the API Contract envelope. A `401` triggers the sign-out flow. Endpoint modules (`auth.ts`, `upload.ts`, `sessions.ts`, `review.ts`, `erp.ts`, `integrations.ts`, `metrics.ts`, `demo.ts`, `study.ts`) are thin typed functions over `apiFetch<T>`. Components never call `fetch`.

### 6.2 Streaming (`src/api/sse.ts`, `useSessionStream`)

`EventSource` cannot send headers, so the stream is read with `fetch` and a small SSE parser (id, event, data lines; ignores comment lines).

`useSessionStream(sessionId, enabled)`:

1. Opens `GET /sessions/:id/events` with `Authorization` and, on reconnect, `Last-Event-ID`.
2. For each event, patches the TanStack Query cache for `["session", id]` and `["trajectory", id]` (for example appends the node to a local progress state, marks an exception added) and invalidates the session query on `exception_added`, `node_completed`, and `status_changed`.
3. On a terminal `status_changed`, fetches `GET /sessions/:id` once, stops, and closes.
4. On a network error, reconnects with exponential backoff (500 ms doubling) up to 5 times, then **falls back to polling** `GET /sessions/:id/trajectory` every 2 seconds (stopping on a terminal status).
5. Cleans up on unmount or id change (abort controller); safe under React 18 Strict Mode (no duplicate connections).

### 6.3 Queries and mutations (TanStack Query)

| Key | Source | Notes |
|---|---|---|
| `["health"]` | `GET /health` | Stale after 60 s; drives demo mode and retention text |
| `["me"]` | `GET /auth/me` | |
| `["sessions", filters]` | `GET /sessions` | Refetch on focus |
| `["queue", page]` | `GET /review/queue` | |
| `["session", id]` | `GET /sessions/:id` | Updated by the stream |
| `["trajectory", id]` | `GET /sessions/:id/trajectory` | Used for polling fallback and live view |
| `["audit-log", id]` | `GET /sessions/:id/audit-log` | |
| `["orders", query]` | `GET /reference-orders` | Debounced 300 ms |
| `["order", ref]` | `GET /reference-orders/:id` | |
| `["keys"]`, `["webhooks"]`, `["deliveries", id]`, `["mcp-config"]`, `["email-status"]`, `["connector-health"]` | Integration routes | |
| `["eval-latest", tier, split]` | `GET /metrics/eval-runs/latest` | |
| `["samples"]` | `GET /demo/samples` | |

Mutations: upload, audit, rerun, disposition, preview, approve, review-complete, erp-push, auto-clear-revoke, delete-files, key and webhook CRUD, demo-run, study-result. Dispositions update the cache optimistically and roll back on error; approvals do **not** update optimistically (they wait for the server, including the push result). After any review mutation, invalidate `["session", id]`, `["sessions"]`, and `["queue"]`.

Default query options: `retry: 1` for GETs (never for `4xx`), `staleTime: 15 s`, errors surfaced through `ErrorDisplay` or toasts.

### 6.4 Zustand stores

| Store | State |
|---|---|
| `authState` | token, scope (from `/auth/me`), `signIn`, `signOut` (token in `sessionStorage` only) |
| `uploadState` | staged files, per-file labels, options, `reset()` |
| `viewerState` | open documents per file, current page and highlight, blob URL cache |
| `uiState` | sidebar collapsed, "auto-advance after decision" setting |

Everything else is local component state or server state in the query cache.

### 6.5 Hooks

`useSession`, `useSessionStream`, `useSessions`, `useReviewQueue`, `useReferenceOrders`, `useDisposition`, `usePreviewApproval`, `useApprove`, `useCompleteReview`, `useRerun`, `useActiveTimer`, `useKeyboardShortcuts`, `useHealth`, `useMe`, plus one hook per integration resource. Named exports; one hook per file.

---

## 7. Error Handling (UI)

Every API error produces a plain message (Error Handling §13); never a stack trace or raw JSON. Messages come from `detail`; behaviour from `error`.

| Scenario | UX |
|---|---|
| Invalid or oversized file, packet limits | Inline on the staged file, or above the drop zone (§4.3) |
| `no_valid_files` | Banner above the drop zone with each file's reason |
| Upload or audit `5xx` / `503` | Toast with the message and a retry action |
| `duplicate_audit`, `invalid_state` | Toast; the page refetches the session |
| `insufficient_scope` | Toast naming the needed scope; the control is also hidden or disabled by scope |
| `rate_limited` | Toast "Slow down"; automatic retry after `Retry-After` for GETs |
| `llm_quota_exhausted`, `llm_unavailable` | Shown in the session's failed state with the plain message |
| `data_policy_violation` | Failed state with the data-policy message and a link to the explanation |
| `original_unavailable` | Viewer fallback (§5.3) |
| `connector_unavailable` | ERP panels show "ERP unreachable" with a retry; never blocks other work |
| Stream failure | Silent reconnect, then polling; if polling fails, a toast "Lost connection" |
| `404 session_not_found` | `ErrorDisplay` with a link to `/shipments` |
| Anything unexpected | "Something went wrong. Reference <request id>." |

---

## 8. Accessibility

The bar is higher than v1 and is tested (Testing Spec §7.2).

- Semantic HTML; landmarks (`header`, `nav`, `main`); every icon button has an `aria-label`.
- `@axe-core/playwright` runs on the five main screens; serious and critical violations fail CI.
- Focus is visible everywhere; dialogs trap and restore focus (Radix); the two-pane review workspace is fully keyboard operable (§4.4).
- Colour is never the only signal; chips carry text; severity and Disposition have icons.
- Progress changes and toasts are announced through live regions.
- The PDF viewer's highlight is also described in text (page and cited span).
- Respect `prefers-reduced-motion`. Contrast at WCAG AA or better for text and controls.
- Not in v2: a full screen-reader audit of the PDF canvas, high-contrast theme, translations.

---

## 9. Build and Configuration

**`vite.config.ts`**: React plugin; alias `@` to `src`; dev server port 5173; worker handling for `pdfjs-dist` (import the worker with `?url`). **`tsconfig.json`**: `strict`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, `jsx: react-jsx`, path alias `@/*`. **Tailwind**: `tailwind.config.ts` defines the tokens of §2.2 and the `tailwindcss-animate` plugin; `components.json` configures shadcn (components generated into `src/components/ui/`).

**`package.json` scripts**: `dev`, `build` (`tsc --noEmit && vite build`), `preview`, `lint` (`eslint src --max-warnings 0`), `typecheck`, `test` (`vitest run`), `test:watch`, `test:e2e` (`playwright test`), `check:types` (the Data Models parity script).

**`vercel.json`**: as Environment Setup §5.2. **Environment**: only `VITE_API_URL`.

---

## 10. File Structure

```
frontend/
├── package.json  tsconfig.json  vite.config.ts  tailwind.config.ts  components.json  vercel.json  .env.example
├── index.html
├── e2e/                                # Playwright (Testing Spec §7.3)
└── src/
    ├── main.tsx  App.tsx  routes.tsx
    ├── api/            client.ts  sse.ts  auth.ts  upload.ts  sessions.ts  review.ts  erp.ts  integrations.ts  metrics.ts  demo.ts  study.ts
    ├── types/          index.ts                      # mirrors Data Models §4
    ├── lib/            format.ts  untrusted.ts  pdf.ts  keyboard.ts  labels.ts   # labels.ts: human names for check ids, actions
    ├── state/          authState.ts  uploadState.ts  viewerState.ts  uiState.ts
    ├── hooks/          one file per hook (§6.5)
    ├── pages/          LoginPage  InboxPage  NewShipmentPage  ShipmentPage  MetricsPage  IntegrationsPage  StudyPage  NotFoundPage
    ├── components/
    │   ├── ui/                                       # shadcn-generated primitives
    │   ├── layout/     AppShell  Sidebar  TopBar  Breadcrumbs  CommandPalette  DemoBanner
    │   ├── common/     DocText  chips  ConfidencePill  StatCard  TintCard  ErrorDisplay  EmptyState  Skeletons  ConfirmDialog  SecretRevealDialog
    │   ├── inbox/      ShipmentTable  ShipmentRow  FilterPopover
    │   ├── intake/     DropZone  StagedFile
    │   ├── shipment/   ProcessingView  PacketView  ReportView  ExceptionList  ExceptionDetail  EvidenceComparison
    │   │               ResolutionPanel  ApprovalDialog  EditMessageDialog  DispositionBar  SourceViewer  PageMap
    │   │               ReferenceOrderPanel  TrajectoryTimeline  ActivityTimeline  RerunDialog  banners/
    │   ├── metrics/    HeadlineGrid  BaselineChart  ReliabilityChart  FamilyChart
    │   ├── integrations/ KeyTable  WebhookTable  DeliveryDrawer  McpPanel  ErpPanel  EmailPanel
    │   └── study/      StudyStart  StudyItem  AnswerForm
    ├── styles/         globals.css  tokens.css
    └── tests/          mirrors src/ (Testing Spec §7.1)
```

---

## 11. Explicit Non-Goals (Frontend)

If the coding agent is tempted to add any of these, stop and re-read the PRD.

- Dark mode, mobile layouts, i18n, a settings page beyond Integrations.
- Multi-user features: roles, assignments, comments, presence, notifications.
- Bounding-box or free-form annotation on documents (the highlight uses text spans; boxes are a later enhancement).
- Editing extracted values in place (corrections are Dispositions).
- Editing a Resolution's action or addressee.
- Bulk actions on exceptions or shipments.
- Rendering document text as HTML, markdown, or links.
- Analytics or tracking instrumentation.
- Charting outside the metrics page.
