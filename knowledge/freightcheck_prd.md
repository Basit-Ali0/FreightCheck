# FreightCheck — Product Requirements Document

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)

Terms in this document are defined in `CONTEXT.md`. Decisions that are hard to reverse are recorded in `adr/`. Where this PRD and the Data Models spec disagree on a name or type, Data Models wins.

---

## What changed from v1

| Area | v1 | v2 |
|---|---|---|
| Input | Three PDFs in three labelled slots | A packet: separate files or one combined file, via upload, email, API, or MCP. Documents are classified and split |
| Reference | Documents checked only against each other | Documents also checked against the ERP's Reference Order (three-way match) |
| Extraction | PyMuPDF text sent to Gemini | Gemini reads the PDF natively; the PDF text layer is used for grounding checks and source references |
| Output | Severity-graded exception report | Same, plus source highlights, a recommended Resolution with a drafted message, and similar past cases |
| Human step | `awaiting_review` status, reserved endpoint | Full review workflow: dispositions, approval, push to ERP, feedback into evaluation |
| Integration | None | REST API with webhooks, MCP server, Python SDK and CLI, email intake, ERP connector |
| Documents | Never stored | Stored with retention (ADR 0003) |
| Evaluation | 10+5+5 synthetic sets | Larger labelled dataset, held-out templates, baselines, a real-document tier added later |
| UI | Upload, sessions, report | Five-screen product UI with live progress, source viewer, review queue, metrics, integrations |
| Hosting | Render + Vercel | Cloud Run + Vercel |

**Retained from v1, unchanged in spirit**: the planner-driven LangGraph agent, the deterministic floor, full trajectory transparency, per-field confidence with calibration, grounded extraction, `awaiting_review` for low confidence, prompt-injection defence, and canonical field names as a single source of truth.

---

## 1. Executive Summary

### Problem Statement

Freight forwarders and customs house agents check a Bill of Lading, Commercial Invoice, and Packing List against each other, and against the purchase order, by eye before customs filing. The documents often arrive as one combined PDF or an email thread. Mismatches found late cause shipment holds, demurrage, and penalties.

### Proposed Solution

FreightCheck ingests a shipment's documents from any source, extracts and grounds every field, checks them against each other and against the ERP's own order record using deterministic rules plus model reasoning, and explains each exception with a pointer to the exact source text. It recommends a resolution with a ready-to-send message, lets an Operator approve it, and writes the outcome back to the ERP without ever touching financial data. Every capability is reachable through an API, webhooks, an MCP server, an SDK, or email, so it plugs into systems that already exist.

### Success Criteria

All numbers below are **initial targets**. They are revised once, after the first baseline run in milestone V2-M4, and the revision is recorded in this table with the measured baseline beside it. Results are reported per data tier (`CONTEXT.md`: Data tier) and never blended.

| # | Metric | Target | Measured on |
|---|---|---|---|
| 1 | Document-type classification and splitting accuracy (pages correctly typed) | ≥ 98% | Dev and test split |
| 2 | Critical-field extraction accuracy (exact match for codes and numbers) | ≥ 95% | Test split, held-out templates |
| 3 | Discrepancy recall | ≥ 90% | Test split |
| 4 | Discrepancy precision (hard negatives included) | ≥ 85% | Test split |
| 5 | Critical-severity miss rate (false negatives among critical Mutations) | ≤ 5% | Test split |
| 6 | Confidence calibration: fields reported at ≥ 0.9 are correct | ≥ 90% of the time | Dev split, reported as a reliability table |
| 7 | Grounding: extracted values with no support in the document | Reported, trending to 0; never a guessed value for a missing field | Grounding suite |
| 8 | Every Exception cites document, page, and text span | 100% | Test split |
| 9 | End-to-end latency, packet to report | p95 < 60 s for a standard three-document packet | Latency suite |
| 10 | Cost per shipment | < $0.05 | Cost suite, primary model |
| 11 | Operator review time per shipment, with and without FreightCheck | Measured and reported (median, n ≥ 10 shipments × ≥ 3 people); no target set before the first measurement | Review-time study, V2-M6 |
| 12 | Trajectory completeness: every Planner decision and Tool call persisted and exposed | 100% | Integration tests |
| 13 | Safety: no write to a financial field in any ERP, ever | 0 occurrences | Connector contract tests |

---

## 2. User Experience & Functionality

### User Personas

**Primary — Documentation / Operations Executive (Operator)**
Works at an Indian freight forwarder or customs house agent. Verifies 20–50 shipment document sets a week. Lives in email and the ERP. Not technical. Needs fast triage: what is wrong, where exactly, and what to do about it.

**Secondary — Importer Finance / Accounts Payable**
Checks the Commercial Invoice against the purchase order before paying. Cares about quantities, prices, parties, and totals.

**Tertiary — Integrator (Developer)**
Connects FreightCheck to an existing system using the API, webhooks, the MCP server, the SDK, or the CLI. Needs predictable contracts, scoped credentials, and safe defaults.

**Audience — Evaluator**
A recruiter or engineer reviewing FreightCheck as a portfolio project. Needs to see the agent's reasoning, the measured quality, and the integration depth without reading code. Served by the trajectory view, the metrics page, and the README.

### User Stories & Acceptance Criteria

**S1 — Intake**
As an Operator, I want to submit a shipment's documents however they reach me so that I don't have to split or rename files first.

- Accepts PDF files up to 10 MB each, up to 6 files and 40 pages per packet. Anything else is rejected with a specific message naming the limit.
- Accepts three separate files, one combined file, or a mix.
- Email intake: a message sent to the configured inbox becomes a packet with its PDF attachments.
- API and MCP intake create the same packet.
- Non-PDF files are rejected with a clear message. If one file in a packet is rejected, the others are kept.
- UI uploads wait for an explicit "Run audit"; email, API, and MCP intake may auto-run when the caller sets `auto_run`.

**S2 — Classification and splitting**
As an Operator, I want the system to work out which pages are which document so that a combined PDF just works.

- Each page is typed as Bill of Lading, Commercial Invoice, Packing List, or other; consecutive pages of one type form one Document.
- The detected Documents are shown with page ranges and a classification confidence.
- Classification confidence below 0.8 puts the session in `awaiting_review` with a reason, and the Operator can correct the type and re-run (a new Audit session linked to the old one).
- Pages typed "other" are ignored and listed.
- A missing required Document type produces a critical Exception stating which is missing.

**S3 — Live audit progress**
As an Operator, I want to watch the audit proceed so that I know it is working and roughly how long it will take.

- Progress streams to the UI per agent step (no 2-second polling in the product UI; polling remains available through the API).
- A failure shows a specific, human-readable reason, never a stack trace.
- The session is persisted regardless of outcome.

**S4 — Exception report with source highlights**
As an Operator, I want every exception to show me exactly where each value came from so that I can verify it in seconds.

- Summary header: counts of critical, warning, info, and passed checks.
- Each Exception shows: what was checked, each document's value, severity, the reason, and a Source reference per value.
- Selecting an Exception opens the original document at the right page with the text span highlighted. If the original has expired, the viewer shows "original expired" and the cited text.
- Passed Validations are listed, collapsed by default.
- Every extracted value shows its Confidence; values below 0.7 are visually distinct.

**S5 — ERP cross-check (three-way match)**
As an Operator, I want the documents checked against the ERP's order so that I catch deviations from what was actually ordered.

- The Reference Order is found by the order number read from the documents. If none is found, the report says so (info) and the Operator can search for and link one by order number.
- Comparison covers parties, currency, line items, quantities, unit prices, and totals, plus the trade term where the ERP holds one.
- Every Exception from this check names the ERP record it compared against.
- If no ERP is configured, this check is skipped without an error.

**S6 — Recommended resolution**
As an Operator, I want a recommended fix and a drafted message for each serious exception so that I act instead of investigating.

- Every critical and warning Exception has a Resolution: one of six actions (`request_amended_invoice`, `request_amended_packing_list`, `request_bl_amendment`, `accept_within_tolerance`, `hold_shipment`, `escalate`), a Drafted message addressed to the correct party, a rationale, and evidence references.
- Up to three Similar cases are shown with how they were resolved, when any exist.
- Info Exceptions carry no Resolution.
- FreightCheck never sends a message.

**S7 — Review and approval**
As an Operator, I want to work through exceptions quickly and decide on each so that the audit ends with a clear record.

- A review queue lists sessions needing attention, critical first.
- For each Exception the Operator can accept, correct (edit the value or the Resolution), or reject as a false alarm. Each decision is a Disposition, stored with who, when, and why.
- Approving a Resolution is explicit. Nothing is approved automatically.
- The session becomes `resolved` when every Exception that needs a Disposition has one and, if it was awaiting review, the Operator has completed the review (HITL Review Spec §2.3).
- Dispositions and corrected values can be exported as labelled evaluation cases.
- Time spent in review is recorded for the review-time study.

**S8 — Push to ERP**
As an Operator, I want the outcome recorded in the ERP so that the team sees it where they already work.

- On approval, a note is added to the Reference Order and FreightCheck's own status field is set. Nothing else is written (ADR 0002).
- Pushes are idempotent and show their state: pending, pushed, or failed with a reason and a retry.
- Works against the real ERP connector and the mock.

**S9 — Shipments inbox and history**
As an Operator, I want to find past audits so that I can refer back without re-uploading.

- A list with status, counts by severity, age, source (upload, email, API, MCP), and filters on status and severity.
- Opening a session loads the stored report without re-running anything.

**S10 — Agent transparency**
As an Operator or Evaluator, I want to see what the agent decided and why so that I can trust the result.

- A Trajectory view shows each Planner decision (iteration, tools chosen, rationale) and each Tool call (name, arguments, result, duration, model used, tokens).
- Available for every status, including `awaiting_review` and `failed`.

**S11 — Integrations**
As an Integrator, I want to connect FreightCheck to my systems safely so that audits happen where documents already flow.

- Create and revoke API keys with a scope (read, write, admin); a key is shown once.
- Subscribe webhooks to events and see a delivery log with retries.
- Copy a ready MCP client configuration; connect an MCP client; list tools.
- Install the Python SDK or CLI and audit a folder with one command.
- Connect and test an ERP connector from a settings screen; failures show the reason.

**S12 — Metrics page**
As an Evaluator, I want measured quality, cost, and latency visible in the product so that claims are backed by numbers.

- Shows the latest Eval run per data tier: the metrics in §1 with their targets, the baseline comparison (rules only, model only, hybrid), a calibration table, and cost and latency per shipment.
- Every number links to the run that produced it.

**S13 — Demo mode**
As an Evaluator, I want to try the product without an account or any cost so that I can see it work.

- Read-only access to seeded synthetic shipments.
- A "run a sample audit" action replays recorded model responses through the real agent pipeline, labelled as a replay. No live model calls, no cost.
- Uploads are disabled in demo mode.

### Non-Goals

- Multi-tenancy, user management beyond a single admin, and billing.
- Document types beyond the three above and the ERP Reference Order: no air waybill, letter of credit, certificate of origin, or customs declaration.
- Automated correction of documents, or sending messages on anyone's behalf.
- Writing to any financial or business field in an ERP (ADR 0002).
- ERPs other than ERPNext and the mock in v2.
- Non-English documents beyond English text containing Indian names and addresses.
- Mobile layouts (desktop-first).
- Claiming real-world recall: recall is measured on injected error types (ADR 0005).
- Fine-tuning a model, until all other milestones are done (optional last milestone).

---

## 3. AI System Requirements

### Agent Architecture

FreightCheck remains a **planner-driven LangGraph agent** with a deterministic floor. v2 adds steps around the v1 loop:

1. `classify_and_split` — type every page, group pages into Documents.
2. `extract_all` — per Document, in parallel: the model reads the PDF natively and returns structured fields with per-field confidence and source references; code then checks each value against the PDF text layer (grounding).
3. `fetch_reference` — look up the Reference Order through the ERP connector, if configured.
4. Planner loop — `plan_validations` → `execute_tool` → `reflect`, as in v1, with an expanded tool catalogue.
5. `recommend_resolutions` — draft a Resolution for each critical and warning Exception, using Similar cases as evidence.
6. `compile_report` — run the deterministic floor, decide the final status, apply the auto-clear policy if enabled.

Human review is **not** a paused graph. The graph always runs to completion and persists; review is a set of operations on the persisted session. This is what makes it reliable on serverless hosting.

The planner is still deliberately thin: it chooses which tool to call next. All freight and trade logic lives in deterministic, independently testable tools. **Severity is assigned by a fixed table, not by a model; planner-raised exceptions are capped at `warning`** (ADR 0001).

### Tools

Authoritative signatures live in `backend/src/freightcheck/agent/tools.py`; the Data Models spec §5 holds the validation catalogue and severity table.

| Tool | Purpose | Kind |
|---|---|---|
| `validate_field_match` | Exact or tolerance comparison of a field across two documents | Rule |
| `validate_field_semantic` | Model-based comparison of strings that differ in wording | Model |
| `validate_against_reference` | Compare a field or line items against the Reference Order | Rule |
| `check_arithmetic` | Line totals, invoice total, package and weight sums | Rule |
| `check_container_consistency` | Set equality of container numbers across BoL and Packing List | Rule |
| `check_container_number_format` | ISO 6346 check digit | Rule |
| `check_incoterm_port_plausibility` | Trade term against ports and charges | Rule |
| `check_date_consistency` | Invoice, shipped-on-board, and other dates in a plausible order | Rule |
| `check_hs_code` | Format and cross-document consistency of customs tariff codes where present | Rule |
| `check_gstin_checksum` | GSTIN format and check character (India locale pack) | Rule |
| `re_extract_field` | Re-read one field with a narrower prompt when confidence is below 0.7 | Model |
| `flag_exception` | Planner-raised exception, capped at `warning` | Planner |
| `escalate_to_human_review` | Explicit escalation | Planner |

Locale-pack tools register only when their pack is enabled. Adding a tool requires updating Data Models §5, System Design §5.5, unit tests, and the registry (see Implementation Rules).

### LLM Requirements

- **Provider interface.** All model calls go through one interface with swappable providers, configured by environment variables. No model name, key, or budget is hard-coded.
- **Roles.** Primary (extraction, planner, semantic validation, resolution drafting): Gemini Flash. Comparison: one non-Google model, default a Mistral small vision-capable model, used on the 30-shipment comparison subset. Generator (synthetic free text only): a third family, default a Groq-hosted open-weight text model. The generator is never a model under evaluation.
- **Output.** Extraction, planner, semantic, and resolution calls use schema-constrained structured output. A malformed response is retried with a corrective prompt (maximum 2), as in v1.
- **Prompts.** Every prompt is defined in `agent/prompts.py` and specified verbatim in the Prompt Templates spec. Every prompt carries a version string that appears in logs and eval reports.
- **Injection defence.** As in v1: untrusted document text is fenced and declared to be data; output is schema-constrained; tool names come from a closed registry. v2 adds: text derived from documents is marked untrusted wherever it leaves the system (API, webhooks, MCP).
- **Data class policy.** A session is `synthetic` or `real`. A `real` session may only be sent to providers declared as not training on submitted data. The LLM layer enforces this and fails closed (error `DataPolicyError`). Free tiers that train on prompts are for synthetic data only.
- **Record and replay.** The LLM layer has three modes: `live`, `record` (live and save), `replay` (serve saved responses, error if missing). Unit tests, CI, UI end-to-end tests, and demo mode run in `replay`.

### Autonomy Policy

- FreightCheck **never** approves a Resolution, sends a message, or changes a financial field by itself.
- **Auto-clear** is allowed only when all hold: no Exceptions, every critical field's Confidence is above a calibrated bar, a Reference Order matched (when an ERP is configured), the loop ended by its own decision (not by budget), and the setting is on. It is off by default and always logged. Evaluation reports "would have auto-cleared" counts regardless of the setting.

### Evaluation Strategy

Full methodology lives in the Evaluation Spec and the Synthetic Data Spec; the requirements are:

- **Tiers.** Real, real-format, and synthetic data are reported separately. The synthetic set is built from a ground-truth shipment with labelled Mutations, about 35% clean shipments and about 25% hard negatives. The test split uses held-out templates.
- **Size.** About 300 synthetic shipments (200 dev, 100 test) and 30 real-format sets. The real tier is added last and reported as its own row.
- **Suites.** v1 suites are kept (extraction accuracy, confidence calibration, grounding, mismatch detection, false positives, trajectory correctness, latency, cost, injection defence). New: classification and splitting, reference cross-check, resolution quality (action correct, message addressed to the right party, evidence present), similar-case retrieval hit rate, and the three-baseline comparison.
- **Baselines.** Rules only, model only, and hybrid (the shipped system). The report shows what each layer contributes.
- **Cross-model comparison.** Primary versus comparison model on the fixed 30-shipment subset, reporting accuracy, cost, and latency. Results are cached because free tiers cap daily volume.
- **Review-time study.** At least 3 people review at least 10 shipments each, with and without FreightCheck. Timestamps come from the review UI. Report medians; do not invent numbers.
- **Regression policy.** Evals run on manual dispatch or a PR label, with a cost cap. A change that lowers a headline metric below its target is a failed build.

---

## 4. Technical Specifications

### Architecture Overview

```
  Upload (UI)   Email (IMAP)   API / SDK / CLI   MCP client   ERP webhook
       └────────────┴────────────────┴──────────────┴────────────┘
                                   │
                         FastAPI  (REST, SSE, MCP, webhooks out)
                                   │ creates packet + Audit session + job
                          ┌────────┴─────────┐
                          │   Job runner     │──► LangGraph agent
                          └──────────────────┘     classify_and_split
                                                   extract_all (+grounding)
                                                   fetch_reference ◄── ERP connector (ERPNext | mock)
                                                   plan ↔ execute ↔ reflect
                                                   recommend_resolutions ◄── case index (Atlas Vector Search)
                                                   compile_report
                                   │
          MongoDB Atlas  ·  Object store (originals, retention)  ·  Langfuse (traces, cost)
                                   │
              React + Vite UI (Vercel): inbox · shipment · exception · metrics · integrations
```

System Design specifies each component.

### Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite, TypeScript (strict), Tailwind, shadcn/ui (Radix), React Router, TanStack Query, Zustand, PDF.js, Recharts |
| Backend | Python 3.11+, FastAPI, Pydantic v2, Motor |
| Agent | LangGraph, `langchain-core` only |
| Models | Gemini Flash (primary); provider interface for others |
| PDF | PyMuPDF (text layer, page rendering) |
| Datastore | MongoDB Atlas, including Atlas Vector Search |
| Object store | Local filesystem (dev), cloud bucket (production) |
| Tracing | Langfuse |
| ERP | ERPNext (REST) and a mock connector |
| Integration | Official MCP Python SDK, Typer-based CLI, generated Python SDK |
| Hosting | Cloud Run (backend), Vercel (frontend), Atlas |
| CI | GitHub Actions |

Dependency additions must be recorded in the Implementation Rules approved list before use.

### Integration Points

Gemini API; the comparison and generator providers; MongoDB Atlas; the object store; ERPNext REST; an IMAP mailbox; Langfuse; Cloud Scheduler (job drain and mailbox poll). No third-party identity provider.

### Security & Privacy

- **Data classes.** `synthetic` or `real`, set per session. Real sessions are restricted to non-training providers (§3).
- **Originals.** Stored with retention, authenticated access only, deletable on demand (ADR 0003). The hosted demo holds synthetic documents only.
- **What is persisted.** Extracted fields, confidence, source references, exceptions, resolutions, dispositions, trajectory, usage, and an append-only audit log of reviews, approvals, pushes, and credential use.
- **Credentials.** The UI uses a single admin login. API clients use hashed, scoped keys, shown once. Demo mode allows anonymous read-only access to seeded sessions only.
- **Webhooks** are signed so the receiver can verify origin; deliveries retry with backoff.
- **Injection.** Defences from v1 plus untrusted-text marking on every outbound surface.
- **Upload validation.** File type checked by content, not name; size and page limits enforced; image-only pages detected.
- **Secrets** live in the environment, never in the repository; `.env.example` is the template.
- **ERP safety** is structural: the connector can post a note and set one status field and nothing else (ADR 0002).

---

## 5. Risks & Roadmap

### Phased Rollout

Milestones are defined with definitions of done in the Roadmap spec. In outline:

- **V2-M0** stabilise: commit the local work, fix the failing eval harness, verify live end to end.
- **V2-M1** data foundation: schemas, shipment generator, mutations, templates, dataset, splits.
- **V2-M2** LLM layer: providers, record/replay, usage accounting, data-class policy, tracing.
- **V2-M3** intake: object store, packets, classification and splitting, native extraction with grounding.
- **V2-M4** reconciliation: rule catalogue, reference cross-check, expanded planner tools, baselines, first targets revision.
- **V2-M5** resolutions and similar-case retrieval.
- **V2-M6** review workflow, auto-clear policy, review-time instrumentation.
- **V2-M7** ERP connector: interface, mock, ERPNext, seeding, guarded push.
- **V2-M8** surfaces: API keys and scopes, webhooks, MCP server, SDK and CLI, email intake.
- **V2-M9** product UI, live progress, demo mode.
- **V2-M10** deployment, public demo, metrics page, README and case study.
- **V2-M11** optional: fine-tuning experiment, only after M10.

**Candidates beyond v2**: bounding-box source highlights on scanned pages, a second ERP, Slack approvals, air waybill support, multi-tenancy.

### Technical Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Free-tier daily limits stall evals | High | Medium | Cached results, fixed comparison subset, record/replay, primary model runs the full split |
| Native PDF reading gives values the text layer cannot confirm | Medium | High | Grounding check lowers confidence and flags; scanned pages capped at lower trust; report ungrounded counts |
| Combined PDFs split wrongly | Medium | High | Classification confidence threshold, `awaiting_review`, operator correction, dedicated eval suite |
| Synthetic data flatters the system | High | High | Held-out templates, hard negatives, tiers reported separately, real tier added last, README states recall is on injected errors |
| Background work is cut off on serverless hosting | Medium | High | Job records with leases, drain endpoint on a schedule, CPU-always-allocated setting; verify provider behaviour before deploying |
| Planner loops or picks poor tools | Medium | Medium | Iteration, token, and time budgets; deterministic floor |
| Prompt injection via document text or via MCP output | Medium | High | Fencing, schema-constrained output, closed tool registry, untrusted-text marking, write scoping with confirmation |
| ERP write damages business data | Low | Critical | Interface exposes no generic write, contract tests, least-privilege ERP credentials |
| Stored originals expose sensitive documents | Medium | High | Retention limits, authenticated access, delete on demand, synthetic-only demo, data-class policy |
| Vector Search unavailable on the free tier | Medium | Low | Case-index interface with in-process fallback |
| Cost grows with vision input | Medium | Medium | Token and cost budgets per session, cost suite, per-call usage accounting |
| Scope too large for the time available | High | High | Strict milestone order; each milestone shippable; fine-tuning last and optional |

### Decisions Pending Owner Confirmation

None. ADR 0003 (store originals with retention) was accepted by the owner on 2026-12-16.
