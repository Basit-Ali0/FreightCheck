# FreightCheck V2: Handoff for a Browser-Only Documentation Agent

## Mission

Help Basit turn the decisions and project snapshot below into a small, implementation-ready documentation set for FreightCheck V2. You have no repository or local-file access. Work from this handoff, Basit's replies, and sources you can verify online. Do not claim to have inspected, changed, tested, committed, or deployed the repository.

The deliverable is documentation that lets implementation start quickly. Do not write code or produce a large stack of overlapping documents. Ask high-impact questions before making architecture-changing assumptions, then draft the documents one at a time for Basit's review.

## Source and Confidence Rules

- The project state below comes from a user-provided local audit. Treat it as a snapshot, not as a fresh inspection. Ask Basit to refresh any fact that affects implementation order or a safety decision.
- Keep **decided**, **proposed**, and **open/TBD** items visibly separate. Do not turn a suggestion or an example into a decision without Basit's agreement.
- Verify changeable external claims online before including them. Prefer official Frappe/ERPNext, Google Cloud, and vendor documentation. Cite claims with direct links and note versions or access dates where useful.
- The user already chose ERPNext as the first ERP, the integration surfaces, five main screens, Cloud Run as the deployment target, and the broad delivery order below. Do not ask them to decide those again.
- Ask one question at a time. Give a recommended answer and a short reason with each question. Skip questions answered by this handoff or by a source Basit provides.

## Project Snapshot Supplied by Basit

FreightCheck currently audits a Bill of Lading, Commercial Invoice, and Packing List. It extracts fields with Gemini and per-field confidence, runs a planner-driven LangGraph validation workflow, records tool/planner trajectory, creates severity-based findings with evidence, persists sessions in MongoDB, and presents results in a React UI.

The supplied audit reports:

- Published `main` and local `HEAD` are both `ecd4df8`; recent work is not committed. The working tree had 58 modified tracked files and 10 untracked entries.
- Local work includes an SSE progress endpoint and hook, a review-resolution endpoint, a substantial UI redesign, Docker/Compose files, and Playwright setup. Some required files are untracked: `backend/Dockerfile` is referenced by `render.yaml`, and `useStreamSession.ts` is imported by the session detail page. Partial commits can therefore break the build or deployment.
- Untracked `scratch/` includes diagnostic material. In particular, `scratch/pytest_out.log` records a live M5 run that reached `awaiting_review` in about 41 seconds and missed the test's 30-second deadline. Preserve useful evidence before cleanup.
- Local verification at the time of that audit: backend non-live tests reported 190 passed and 2 deselected; frontend reported 78 tests across 20 files, TypeScript passed, and ESLint had one hook-dependency warning. These are historical results, not proof that a later tree passes.
- Local static checks were reported failing: Ruff had 33 errors, Ruff format check flagged 3 files, and mypy had 13 errors, including 9 attributed to local changes and 4 already present at `HEAD`.
- The audit reported the last CI run on `ecd4df8` failed the backend job while frontend passed. The Eval workflow was disabled after repeated failures; live integration passed in the latest run, while the eval harness failed. Confirm current GitHub state before relying on this.
- Core reliability risks: upload text is in an in-process TTL cache; audits run in FastAPI background tasks; restarts or multiple instances can lose uploads or leave sessions processing. The current health endpoint reportedly returns HTTP 200 even when dependencies are unhealthy.
- Other reported risks: a null `line_items` value can crash confidence processing; no authentication protects sessions or extracted documents; the resolution endpoint lacks reviewer attribution and has an incorrect-state error mapping problem; SSE polls Mongo every 0.5 seconds and has weak recovery; tests do not cover the new SSE path or review-resolution endpoint.
- The supplied audit flags SSE and `resolve-review` as V1.1 behavior beyond the MVP contract, while local changes implement them. Treat them as prototype behavior that needs a deliberate V2 contract. The audit also says the API documentation is incomplete on these routes; verify the exact wording if Basit later supplies the docs.
- The current frontend is described as a partial dark redesign. Some shared components still use light surfaces. The old polling hook remains tested but is no longer the production detail-page path.

Do not assume these facts remain current. The first discovery step should confirm the baseline that Basit intends to preserve and whether the audit findings have since changed.

## Product Direction and Decisions Already Made

### Positioning

Position FreightCheck as a source-grounded reconciliation and exception-resolution product for freight operations, not as another document-extraction demo. Extraction quality matters, but the intended differentiators are evidence-backed reasoning, human resolution, ERP integration/write-back, and measured trust.

The user specifically wants the project to demonstrate an AI feature integrated into a system the developer did not write.

### ERPNext and matching

ERPNext is the first ERP integration. Seed it with purchase orders and invoices matching test shipments. The intended product compares uploaded freight documents with ERPNext records and supports a three-way-match workflow.

The exact meaning of **three-way match** is still open: the docs must say which three records or data sources participate, which fields are compared, how missing/conflicting ERP data is handled, and which system is authoritative. Do not silently impose a conventional accounting definition.

Frappe/ERPNext REST resources, Shipment, Delivery Note, and Packing Slip behavior must be checked against current official documentation before being specified.

### Integration surfaces

1. REST API described by OpenAPI, scoped API keys, and signed outbound webhooks for `audit.completed`, `exception.created`, and `resolution.approved`.
2. Remote HTTP MCP server on the FreightCheck backend using FastMCP. Separate read tools (audit, get report, list exceptions, find similar cases) from a write-scoped approval tool. A community ERPNext MCP server exists as a candidate integration; inspect its maintenance, permissions, and write-safety before recommending it. Do not rebuild its ERPNext capabilities by default.
3. ERPNext connector: receive Frappe webhooks and write an approved resolution comment or custom field back to ERPNext.
4. Email ingestion through a dedicated inbox.
5. Python SDK and CLI generated from OpenAPI, with an example command such as `freightcheck audit ./shipment/`.
6. Stretch only: Slack alerts with an Approve action and a watched folder.

### UI direction

Five primary screens using shadcn and Tailwind:

1. Shipment inbox.
2. Shipment detail with documents side by side and discrepancies anchored to source evidence. Prefer PDF page and text span; use bounding boxes only if inexpensive and reliable.
3. Exception report with recommended resolution and Approve/Edit/Reject actions.
4. Live metrics for precision/recall, cost, and latency per document.
5. Integrations page for API keys, webhooks, MCP configuration, and ERPNext connection status.

Provide seeded demo shipments so a recruiter can explore without uploading files. The metrics screen is also intended as an interview artifact.

### Deployment and sequence

- Target deployment: Google Cloud Run.
- Fine-tuning is last and optional; do not make it a prerequisite for V2.
- Intended sequence: Step 0 stabilization -> dataset/evals and tracing -> hybrid reconciliation and ERPNext three-way match -> review queue -> API/webhooks/MCP/SDK -> UI polish and deployment -> optional fine-tuning.

## Step 0: Stabilize Before Feature Work

Represent this as a gate in the implementation brief. The local worktree is the intended baseline, not the current published GitHub tree.

- Preserve the local changes by creating `v2-overhaul`, then group and commit the work logically and push it. The browser-only agent cannot do this; document it as a user-owned repository task.
- Before removing `scratch/`, logs, or the placeholder screenshot, capture the useful failure evidence, especially the M5 live timing and any eval diagnosis. Do not delete untracked files blindly.
- Repair the reported local lint, formatting, type, and test failures. Re-run the live M5 flow and decide whether the 30-second target is achievable or needs an explicit product-level revision.
- Diagnose why the evaluation harness fails. Define a spend cap and move the expensive Eval workflow away from unattended daily runs. The trigger choice (manual dispatch, PR label, or a combination) still needs a recommendation and Basit's decision.
- Define a durable upload/job design that works across Cloud Run restarts and multiple instances. Do not carry the process-local cache/background-task assumptions into production without an explicit reliability decision.
- Make health checks reflect critical dependency health. Define authentication, authorization, tenant isolation, and access to sensitive freight documents before exposing APIs or MCP tools.

## Minimum Documentation Set

Create only these three implementation documents initially. Fold subtopics into them rather than creating separate UI, API, ERPNext, MCP, or ADR documents unless a real need emerges.

### 1. `V2_PRODUCT_AND_DELIVERY_BRIEF.md`

Use the PRD skill's structure, keeping it concise. Include the problem, target users, measurable success criteria, core user journeys, screen requirements, scope/non-goals, phased roadmap, and acceptance criteria. Include the stabilization gate and the ordered implementation plan. Keep unresolved decisions in a short decision register.

### 2. `V2_SYSTEM_AND_INTEGRATION_SPEC.md`

Define the domain vocabulary and source-of-truth rules; the three-way reconciliation model; durable processing and storage boundaries; auth, scopes, tenant isolation, sensitive-document handling, and auditability; API/webhook contracts; MCP tool boundaries; ERPNext mapping and write-back; email ingest; SDK/CLI generation; Cloud Run topology; failure handling; and explicit trade-offs. Define approval as an auditable human action with actor, decision, reason, and resulting ERP write-back. Do not treat an unauthenticated button click as sufficient approval.

### 3. `V2_DATASET_AND_EVALUATION_PLAN.md`

Define dataset sources and labels, synthetic versus real-document use, privacy/redaction, train/eval separation, baseline cases, eval suites, measurable metrics and thresholds, trace fields, latency/cost measurement, cost caps, CI/manual triggers, and a release gate. Treat eval as a product-quality gate, not a demo report. Do not invent pass thresholds: propose candidate values, explain the basis, and mark them for Basit's approval.

The documents should cross-reference each other and use one shared glossary. Do not write a separate glossary, API spec, design system, or README rewrite during this pass. Add those only if implementation exposes a concrete gap.

## Skill Sequence

Use the skills below in this order. If the online agent cannot load one, say so and follow the short instruction here instead.

1. **`grill-me` -> `grilling`**: use `grill-me` as the entry point if supported; `grilling` contains the actual interview method. Ask one high-impact question per turn, give a recommended answer, and wait. Do not re-ask settled decisions. Focus the interview on unresolved items such as the exact three-way-match semantics, target freight-operations user, tenant/auth model, ERPNext version and record mapping, approval authority, and eval spend/trigger policy. The grilling instruction says to explore the codebase when possible; you cannot access it, so use only this handoff and material Basit supplies.
2. **`domain-modeling`**: establish entities, ownership, lifecycle, and invariants for Shipment, source documents, ERP records, audit runs, findings, evidence references, resolutions, integrations, API keys, and webhook deliveries. Mark uncertain concepts as proposals.
3. **`ubiquitous-language`**: create a compact shared vocabulary in the system spec. Resolve terms such as shipment, audit, finding/exception, evidence, review, approval, and three-way match.
4. **`prd`**: draft the product and delivery brief after discovery. Ask at least two material clarification questions before drafting if the current handoff and Basit's answers have not already resolved them. Use measurable acceptance criteria and explicit non-goals.
5. **`system-design`**: draft the system and integration spec with component/data-flow diagrams, contracts, security boundaries, failure cases, cost/reliability constraints, and trade-offs. Pay special attention to Cloud Run durability and approval/write safety.
6. **`qa`**: turn product and system requirements into a lean verification matrix, including unit, integration, live ERPNext, MCP authorization, webhook signature/replay, email-ingest, and end-to-end checks. Keep live/costly checks gated.
7. **`review`**: review all three docs together for contradictions, missing decisions, accidental scope expansion, and untestable criteria.
8. **`edit-article` and `humanizer`**: polish wording after the requirements are stable. Use `writing-shape` only if Basit later wants a narrative portfolio/README article; its paragraph-by-paragraph workflow is unnecessary for the core technical specs.

Use **`understand-knowledge`** only if Basit provides the repository docs or grants repository access. You currently have neither; do not imply that you reviewed the existing specs.

## External References to Verify

These links were supplied by Basit as starting points. Verify current claims and versions before relying on them:

- [ERPNext integration guidance](https://docs.frappe.io/erpnext/integrating-erpnext-with-other-applications)
- [UiPath Document Understanding capabilities](https://docs.uipath.com/document-understanding/automation-cloud-public-sector/latest/user-guide/fundamental-capabilities)
- [Mindee customs-clearance process](https://www.mindee.com/business-processes/customs-clearance)
- [Community ERPNext MCP server](https://github.com/Casys-AI/mcp-erpnext)

Use official Frappe and Google Cloud documentation for implementation facts. Treat competitor statements as positioning hypotheses and cite the exact vendor capability and source. For the community MCP server, inspect permission scopes, write operations, authentication, maintenance, and safety before recommending production use.

## Working Protocol and Completion Criteria

- Start by confirming the baseline and asking only the first unresolved high-impact question. Do not ask a questionnaire all at once.
- After discovery, show a short outline and the assumptions/TBDs. Then draft the three documents one at a time, letting Basit correct the direction before finalizing the next.
- Keep the writing implementation-ready: every major feature has owner/system boundary, inputs/outputs, failure behavior, security notes, and acceptance criteria.
- Keep security and reliability requirements explicit. Freight documents contain sensitive business data; every API, webhook, MCP write, email attachment, and ERP write-back needs a defined trust boundary.
- Keep a clear distinction between the current prototype, the desired V2, and stretch ideas. Do not promise the current prototype already supports production behavior.
- Completion means the three docs agree on terminology, scope, integration contracts, roadmap, and verification gates; unresolved decisions are visible; external claims are cited; and no extra documents were created without need.
