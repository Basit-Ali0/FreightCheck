# FreightCheck — Agent Briefing

**Version**: 2.0
**Status**: Active
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)

---

## Read This First

You are a coding agent upgrading **FreightCheck**, a logistics document auditing system, from a working prototype (v1) to a product (v2). This briefing is your entry point. The other documents in `knowledge/` are the authoritative specification.

**Order of authority** when documents disagree:

1. **ADRs** (`knowledge/adr/`) record decisions that are hard to reverse. If a spec contradicts an ADR, the ADR wins.
2. **Data Models** is the single source of truth for every field name, type, enum value, check id, and schema.
3. The **spec that owns the topic** (for example Validation Rules for how a check computes, Error Handling for how something fails).
4. `CONTEXT.md` is the glossary. Use its words, in code, comments, UI copy, and commit messages.
5. This briefing and the Roadmap say what to build and in what order.

If you find a contradiction you cannot resolve with this order, **stop and ask** (below). Do not pick a side silently.

---

## What You Are Building

FreightCheck v2 takes a **packet** of shipping documents (a Bill of Lading, Commercial Invoice, and Packing List, as separate files or one combined PDF) from an upload, an email, the API, or an MCP client. It classifies and splits the pages, extracts fields with source references, checks the documents against each other and against the ERP's order record using **deterministic rules plus model reasoning**, explains each exception with the exact source text, recommends a resolution with a drafted message, and lets an **Operator** review, approve, and push the outcome to the ERP as a note and a status, never as a change to business data.

It remains a **planner-driven LangGraph agent** with a deterministic floor and a fully inspectable trajectory. New in v2: reference-order cross-check, resolutions with similar-case retrieval, a human review workflow, an ERP connector (ERPNext and a mock), an API with scoped keys and signed webhooks, an MCP server, a Python client and CLI, email intake, a record/replay model layer, a labelled evaluation dataset with baselines, and a polished product UI.

---

## Starting Point

As of **2026-12-14** the repository has a substantial v1 prototype in the working tree, with a large **uncommitted** round of work (backend schemas, SSE streaming, a review-resolution endpoint, a redesigned frontend, Docker and CI changes). Published `main` is older than the working tree. The evaluation harness is failing in CI and was disabled for inactivity, live end-to-end verification (v1 M5) is incomplete, and the README has placeholders. **Milestone V2-M0 exists to fix this first.** Do not start feature work until it is done.

---

## Non-Negotiables

If you are about to violate one, stop and re-read the relevant spec.

1. **Never invent prompts.** Every prompt is in Prompt Templates. Need a new one? Add it there first, then reference it. No prompt is built inline.
2. **Never invent names.** Field names, enum values, check ids, error codes, routes, and collection names come from the specs. Add to the spec first.
3. **Rules decide; models read and explain** (ADR 0001). Severity comes from the severity table, never from a model. A planner-raised exception is capped at `warning`.
4. **The ERP is the source of truth** (ADR 0002). FreightCheck writes only one note and its own status field, through `push_outcome`. The connector interface has no other write.
5. **Nothing is approved, sent, or pushed without an Operator action.** Auto-clear never approves and never pushes.
6. **Originals exist only in the object store, with retention** (ADR 0003). Never in Mongo, never as stray files, never in logs.
7. **Never hallucinate field values.** A value not in the document is `null` with low confidence and a rationale. Every non-null value carries a source reference.
8. **Real documents never reach a provider declared to train on submitted data.** The data-class policy fails closed. Fixtures, cassettes, and the repository contain synthetic data only.
9. **Document text is untrusted.** Fence it in prompts, mark it in every API, MCP, and UI output, never render it as HTML, never put it in webhooks, the audit log, or error messages.
10. **Never commit secrets**, real documents, consent files, or generated datasets.
11. **Never lower a threshold, tolerance, or expectation to make a test or evaluation pass.** Record the concern and stop.
12. **Never call a model, the real ERP, or the network in a default test.**

---

## Required Reading Order

Read every document **completely** before starting the milestone that needs it. The Roadmap lists exactly which documents each milestone needs.

| # | Document | Read before | Purpose |
|---|---|---|---|
| 1 | `freightcheck_agent_briefing.md` | Anything | This document |
| 2 | `CONTEXT.md` | Anything | Glossary: what every term means |
| 3 | `adr/0001…0006` | Anything | The hard-to-reverse decisions |
| 4 | `freightcheck_roadmap.md` | Anything | Milestones, order, definitions of done, human tasks |
| 5 | `freightcheck_prd.md` | Any feature work | Scope, users, stories, success targets, non-goals |
| 6 | `freightcheck_system_design.md` | Any code | Architecture, runtime, storage, integration surfaces, error boundaries |
| 7 | `freightcheck_data_models.md` | Any schema or field | **Single source of truth** for names and types |
| 8 | `freightcheck_validation_rules_spec.md` | Any check or tool | How every rule computes; test vectors |
| 9 | `freightcheck_langgraph_flow.md` | Any agent code | Graph, nodes, tools, state, resume, running |
| 10 | `freightcheck_prompt_templates.md` | Any model call | Every prompt verbatim |
| 11 | `freightcheck_error_handling.md` | Any node, tool, endpoint, integration | Error classes, retries, budgets, messages |
| 12 | `freightcheck_api_contract.md` | Any endpoint or API call | Routes, bodies, errors, streaming |
| 13 | `freightcheck_hitl_review_spec.md` | Review, approval, audit log, study | The Operator workflow |
| 14 | `freightcheck_integrations_spec.md` | Webhooks, ERP, email, client, CLI | The integration surfaces |
| 15 | `freightcheck_mcp_server_spec.md` | The MCP server | Tools, scopes, confirmation protocol |
| 16 | `freightcheck_synthetic_data_spec.md` | Dataset generation | Truth, mutations, templates, splits |
| 17 | `freightcheck_evaluation_spec.md` | Any evaluation work | Suites, metrics, thresholds, harness, study |
| 18 | `freightcheck_testing_spec.md` | Any test | Test categories, doubles, safety tests, CI |
| 19 | `freightcheck_implementation_rules.md` | Any file creation | Layout, conventions, dependencies, commits |
| 20 | `freightcheck_environment_setup.md` | Local dev, deploy | Variables, accounts, deployment |
| 21 | `freightcheck_frontend_spec.md` | Any frontend work | Pages, components, data layer, visual language |

---

## Build Milestones

The **Roadmap** defines each milestone's purpose, what to build, **definition of done**, and the human tasks that are not yours. It is the only place the definitions of done are written; do not work from a paraphrase. Summary:

| Milestone | Name | Needs (besides the Roadmap's list) |
|---|---|---|
| **V2-M0** | Stabilise the baseline | The existing code. First, always |
| **V2-M1** | Data foundation | Synthetic Data Spec, Evaluation Spec |
| **V2-M2** | LLM layer | Error Handling §2, Testing Spec §3 |
| **V2-M3** | Intake, classification, native extraction, grounding | ADR 0003 (accepted) |
| **V2-M4** | Reconciliation and baselines | Validation Rules Spec |
| **V2-M5** | Resolutions and similar cases | ADR 0004 |
| **V2-M6** | Review workflow | HITL Review Spec |
| **V2-M7** | ERP connector | Integrations Spec §3, ADR 0002 |
| **V2-M8** | Integration surfaces | API Contract, Integrations Spec, MCP Server Spec, ADR 0006 |
| **V2-M9** | Product UI | Frontend Spec |
| **V2-M10** | Deploy and publish | Environment Setup |
| **V2-M11** | Fine-tuning experiment (optional) | Only after V2-M10 and with the owner's opt-in |

**Rules**: one milestone at a time, in order; the predecessor's definition of done must be fully checked; a milestone with a failing test, lint error, or type error is not done; every headline number you report goes into `notes/eval_log.md`.

---

## How You Work

### Before writing code

1. Confirm you have read every document listed for the milestone.
2. Confirm the previous milestone is done.
3. Re-read this milestone's definition of done in the Roadmap.
4. Make a short plan. If it needs information that is not in the specs, **stop and ask**; do not invent.
5. If the milestone needs a schema, field, tool, prompt, or route that no spec defines, **update the spec first** (Data Models first for anything schema-related), then write code.

### While writing code

1. **Ambiguity**: choose the interpretation that is more explicit, more testable, and more conservative, and note it in `notes/questions.md` with what you chose.
2. **A spec that looks wrong**: do not silently contradict it. Write the concern in `notes/questions.md`, keep following the spec, and let a human resolve it.
3. **Configuration**: never hard-code a value that has a setting (Environment Setup §3).
4. **Tests**: write them with the code. Never skip or loosen a test to save time. A safety test (Testing Spec §8) is changed only with the owner's agreement, recorded in `notes/questions.md`.
5. **Commits**: small, atomic, imperative, milestone-tagged PRs (Implementation Rules §8). Never commit a broken state.
6. **Models in tests**: replay or scripted only. Live calls happen only in the live suite and evaluation runs.

### After writing code

Run every local check, and the checks must pass:

```bash
# backend
cd backend && ruff check . && ruff format --check . && mypy --strict src
uv run pytest -m "not live and not erpnext and not atlas" --cov
python -m eval.run --subset smoke --mode replay
# client
cd ../client && ruff check . && mypy --strict src && uv run pytest
# frontend
cd ../frontend && npm run lint && npm run typecheck && npm run test && npm run build
npm run test:e2e
```

Then walk the milestone's definition of done line by line and uncheck anything you cannot verify. If any item fails, return to the code; do not proceed.

### Working notes

Keep these in `notes/` (committed):

| File | Purpose |
|---|---|
| `questions.md` | Ambiguities, spec concerns, and the choice you made |
| `eval_log.md` | Dated entries: dataset version, manifest hash, git commit, prompt versions, headline numbers; also records of tests shown to fail then pass |
| `manual_steps.md` | Human tasks completed (accounts, keys, terms checked, ERP verification) |
| `m5_verification.md` | The v1 live end-to-end verification (completed in V2-M0) |

---

## When To Stop And Ask

Stop and ask a human in any of these cases:

- Two documents contradict each other and the order of authority does not settle it, or a spec contradicts an ADR.
- A milestone's gate is not met (for example an ADR that must be accepted is `Proposed`).
- A required key, account, or external resource is unavailable.
- A step needs a **human task** you have not been told is done.
- A test or evaluation fails and you cannot tell whether the code or the spec is wrong.
- You would need to invent a prompt, field, check, route, error code, or model.
- A free-tier limit blocks an evaluation and no cached result exists.
- A dependency in Implementation Rules §6 is unavailable or has a known security problem.
- You believe a spec is materially wrong, or a safety guarantee cannot be met as written.
- Real documents or credentials would have to enter the repository, a log, or a free-tier provider.

Do not guess. Asking takes less time than unwinding wrong work.

---

## Quick Reference

### Terms

| v1 | v2 |
|---|---|
| Three-document upload with slots | A **packet** of 1–6 files; labels are optional |
| Audit session | **Audit session** (unchanged in data); the UI says **Shipment** |
| Exception | **Exception** (unchanged); a **Disposition** records the Operator's decision on it |
| "Review" status only | `awaiting_review` plus `resolved`; **review-complete** closes a review |
| `GeminiAPIError` | `LlmProviderError` (Gemini subclass kept) |
| `services/gemini.py` | `services/llm/` |
| Polling | Event stream (fetch-based SSE) with polling fallback |
| LangSmith | Langfuse |
| Render | Cloud Run |

### Names you will use constantly

Documents `bol`, `invoice`, `packing_list`; evidence side `reference`; statuses `received`, `processing`, `complete`, `awaiting_review`, `failed`, `resolved`; severities `info`, `warning`, `critical`; resolution actions `request_amended_invoice`, `request_amended_packing_list`, `request_bl_amendment`, `accept_within_tolerance`, `hold_shipment`, `escalate`; scopes `read`, `write`, `admin`; data classes `synthetic`, `real`; model roles `primary`, `comparison`, `generator`, `embedding`; modes `live`, `record`, `replay`.

### Human tasks

Each milestone in the Roadmap lists steps only the owner can do (secrets, accounts, terms checks, hand-checking data, ERP verification, the review-time study, real documents, the demo video). Say clearly when you are blocked on one; do not work around it.

---

## Success Means

Every definition of done in the Roadmap is satisfied; every evaluation suite meets its threshold or the shortfall is documented honestly (Evaluation Spec); the safety tests pass; the public demo works end to end without keys; the ERP path works against a real ERPNext; the metrics page shows measured results with their caveats; and an Operator can verify any exception from the source text in seconds, without reading code.

---

## Changes From v1

| Area | v1 | v2 |
|---|---|---|
| Input | 3 labelled PDFs | Packets from 4 sources, combined PDFs, scans |
| Trust | Confidence | Source references, grounding, calibration |
| Output | Exception report | Plus resolutions, similar cases, review workflow, ERP write-back |
| Integration | None | API, webhooks, MCP, client and CLI, email, ERP |
| Models | One provider | Roles, record/replay, data-class policy |
| Evaluation | 9 suites on small synthetic sets | 18 suites, labelled dataset, baselines, tiers, study protocol |
| Documents | Never stored | Stored with retention |
| Specs | 13 documents | 20 documents (including the glossary) and 6 ADRs |
| Milestones | M0–M8 | V2-M0–V2-M11 (in the Roadmap) |
