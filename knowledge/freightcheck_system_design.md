# FreightCheck — System Design

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)

Terms are defined in `CONTEXT.md`. Product requirements are in the PRD. Decisions that are hard to reverse are in `adr/`. Schemas and field names are owned by the Data Models spec; this document describes structure and behaviour, not exact types.

Section numbers 5.1–5.7 keep their v1 meaning so existing cross-references stay valid.

---

## 1. Overview

FreightCheck audits the documents of an ocean shipment. A **packet** arrives from any source, is split into typed **documents**, has its fields extracted and grounded, is checked against itself and against the ERP's **Reference Order**, and produces a severity-graded report with source references, recommended **resolutions**, and a full **trajectory**. An **Operator** reviews and approves; approved outcomes are pushed to the ERP as a note and a status, never as a change to business data.

### What is retained, changed, and new

| | Item |
|---|---|
| **Retained** | Planner-driven LangGraph loop (`plan_validations` → `execute_tool` → `reflect`), deterministic floor, trajectory persisted after every node, budgets, `awaiting_review`, closed tool registry, injection defence, canonical field names, MongoDB as the primary store |
| **Changed** | Extraction reads PDFs natively (not extracted text only); polling replaced by streaming in the UI; background task replaced by a job runner with leases; "PDFs never stored" replaced by retention (ADR 0003); "no vector DB" narrowed to "no separate vector database" (ADR 0004); `flag_exception` capped at `warning` (ADR 0001); Render replaced by Cloud Run |
| **New** | Packet intake from four sources, page classification and splitting, grounding checks, reference-order fetch and cross-check, resolution drafting with similar cases, review workflow and audit log, ERP connector, API keys with scopes, signed webhooks, MCP server, SDK and CLI, record/replay LLM layer, data-class policy, demo mode, metrics page, eval run history |

---

## 2. Requirements

Functional requirements are the PRD's user stories S1–S13. The constraints that shape the design:

| Concern | Requirement |
|---|---|
| Latency | Packet to report p95 < 60 s for a three-document packet (initial target) |
| Cost | < $0.05 per shipment on the primary model (initial target) |
| Durability | A session and its trajectory survive a process being killed mid-audit; the audit resumes from its last completed node |
| Reproducibility | The same packet in `replay` mode produces the same report; rule-based checks are reproducible without any model |
| Safety | No write to an ERP business field, ever; no approval without an Operator; real-class data never reaches a training provider |
| Privacy | Originals retained only as long as configured, deletable on demand, never publicly addressable |
| Operability | Every session is traceable by `session_id` across logs, traces, jobs, and webhooks |
| Constraints | One developer; free tiers for models, database, and hosting where possible; Python backend, React frontend |

---

## 3. High-Level Architecture

```
┌──────────────────────────────────────────────────────────────────────────┐
│  INTAKE SOURCES                                                          │
│  UI upload · IMAP mailbox · REST API / SDK / CLI · MCP client · ERP hook │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────────┐
│  API LAYER — FastAPI                                                     │
│  REST · SSE events · MCP (/mcp) · webhooks out · internal job endpoints  │
│  auth: admin session · scoped API keys · demo (anonymous read-only)      │
└───────┬───────────────────────┬──────────────────────────┬───────────────┘
        │ packet                │ job                      │ review / approve
┌───────▼────────┐   ┌──────────▼───────────┐   ┌──────────▼──────────────┐
│ OBJECT STORE   │   │ JOB RUNNER           │   │ REVIEW SERVICE          │
│ originals,     │   │ claims jobs (leases) │   │ dispositions, approval, │
│ retention      │   │ runs the agent       │   │ audit log, push         │
└────────────────┘   └──────────┬───────────┘   └──────────┬──────────────┘
                                │                          │
                     ┌──────────▼───────────┐   ┌──────────▼──────────────┐
                     │ LANGGRAPH AGENT      │   │ ERP CONNECTOR           │
                     │ (see §5)             │──►│ ERPNext │ Mock          │
                     └──────────┬───────────┘   └─────────────────────────┘
                                │
                     ┌──────────▼───────────┐
                     │ LLM LAYER            │  providers: Gemini (primary),
                     │ live│record│replay   │  comparison, generator
                     └──────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────────┐
│  MongoDB Atlas: sessions · jobs · audit_log · resolved_cases (vectors) · │
│  api_keys · webhooks · originals metadata · eval_runs                    │
│  Langfuse: traces and cost                                               │
└──────────────────────────────────────────────────────────────────────────┘
```

### 3.1 Component responsibilities

| Component | Responsibilities | Does not |
|---|---|---|
| **Frontend** (React + Vite, Vercel) | Five screens (PRD S1–S13), streaming progress, source viewer, review queue, metrics, integrations settings | Call models, hold secrets, store documents |
| **API layer** | Validate and authenticate requests, create packets and sessions, enqueue jobs, serve sessions and events, expose MCP and webhooks | Run the agent inside a request handler (except the job-drain endpoint) |
| **Object store** | Hold original files under retention; stream them to authenticated callers; delete on expiry or request | Serve public URLs |
| **Job runner** | Claim queued or lease-expired jobs, run the agent, renew leases, record outcome | Decide anything about shipments |
| **LangGraph agent** | Everything in §5 | Write to an ERP, send messages, approve anything |
| **LLM layer** | Route calls to providers, enforce data-class policy, record/replay, account for usage | Contain prompts (prompts live in `agent/prompts.py`) |
| **Review service** | Store Dispositions, approve Resolutions, write the audit log, trigger Push | Run model calls |
| **ERP connector** | Read the Reference Order; push a note and status | Expose any other write |
| **MongoDB** | System of record | Store original files |
| **Langfuse** | Traces and cost views | Act as the source of truth for the trajectory (the trajectory lives in the session) |

---

## 4. End-to-End Data Flow

### Step 1 — Intake

Four triggers produce the same result: a **packet** (files in the object store) and an **Audit session** in status `received`.

```
UI upload      POST /upload (multipart)           → session received, waits for "Run audit"
API / SDK      POST /upload with auto_run=true    → session received, job queued
MCP            audit_shipment tool                → session received, job queued
Email          scheduler → mailbox poll           → one session per message with PDF attachments, job queued
```

At intake the API validates: file type by content, per-file size (10 MB), file count (6), total pages (40), and that at least one file is readable. Rejected files are reported; accepted files are kept. Each file is hashed; an `Idempotency-Key` header or an identical set of hashes within 24 hours returns the existing session instead of creating a second one. Originals are written to the object store with the retention for the session's data class (ADR 0003).

### Step 2 — Audit run

```
Job runner claims the job (lease) and runs the graph from the last completed node:
  classify_and_split   → Documents with page ranges and classification confidence
  extract_all          → fields + confidence + source references, then grounding check
  fetch_reference      → Reference Order from the ERP connector (if configured)
  [ plan_validations → execute_tool → reflect ]  × up to AGENT_MAX_ITERATIONS
  recommend_resolutions→ Resolution per critical/warning Exception
  compile_report       → deterministic floor, status, auto-clear decision
```

State is checkpointed to the session after every node, as in v1. The UI follows via SSE (§8.1).

### Step 3 — Review

The graph has finished and persisted. Review is a set of operations on the stored session:

```
Operator opens the session → sees exceptions, source highlights, resolutions
  → records a Disposition per Exception (accept / correct / reject)
  → approves Resolutions (explicit; never automatic)
  → every action is appended to the audit log
Session becomes `resolved` when every Exception that needs a Disposition has one.
```

### Step 4 — Push

Approving a Resolution triggers a push through the ERP connector with an idempotency key: a note on the Reference Order and FreightCheck's own status field, nothing else (ADR 0002). The session records `erp_sync` state: `not_applicable`, `pending`, `pushed`, or `failed` (with reason and a retry action). A `resolution.approved` and an `erp.pushed` or `erp.push_failed` webhook event follow.

### Session status lifecycle

| Status | Meaning |
|---|---|
| `received` | Packet stored; audit not started |
| `processing` | Audit queued or running |
| `complete` | Finished; nothing requires review (may still carry info Exceptions, or be auto-cleared) |
| `awaiting_review` | Finished, but something is not trusted enough to stand alone (see §5.7) |
| `failed` | Could not produce a report; `error_message` set |
| `resolved` | Every Exception needing a Disposition has one |

A re-run after corrected documents is a new session with `parent_session_id` pointing at the old one.

---

## 5. LangGraph Agent — Internals

### 5.1 AgentState

The v1 state fields remain (`extracted_fields`, `extraction_confidence`, `plan`, `tool_calls`, `planner_decisions`, `iteration_count`, `needs_human_review`, `review_reasons`, `tokens_used`, `elapsed_ms`, `error`, `status`). The Data Models spec holds the exhaustive definition. v2 adds:

| Field | Purpose |
|---|---|
| `documents` | Typed Documents: type, page range, classification confidence |
| `source_refs` | Per-field source references (document, page, text span) |
| `grounding` | Per-field grounding outcome |
| `reference_order` | Snapshot of the Reference Order, or null with a reason |
| `usage` | One record per model call (provider, model, prompt version, tokens, latency, estimated cost, mode) |
| `data_class` | `synthetic` or `real`; read by the LLM layer |
| `resolutions` | Drafted Resolutions |
| `auto_cleared` | Outcome of the auto-clear decision |

State is immutable between nodes; each node returns a partial update.

### 5.2 Node definitions

| Node | Action | Key state writes |
|---|---|---|
| `classify_and_split` | Types every page using the text layer and layout first, and a model call only for pages the rules cannot decide. Groups consecutive pages of one type into Documents. Records pages typed "other". Raises a critical Exception for each missing required Document type. Classification confidence < 0.8 sets `needs_human_review` with reason `document_type_uncertain`. When the caller supplied labelled files (v1 style), the label is checked against the detected type and a conflict is an Exception | `documents`, `exceptions`, `needs_human_review`, `review_reasons` |
| `extract_all` | Parallel fan-out per Document. The model reads the document's pages natively and returns structured fields with per-field confidence, rationale for low confidence, and source references. Code then runs the grounding check (§5.8) and adjusts confidence. Sets `needs_human_review` if any field's adjusted confidence < 0.5 | `extracted_fields`, `extraction_confidence`, `source_refs`, `grounding`, `usage`, `needs_human_review`, `review_reasons` |
| `fetch_reference` | Reads the order number from the extracted fields and asks the ERP connector for the Reference Order. No connector, or no order found, records an info Exception and continues. A connector error is non-fatal (§12) | `reference_order`, `exceptions` |
| `plan_validations` | As v1: model in tool-calling mode chooses tools or terminates. The prompt now includes grounding outcomes and whether a Reference Order exists | `plan`, `planner_decisions[+1]`, `iteration_count+=1`, `usage` |
| `execute_tool` | As v1: drains `plan` through the registry; every call recorded; failures recorded, not raised | `tool_calls[+N]`, `validations[+N]`, `exceptions[+N]` |
| `reflect` | As v1: routes to `plan_validations` or `recommend_resolutions` | `status` (if terminal) |
| `recommend_resolutions` | **First runs the deterministic floor** (so every Exception exists before drafting begins). Then, for each critical and warning Exception: retrieves up to 3 Similar cases from the case index, then drafts a Resolution (action, addressed message, rationale, evidence). The action set and addressee rules are in the Prompt Templates spec. A model failure here leaves the Exception without a Resolution and records why; it never fails the audit | `resolutions`, `usage` |
| `compile_report` | Confirms the floor has run (running it only if the graph was routed straight here, for example after an error), aggregates by severity, sets the final status, applies the auto-clear policy, writes the final state | `report`, `status`, `auto_cleared`, `completed_at`, `elapsed_ms` |

### 5.3 Graph structure and edges

```
[START] → classify_and_split → extract_all → fetch_reference
                                                  │
                    ┌─────────────────────────────▼───┐
       ┌──────────► │ plan_validations                │
       │            └─────────────┬───────────────────┘
       │                          ▼
       │                    execute_tool
       │                          ▼
       │                       reflect
       │              ┌───────────┴────────────┐
       │         [continue]               [terminate]
       └──────────────┘                        ▼
                                      recommend_resolutions
                                               ▼
                                        compile_report → [END]
```

- `classify_and_split` → `extract_all` → `fetch_reference` → `plan_validations` are unconditional.
- If no Document could be typed, the graph routes straight to `compile_report` with status `failed` and a specific reason.
- `reflect` routes to `compile_report` when `error` is set. It routes to `recommend_resolutions` when the planner terminated, `iteration_count >= AGENT_MAX_ITERATIONS`, `tokens_used >= AGENT_TOKEN_BUDGET`, or `elapsed_ms >= AGENT_TIME_BUDGET_MS`. Otherwise it routes back to `plan_validations`. If a token or time budget is already exhausted, `recommend_resolutions` still runs the floor but skips drafting.
- On budget exhaustion `compile_report` runs the deterministic floor on everything not yet checked, as in v1.

### 5.4 Why a planner over a fixed sequence

Unchanged from v1: a fixed sequence wastes work on low-confidence fields and treats all shipments alike. The planner is thin; domain logic lives in deterministic tools. v2 strengthens the point: with an ERP reference and locale checks the catalogue is larger, and the planner's job of skipping irrelevant checks and prioritising re-extraction matters more. The evaluation's three baselines (rules only, model only, hybrid) test whether it earns its place.

### 5.5 Agent tools

Tools are `@tool`-decorated, bound to the planner, and registered in `TOOL_REGISTRY`. The planner may only name registered tools; anything else is rejected before dispatch. Authoritative signatures and docstrings live in `agent/tools.py`; the validation catalogue and severity table are in Data Models §5.

| Tool | Behaviour |
|---|---|
| `validate_field_match` | Exact or tolerance comparison of one canonical field across two documents |
| `validate_field_semantic` | Model comparison of strings that differ in wording; returns a status, never a severity |
| `validate_against_reference` | Compares a canonical field, or the line items, against the Reference Order using the same tolerance rules |
| `check_arithmetic` | Quantity × unit price per line, line sum against invoice total, package and weight sums |
| `check_container_consistency` | Set equality of container numbers across BoL and Packing List |
| `check_container_number_format` | ISO 6346 check digit; no model |
| `check_incoterm_port_plausibility` | Trade term against ports and charges |
| `check_date_consistency` | Plausible ordering of invoice, shipped-on-board, and other extracted dates |
| `check_hs_code` | Format and cross-document consistency of tariff codes where present |
| `check_gstin_checksum` | Format and check character of Indian tax IDs (India locale pack) |
| `re_extract_field` | Narrow re-read of one field when confidence < 0.7; updates fields and confidence |
| `flag_exception` | Planner-raised Exception, capped at `warning`, labelled as planner-raised |
| `escalate_to_human_review` | Sets `needs_human_review` with a reason |

Severity for every rule-based and semantic Validation comes from the severity table in Data Models §5, keyed on (check, outcome). No model chooses a severity (ADR 0001). Tolerances are in Data Models §6 and extended there for reference-order comparisons.

### 5.6 Budget and termination

| Budget | v1 default | v2 initial default | Rationale |
|---|---|---|---|
| `AGENT_MAX_ITERATIONS` | 8 | 10 | Larger tool catalogue |
| `AGENT_TOKEN_BUDGET` | 50,000 | 80,000 | Native PDF reading uses more input tokens |
| `AGENT_TIME_BUDGET_MS` | 25,000 | 50,000 | Headroom inside the 60 s p95 target |

These are initial values to be retuned from the first baseline run (V2-M4). Budgets cover the whole audit including extraction. Exhaustion is not a crash: the floor runs, the report notes early termination, and the session ends `awaiting_review`.

### 5.7 Review, escalation, and auto-clear

A session ends `awaiting_review` instead of `complete` when any of these is true at `compile_report`: any adjusted extraction confidence < 0.5; document-type classification confidence < 0.8; the planner called `escalate_to_human_review`; a budget ran out before the planner terminated.

Review itself is not part of the graph (§4, Step 3).

**Auto-clear** is evaluated in `compile_report` and applied only when `AUTO_CLEAR_ENABLED` is true. It requires: zero Exceptions (info included); every critical field's adjusted confidence above the calibrated bar; a Reference Order matched when a connector is configured; and the loop ended by planner decision. The outcome and the reasons are recorded either way, so evaluation can report "would have auto-cleared" counts with the setting off.

### 5.8 Extraction, grounding, and confidence

- **Input.** The model receives the document's pages as a native PDF or page images. The fenced-untrusted-text rules from v1 still apply to any text included in a prompt.
- **Output.** Each field returns a value or null, a confidence, a rationale when confidence is low, and a source reference (page and text span). A missing field must be null with low confidence, never a guess (v1 non-negotiable 5).
- **Grounding check (code).** The PDF text layer is read independently with PyMuPDF. A normalised value must be found at or near the cited span:
  - Found: confidence stands.
  - Not found on a page that has a text layer: confidence is capped at 0.4 and the field is marked ungrounded.
  - Page has no text layer (scanned): confidence is capped at 0.7 and the field is marked as unverifiable by text.
- **Calibration.** The adjusted confidence is mapped through a calibration function fitted on the dev split and stored with the prompt version. The eval reports a reliability table (PRD §1, row 6). The auto-clear bar comes from this table.
- **Source references** are what the viewer highlights. Bounding boxes on scanned pages are a later enhancement.

---

## 6. LLM Layer

All model calls go through one layer. Nothing else imports a model SDK.

| Concern | Design |
|---|---|
| Providers | Interface with implementations for Gemini and for OpenAI-compatible endpoints (used for the comparison and generator providers). Selected by settings, per role |
| Roles | `primary`, `comparison`, `generator`, `embedding`. A model may not serve both `generator` and any evaluated role in the same eval run (ADR 0005); the layer checks this |
| Modes | `live`, `record`, `replay`. Replay serves a saved response keyed by (provider, model, prompt version, input hash) and raises `ReplayMissError` if absent |
| Data-class policy | Each provider declares whether it trains on submitted data. A call from a `real` session to a provider that does raises `DataPolicyError` and fails closed |
| Structured output | Schema-constrained; malformed output retried up to 2 times with a corrective prompt; errors map to the v1 exception types |
| Usage accounting | One record per call: provider, model, prompt version, tokens in and out, latency, estimated cost from a versioned price table, and mode. Written into the session and emitted to Langfuse |
| Rate limits | Exponential backoff as in v1; free-tier daily limits are expected and surface as `GeminiAPIError` or its provider equivalent, never as silent truncation |

Cassettes for tests and demo mode live in the repository under `backend/tests/cassettes/` and are produced by `record` mode. Cassettes for synthetic data only.

---

## 7. Storage

### 7.1 MongoDB collections

| Collection | Contents | Notes |
|---|---|---|
| `audit_sessions` | The session: packet file references, documents, extracted fields with confidence and source references, grounding, reference order snapshot, exceptions (each with check id, severity, source references, Resolution, Disposition), report, trajectory, usage, data class, status, ERP sync, auto-clear, parent session, source of intake | Extends the v1 collection. v1 sessions remain readable |
| `jobs` | Queued, running, succeeded, failed audit jobs with lease expiry and attempt count | See §9.1 |
| `audit_log` | Append-only record of Dispositions, approvals, pushes, deletions, credential creation and use, MCP writes | No updates, no deletes |
| `resolved_cases` | Operator-approved (and seeded synthetic, tagged) Exceptions with their Resolution and an embedding | Vector-indexed (ADR 0004) |
| `api_keys` | Key id, hash of the secret, scope, name, created, last used, revoked | The secret is shown once and never stored |
| `webhook_subscriptions`, `webhook_deliveries` | Endpoints, events, signing secret reference, delivery attempts and outcomes | |
| `originals` | Object key, size, hash, session, expiry, deleted-at | Metadata only; files are in the object store |
| `eval_runs` | Dataset manifest hash, tier, suite metrics, baselines, git commit, prompt versions, cost | Feeds the metrics page |
| `intake_state` | Mailbox cursor and processed message ids | Idempotent email intake |

### 7.2 Indexes

`audit_sessions`: unique `session_id`; `created_at` descending; (`status`, `created_at`); `parent_session_id`. `jobs`: (`state`, `lease_expires_at`). `audit_log`: (`session_id`, `at`). `api_keys`: unique key id. `originals`: `expires_at`. `eval_runs`: (`tier`, `created_at`). `resolved_cases`: vector index on the embedding, filterable by exception type and severity. Indexes are created at startup by `ensure_indexes()` as in v1.

### 7.3 Object store and retention

An interface (`put`, `stream`, `delete`, `exists`) with a local-filesystem implementation for development and a cloud-bucket implementation for production. Objects are keyed by session and file. Retention comes from settings by data class (default 30 days; `real` default 7). A value of 0 means originals are kept only while the audit runs and are deleted as soon as it reaches a terminal status (a job needs them to resume after an interruption). A scheduled sweep deletes expired objects and marks them in `originals`. An admin-scope call deletes a session's originals immediately. The API streams originals to authenticated callers; there are no public or long-lived signed URLs.

### 7.4 Size

v1 sessions were under 20 KB. v2 sessions carry source references, usage records, and Resolutions and are expected in the tens of KB, far below Mongo's document limit. Atlas free-tier storage (512 MB) is sufficient for a demo; the retention sweep keeps originals out of Mongo entirely.

---

## 8. Integration Surfaces

Detailed contracts are in the API Contract, Integrations Spec, and MCP Server Spec. This section fixes the design.

### 8.1 REST API and streaming

REST routes from v1 keep their meaning; v2 adds routes for packets, documents, Dispositions, approvals, ERP linking, keys, webhooks, and connector settings. A session event stream (SSE) emits node completions, planner decisions, tool calls, exceptions added, and status changes. The stream handler derives events from the checkpointed session in MongoDB (node log, trajectory, exceptions) at a short interval and emits the ones the client has not seen, with `Last-Event-ID` resume, so any instance can serve any stream and no in-process pub/sub is needed. Polling endpoints remain for API clients.

### 8.2 Credentials and scopes

| Scope | Allows |
|---|---|
| `read` | Sessions, exceptions, reports, trajectories, original files, metrics |
| `write` | Everything in `read`, plus creating packets and audits, linking a Reference Order, recording Dispositions, approving Resolutions, retrying a push |
| `admin` | Everything in `write`, plus API keys, webhooks, connector and mailbox settings, deleting originals, retention settings |

API keys are random, shown once, and stored only as a hash with a visible prefix for identification. The UI uses a single admin login. Demo mode grants anonymous read-only access to seeded sessions and nothing else.

### 8.3 Webhooks

Events: `audit.completed`, `audit.failed`, `review.required`, `resolution.approved`, `erp.pushed`, `erp.push_failed`. Payloads carry identifiers, status, and counts only, never document text; the receiver fetches details with its own key. Each delivery is signed (HMAC over timestamp and body) so the receiver can verify origin and freshness, retried with exponential backoff, and logged.

### 8.4 ERP connector

```
ErpConnector
  health()                                   → connection status
  get_reference_order(order_number, direction)  → ReferenceOrder | None
  get_reference_order_by_id(reference_id)    → ReferenceOrder | None   # Operator-linked orders
  search_reference_orders(query, limit)      → summaries
  push_outcome(outcome, idempotency_key)     → PushResult      # note + FreightCheck status only
```

There is no other write method (ADR 0002). Implementations: `ErpNextConnector` (REST, token auth, purchase orders for inbound and sales orders for outbound, a note on the order, and one custom status field created by a setup script) and `MockConnector` (same behaviour, in-memory or seeded from fixtures, used in tests and the hosted demo). Contract tests run identically against both and assert that no business field is ever written.

### 8.5 MCP server

One server mounted in the API app over streamable HTTP, plus a stdio entry point for local clients. Six tools: `audit_shipment`, `get_audit_report`, `list_open_exceptions`, `explain_exception`, `find_similar_cases`, `approve_resolution`. Two tools write and both need `write` scope: `audit_shipment` creates a session (no decision and no external system is touched), and `approve_resolution` adopts a Resolution. The latter takes `confirm=true` with the `preview_hash` from a preview call; without them it returns a preview and changes nothing (ADR 0006). Any text from a document is returned in a field marked as untrusted document text.

### 8.6 SDK and CLI

A thin Python client over the OpenAPI contract and a command-line tool built on it: audit a file or folder, wait for completion, print the report as text or JSON, list sessions. Published as a package. Evaluation has its own CLI (`python -m eval.run`) and is not part of the client.

### 8.7 Email intake

A dedicated mailbox read over IMAP. A scheduled poll (and an in-process loop while an instance is alive) turns each new message with PDF attachments into a packet, keyed by message id for idempotency, subject to a sender allow-list. FreightCheck never sends email.

---

## 9. Runtime & Deployment

### 9.1 Job execution

Running an agent inside a request handler is fragile on serverless hosting, and fire-and-forget background work can be paused or killed when no request is active. v2 therefore treats an audit as a **job record** that any instance can claim.

- Enqueue creates a `jobs` record (`queued`).
- A runner claims a job with an atomic update that sets `running` and a lease expiry, renews the lease while it works, and marks `succeeded` or `failed`.
- A job whose lease expired is claimable again and resumes from the last checkpointed node (maximum 2 attempts).
- Runners are: an in-process loop in each instance, and an internal **drain** endpoint that claims due jobs and runs them within its own request. Cloud Scheduler calls the drain endpoint every 5 minutes as a safety net.
- The service is deployed with CPU allocated outside of requests so in-process runs finish. **Verify this setting's current behaviour and cost in the provider's documentation before deploying.**

### 9.2 Environments

| Environment | Backend | Frontend | Data | Models |
|---|---|---|---|---|
| Local | `uvicorn` or Docker Compose | Vite dev server | Atlas free tier or local Mongo; local-filesystem object store; ERPNext in Docker Compose when working on the connector | `live` for development; `replay` for tests |
| CI | Test containers | Build and Vitest/Playwright | Mongo service or mock; mock connector | `replay` only |
| Production demo | Cloud Run (region near India) | Vercel | Atlas, cloud bucket (synthetic only) | `replay` for demo mode; `live` for the owner's admin session |

Scheduler jobs: job drain (every 5 min), mailbox poll (every 5 min), retention sweep (daily). Secrets come from the platform's secret store.

The public demo runs the real pipeline over recorded responses (`replay`), uses the mock connector, and contains only synthetic documents. The hosted instance does not run ERPNext; the ERPNext path is demonstrated locally and in the recorded demo video.

### 9.3 Configuration

The Environment Setup spec is the authority for every variable. New groups in v2: model roles and providers (primary, comparison, generator, embedding), LLM mode, data-class defaults, object store and retention, admin login and session secret, demo mode, ERP connector selection and credentials, mailbox settings, case index selection, auto-clear switch, tracing, and the updated agent budgets. Nothing in §5–§8 is hard-coded.

---

## 10. Security

PRD §4 states the policy. Design specifics:

- **Authentication.** Admin session for the UI; scoped, hashed keys for API and MCP; anonymous read-only in demo mode. Scope checks happen in one dependency, not per route.
- **Injection.** v1's three layers (fencing, schema-constrained output, closed tool registry) apply to every prompt. Text from documents is marked untrusted in API responses, webhooks (not included at all), and MCP results.
- **Audit log.** Append-only; written for Dispositions, approvals, pushes, deletions, key creation and revocation, and every MCP write with its credential id.
- **Least privilege.** The ERP credential FreightCheck uses is limited to reading orders, creating notes, and updating its one status field.
- **Uploads.** Content-based type check, size and page limits, no execution of embedded content, image-only pages detected and handled by the grounding rules.
- **Data class.** Enforced in the LLM layer, not in callers.

---

## 11. Observability & Cost

- **Logs.** Structured JSON (v1 rules), each line carrying `session_id`, `job_id`, and a correlation id; required events extended for job lifecycle, retention sweeps, pushes, webhook deliveries, and policy refusals.
- **Traces.** One Langfuse trace per audit with spans for nodes, tool calls, and model calls. The session's own trajectory remains the user-facing record.
- **Cost.** Per-call usage records roll up to per-session cost and tokens, shown in the UI's trajectory and in eval reports.
- **Metrics page.** Reads `eval_runs`. Every figure links to its run.

---

## 12. Error Boundaries

All v1 error boundaries stand (Error Handling spec). Additions:

| Failure point | Error | Handling |
|---|---|---|
| Too many files, pages, or bytes in a packet | `PacketLimitError` | 413 or 422 naming the limit; no session created |
| File that is not a PDF, or that cannot be read | `InvalidFileTypeError`, `PDFParseError` | That file rejected; others kept |
| No page could be typed | `ClassificationError` | Session `failed` with a specific reason |
| Required Document type missing | *(not an error)* | Critical Exception; audit continues on what exists |
| Real-class session routed to a training provider | `DataPolicyError` | Fail closed; session `failed`; log a policy refusal |
| Replay response missing | `ReplayMissError` | Test or demo failure; never falls back to live silently |
| ERP unreachable or order not found | `ConnectorError` | Non-fatal: info Exception, reference check skipped |
| Push to ERP fails | `PushError` | `erp_sync = failed` with reason; retry action; never blocks the audit |
| Object store failure | `ObjectStoreError` | At intake: reject the upload. On read: viewer shows "original unavailable" |
| Job lease expires mid-run | *(not an error)* | Another runner resumes from the last checkpoint; after 2 attempts, `failed` |
| Webhook delivery fails | `WebhookDeliveryError` | Retry with backoff, then mark failed in the delivery log |
| Missing or invalid credential | `AuthError` | 401 |
| Valid credential, insufficient scope | `ScopeError` | 403 |
| Same idempotency key, different content | `IdempotencyConflictError` | 409 |

Server logs carry the traceback; the UI and API return a human-readable message only.

---

## 13. Key Design Decisions & Trade-offs

| Decision | Why | Cost | ADR |
|---|---|---|---|
| Rules decide, models read and explain | Reproducible, evaluable, hard to manipulate | New checks need rules and table entries | 0001 |
| ERP is read-mostly; one guarded write | Safe against real systems | Cannot fix the ERP for the Operator | 0002 |
| Keep originals with retention | Source highlights, re-runs, history | Storage, retention job, privacy statement | 0003 |
| MongoDB plus Atlas Vector Search | One datastore | Free-tier index limits; fixed embedding dimension | 0004 |
| Labelled synthetic data, held-out templates, tiers kept apart | Honest measurement without real data | Recall claimed for injected errors only | 0005 |
| MCP writes need scope and confirmation | Agent-driven writes are injection targets | Two calls to approve | 0006 |
| Review is not a paused graph | Reliable on serverless; simpler | Review state lives in the session, not the graph | — |
| Jobs with leases and a drain endpoint | Survives instance recycling | More moving parts than a background task | — |
| SSE read from Mongo, not in-process pub/sub | Any instance serves any stream | Small polling load on Mongo | — |
| Planner stays thin | Planner mistakes cost efficiency, not correctness | Planner cannot "think of" a new check | — |

### What to revisit as the system grows

- Replace the Mongo-backed job queue with a managed queue if volume outgrows a single instance.
- Add bounding-box highlights for scanned pages.
- Split retrieval into its own service if the case index becomes large.
- Add multi-tenancy and per-tenant keys, ERP connectors, and retention.
- Replace calibration-by-table with continuously refit calibration once the real tier exists.
- Consider a fine-tuned extraction model only after the baseline exists to beat (optional last milestone).
