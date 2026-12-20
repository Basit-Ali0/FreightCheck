# FreightCheck — Open Questions & Assumptions Log

This file is where the coding agent records anything it could not resolve
from the specs alone. Humans resolve spec conflicts and ambiguities — the
agent's job is to surface them clearly, not to guess silently.

---

## How to use this file

Add a new entry whenever one of the following happens:

1. **Spec ambiguity** — two reasonable interpretations of a spec line, and
  you had to pick one to keep working.
2. **Spec conflict** — two specs appear to disagree in a way the priority
  rules (Data Models > others) don't cleanly resolve.
3. **Spec gap** — you needed information the specs didn't provide, and you
  made a minimal-blast-radius choice to keep moving.
4. **Possible spec error** — you believe a spec is wrong. Do NOT silently
  contradict it; record your concern and continue following the spec.
5. **Environment gap** — a required secret, account, or tool is missing.
6. **Deferred decision** — something is decided "for now" but should be
  revisited before a later milestone.

Do **not** use this file for:

- Progress notes ("finished M2 today")
- TODO lists for yourself (use the agent's own task tracking)
- Design musings ("wouldn't it be nice if...")

Keep it tight. One entry per issue. Resolved entries stay in the file so
the decision history is searchable.

---

## Entry template

Copy this block for each new entry. Entries are chronological (newest at
the bottom of the Open section).

```
### Q-<NNN>: <short title>

- **Raised**: <YYYY-MM-DD> during <milestone>
- **Type**: ambiguity | conflict | gap | possible-error | environment | deferred
- **Context**: <1–3 sentences on what you were trying to do>
- **Spec references**:
    - `freightcheck_<doc>.md` §<section>: <exact line or paraphrase>
    - `freightcheck_<doc>.md` §<section>: <exact line or paraphrase>
- **What I did**: <the choice you made and why it has the smallest blast
  radius>
- **What I need from a human**: <specific question or decision needed>
- **Blocking?**: yes | no — if yes, you should have stopped instead of
  choosing. Explain why you proceeded.
- **Status**: open | resolved
- **Resolution** (fill in when resolved): <answer> — decided by <who> on
  <YYYY-MM-DD>
```

---

## Open

### Q-003: Tailwind color hex values not specified

- **Raised**: 2026-04-18 during M0
- **Type**: gap
- **Context**: Implementation Rules §4.5 requires Tailwind color tokens `severity-critical`, `severity-warning`, `severity-info`, `confidence-low`, `confidence-medium`, `confidence-high`, but gives no hex values. Frontend Spec will likely specify them in M6.
- **Spec references**:
  - `freightcheck_implementation_rules.md` §4.5: "Colour palette defined in `tailwind.config.js` with named tokens: `severity-critical`, `severity-warning`, `severity-info`, `confidence-low`, `confidence-medium`, `confidence-high`."
- **What I did**: Picked conservative defaults in `frontend/tailwind.config.js` (red-600 / amber-600 / sky-600 / green-700). These are placeholders; the design token values should be confirmed against the Frontend Spec color specification in M6 before building components.
- **What I need from a human**: No immediate action. Flag for M6 design review.
- **Blocking?**: no
- **Status**: open

### Q-007: `SessionNotFoundError` status code — 400 for `/audit` vs 404 for `/sessions/:id`

- **Raised**: 2026-04-19 during M5
- **Type**: conflict
- **Context**: The global exception handler in `main.py` maps `SessionNotFoundError` → 404, which is correct for `GET /sessions/:id` lookups. However, the API Contract specifies that a cache miss on `POST /audit` should return 400 with error `SessionNotFoundError`.
- **Spec references**:
  - `freightcheck_api_contract.md` §`POST /audit` error responses: "400 — session_id not found in upload cache" with `{ "error": "SessionNotFoundError", "detail": "..." }`
  - `freightcheck_main.py` `_ERROR_STATUS`: `SessionNotFoundError: 404`
- **What I did**: Handled the cache-miss case at the route level in `api/audit.py` by catching `SessionNotFoundError` from `upload_cache.get()` and returning a `JSONResponse(status_code=400, ...)` directly, bypassing the global handler. The global 404 mapping still applies to `GET /sessions/:id`.
- **Resolution (M6)**: This split is the chosen contract: **400 + `SessionNotFoundError` on `POST /audit` cache miss**; **404 for missing `GET /sessions/:id` and `GET /sessions/:id/trajectory`**.
- **Blocking?**: no
- **Status**: resolved

### Q-008: `GET /sessions/:id` response model — flat dict vs Pydantic model

- **Raised**: 2026-04-19 during M5
- **Type**: ambiguity
- **Context**: API Contract shows the `GET /sessions/:id` response as a flat JSON object with all `AuditSession` fields. The existing `AuditSession` Pydantic model matches the shape and is also the Mongo document model. The question is whether to use `AuditSession` as the explicit `response_model` or return a raw dict (which is what the Mongo doc already is).
- **Spec references**:
  - `freightcheck_api_contract.md` §`GET /sessions/:id`: full session JSON shape
  - `freightcheck_data_models.md` §1.4: `AuditSession` class
- **What I did (current)**: `GET /sessions/{session_id}` uses **`response_model=AuditSession`**: the handler loads the Mongo document, strips `_id` / `updated_at`, and returns **`AuditSession.model_validate(doc)`** so the wire shape is always validated against the canonical schema (`backend/src/freightcheck/api/sessions.py`).
- **Resolution (M6)**: **`response_model=AuditSession` is the final contract**; stale notes preferring an unvalidated raw dict are retracted.
- **Blocking?**: no
- **Status**: resolved

### Q-009: V2-M0 "evaluation smoke subset" vs v2 replay-smoke sequencing

- **Raised**: 2026-12-20 during V2-M0
- **Type**: conflict
- **Context**: V2-M0's definition of done says "The evaluation smoke subset passes", while Evaluation Spec §4 defines that smoke as the offline recorded-response replay check (`--subset smoke --mode replay` over 10 committed shipments) and makes it the every-PR CI check. The baseline has only the v1 live-Gemini harness; replay mode, cassettes, the v2 dataset/smoke shipments, and the v2 CLI flags are V2-M1/V2-M2 deliverables. Implementing them now would start later milestones.
- **Spec references**:
  - `freightcheck_roadmap.md` §V2-M0 Done when: "The evaluation smoke subset passes and `notes/eval_log.md` has a first dated entry."
  - `freightcheck_evaluation_spec.md` §3.1 CLI: "Offline smoke check (recorded responses only) `python -m eval.run --subset smoke --mode replay`"; §4 CI: replay smoke runs the full agent on the 10 committed shipments with recorded responses.
  - `freightcheck_roadmap.md` §V2-M1 (dataset) and §V2-M2 (LLM layer: `live`/`record`/`replay` modes and cassette store).
- **What I did**: Used the existing mocked suite smoke test (`backend/tests/eval/test_suite_smoke_mocked.py`, 1 passed) as V2-M0 offline harness evidence and recorded it in `notes/eval_log.md` without pretending it is the v2 cassette replay. For the V2-M0 workflow requirement I implemented only the spec'd `--max-cost-usd` flag plus incomplete/regression failure handling in the baseline CLI; I did not invent `--subset`, `--mode`, `--tier`, `--split`, `--record`, `--publish`, `--resume`, cassettes, or smoke shipments. No threshold changed.
- **What I need from a human**: Confirm the baseline mocked smoke is acceptable evidence for V2-M0 given the sequencing, or specify what offline smoke evidence must exist before V2-M1/M2.
- **Blocking?**: no for the remaining V2-M0 baseline work; it does block claiming the v2 replay-smoke DoD literally.
- **Status**: open

### Q-010: GitHub Actions evaluation secrets missing and Eval workflow disabled

- **Raised**: 2026-12-20 during V2-M0
- **Type**: environment
- **Context**: The full evaluation workflow needs repository secrets; none were configured initially, so the old nightly/path-filtered workflow failed on every run and GitHub disabled it for inactivity. The agent cannot add repository secrets or re-enable the workflow. On 2026-12-21 the user reported adding `GEMINI_API_KEY` and `MONGODB_URI` repository secrets and re-enabling the workflow. A manual dispatch run [`50662834830`](https://github.com/Basit-Ali0/FreightCheck/actions/runs/50662834830) then ran on `main` with both secrets present (masked in logs), but failed at the live integration step with `404 NOT_FOUND`: `gemini-2.5-flash` is no longer available to new users. The run also used the old `main` workflow, not the V2-M0 `eval.yml` (which is still only on `v2-overhaul` until PR #3 is merged).
- **Spec references**:
  - `freightcheck_roadmap.md` §V2-M0 Human tasks: "add model and database secrets to GitHub; re-enable the Eval workflow in GitHub (it was disabled for inactivity); enable branch protection on `main` requiring the CI checks; merge the PR after review."
  - `freightcheck_evaluation_spec.md` §4 CI: full eval runs only on manual dispatch or `run-evals` label with default cost cap $2.
- **What I did**: Rewrote `eval.yml` to manual-dispatch/label only with a default `$2` cost cap and an explicit secrets guard that names missing secrets without printing values. Added the secrets workflow step and fixed the model default to `gemini-3.5-flash-lite` in commit `e089917` (`backend/src/freightcheck/settings.py`, `backend/.env.example`, `.github/workflows/eval.yml`). The workflow also honors an optional repository variable `GEMINI_MODEL` as an override. Verified locally at `e089917`: both live integration tests pass (`2 passed in 43.23s`).
- **What I need from a human**: Enable billing on the Gemini API project behind the `GEMINI_API_KEY` secret (or supply a key with a quota sufficient for a full `--all` run). The first post-fix run [`50666703297`](https://github.com/Basit-Ali0/FreightCheck/actions/runs/50666703297) on `v2-overhaul` was cancelled after ~32 minutes because the key is on the free tier: 500 requests/day for `gemini-3.5-flash-lite`, hit 15 seconds in, with 1,169 `429 RESOURCE_EXHAUSTED` retry warnings. Only 4 of 8 suites ran and their reports are error-driven, not valid threshold results. After the quota is raised, trigger **Eval** via manual dispatch from `v2-overhaul` (`suite=all`, `max_cost_usd=2`) and confirm the run is green and produces the `eval-reports` artifact. See `notes/eval_log.md`.
- **Blocking?**: yes for verifying the full eval workflow in GitHub; not for PR CI or local offline checks.
- **Status**: open — blocked on Gemini API quota (free tier 500 requests/day)

### Q-011: Live M5 verification blocked by Gemini 403 (MongoDB resolved)

- **Raised**: 2026-12-20 during V2-M0
- **Type**: environment
- **Context**: V2-M0 requires M5 live verification with a real model key against the local stack (upload, audit, fetch session, trajectory). MongoDB is now reachable (`PING_OK 1` against Atlas `cluster0.sppdn9l.mongodb.net`, database `freightcheck`) and the live test ran without skipping, creating session `d94fca2d-120a-4b26-bded-819b9f4fc900`. The configured `GEMINI_API_KEY` returned `403 PERMISSION_DENIED` (`Permission denied on the service` on `generativelanguage.googleapis.com`) during `extract_all`, so the session ended `failed` with an empty trajectory (`iteration_count=0`, `tool_calls=0`, `planner_decisions=0`).
- **Spec references**:
  - `freightcheck_roadmap.md` §V2-M0 Build: "Complete the M5 live verification with a real model key against the local stack: upload, audit, fetch session, trajectory. Record evidence in `notes/m5_verification.md`."
  - `freightcheck_roadmap.md` §V2-M0 Done when: "`notes/m5_verification.md` contains a real session id, its final status, and its trajectory length."
- **What I did**: Ran the offline/non-live checks, provisioned Atlas access, ran the live test, and recorded the exact failure, session id, and trajectory counts in `notes/m5_verification.md`; did not fabricate a passing session id or claim live verification. No live thresholds or tests were loosened. After the human replaced `GEMINI_API_KEY` and the model default was updated to `gemini-3.5-flash-lite` (commit `e089917`), reran `uv run pytest tests -m integration -v`: **2 passed in 43.23s**, including live M5 session `d8d535fd-9198-4afd-a4fe-dada98706aba` with status `awaiting_review`, `iteration_count=3`, `tool_calls=14`, `planner_decisions=3`, `tokens_used=14363`, `elapsed_ms=36723`, `error_message=None`.
- **What I need from a human**: None — live verification now passes.
- **Blocking?**: no
- **Status**: resolved
- **Resolution**: Replacement Gemini key plus model default `gemini-3.5-flash-lite` verified live on commit `e089917`; M5 DoD evidence recorded in `notes/m5_verification.md`. Resolved by agent verification on 2026-12-21.

### Q-012: Atlas database user granted `readWriteAnyDatabase` instead of database-scoped `readWrite`

- **Raised**: 2026-12-20 during V2-M0
- **Type**: gap
- **Context**: Environment Setup §2.4 says to create "a database user with read and write on one database". When adding the `freightcheck` user in this Atlas project, the Add/Edit Database User dialog offered only three built-in roles — Atlas admin, Read and write to any database, and Only read any database — and no database-scoped `readWrite` role was selectable.
- **Spec references**:
  - `freightcheck_environment_setup.md` §2.4: "**Database Access**: a database user with read and write on one database; strong generated password; copy it once."
- **What I did**: Created user `freightcheck` with SCRAM password auth and the "Read and write to any database" role (`readWriteAnyDatabase`), no admin role. The cluster currently holds only the `freightcheck` database, so effective access for the app is the same; kept the user scoped by name and recorded the deviation here.
- **What I need from a human**: Confirm whether to keep `readWriteAnyDatabase` for the MVP or replace it with a custom role / organization-level database-scoped role limited to `freightcheck` when available.
- **Blocking?**: no
- **Status**: open

### Q-013: Default Gemini model moved from `gemini-2.5-flash` to `gemini-3.5-flash-lite`

- **Raised**: 2026-12-21 during V2-M0
- **Type**: environment
- **Context**: The 2026-04-18 M3 decision kept `gemini-2.5-flash` as the configured model. On 2026-12-21, live calls with the replacement key returned `404 NOT_FOUND`: “This model `models/gemini-2.5-flash` is no longer available to new users. Please update your code to use `models/gemini-3.5-flash-lite` …”. The same 404 caused both failures in GitHub Eval run `50662834830`.
- **Spec references**:
  - `freightcheck_environment_setup.md` §2.1: "**Model ids** (`LLM_PRIMARY_MODEL`): v1 used `gemini-2.5-flash`. Confirm the current Flash-class model that accepts native PDF input and structured output, and set it. Model ids are configuration, never code."
  - `notes/manual_steps.md` M3-2 (2026-04-18): "stay on `gemini-2.5-flash` with `temperature=0.0` … for the life of the project."
- **What I did**: Changed the default `GEMINI_MODEL` to `gemini-3.5-flash-lite` in `backend/src/freightcheck/settings.py`, `backend/.env.example`, and `.github/workflows/eval.yml` (the workflow honors an optional `GEMINI_MODEL` repository variable override), commit `e089917`. Verified against the live API that `gemini-3.5-flash-lite` supports structured JSON output and native PDF input, and that both live integration tests pass. Left `docker-compose.yml`'s `gemini-2.5-pro` (still listed as available) and the historical knowledge note unchanged.
- **What I need from a human**: Confirm `gemini-3.5-flash-lite` is acceptable for the MVP, or set `GEMINI_MODEL` (locally and as a GitHub repository variable) to another available Flash-class model. Also confirm the old 2026-04-18 M3-2 model decision is superseded.
- **Blocking?**: no
- **Status**: open

---

## Resolved

### Q-004: ISO 6346 severity — Data Models §5 vs plausible domain intent

- **Raised**: 2026-04-18 during M3
- **Type**: ambiguity
- **Context**: Data Models §5 ("Field-level Validation Rules") lists `container_number_format` as severity **warning**. The concern was whether `check_container_number_format` should instead return `minor_mismatch` on a bad ISO 6346 check digit, or escalate to `critical_mismatch`, because in practice downstream parties (carrier, customs) treat an invalid container number as a hard stop.
- **Spec references**:
  - `freightcheck_data_models.md` §5 "Field-level Validation Rules": container_number_format → warning
  - `freightcheck_data_models.md` §5: "Severity catalogue is the single source of truth for tool-generated results."
- **What I did**: Initially emitted a `ValidationResult` with `minor_mismatch`. That conflated two axes — `ValidationResult.status` (match / minor / critical) describes a field-comparison outcome across two documents, whereas `ExceptionRecord.severity` (critical / warning / info) is what the user sees on the report. `check_container_number_format` is a single-document sanity check, not a comparison, so it belongs on the `ExceptionRecord` axis.
- **What I need from a human**: N/A — resolved below.
- **Blocking?**: no
- **Status**: resolved
- **Resolution**: Refactored `check_container_number_format` to emit one `ExceptionRecord` per bad container with `severity = ExceptionSeverity.WARNING`. Rationale: a bad ISO 6346 check digit is almost always a transcription typo, not cross-document conflict, and `critical` must stay reserved for inter-document contradictions (CIF vs FOB, different container sets, quantity mismatches) so it doesn't lose its meaning. Data Models §5 already records `container_number_format → warning` so no spec change was needed. Commit `10c9475`. Decided by Basit on 2026-04-18.

### Q-005: `google-generativeai` SDK is deprecated; should we migrate to `google-genai`?

- **Raised**: 2026-04-18 during M3 live test
- **Type**: possible-error
- **Context**: Running the M3-1 live integration test emitted a `FutureWarning`: "All support for the `google.generativeai` package has ended. It will no longer be receiving updates or bug fixes. Please switch to the `google.genai` package as soon as possible." Environment Setup §3.2 originally pinned `google-generativeai`.
- **Spec references**:
  - `freightcheck_environment_setup.md` §3.2 (pre-migration): `google-generativeai = "^0.8.3"`
  - `freightcheck_implementation_rules.md` §2.2 (post-migration): `google-genai>=1.0`
- **What I did**: N/A — resolved immediately; see resolution.
- **What I need from a human**: N/A.
- **Blocking?**: no
- **Status**: resolved
- **Resolution**: Migrated in M3 before the planner milestone lands. Only one file touches the SDK (`backend/src/freightcheck/services/gemini.py`) so the diff is contained and every downstream milestone (M4 agent, M7 eval, M8 deploy) consumes the new wrapper from day one — cheaper than migrating later and re-running the eval harness. Implementation Rules §2.2 pin switched to `google-genai>=1.0` (commit `f7e9431`, doc-only). Wrapper rewritten to use `google.genai.Client(...)` / `client.aio.models.generate_content(...)` / `google.genai.types.GenerateContentConfig` with `errors.APIError.code` driving retry (429 / 5xx via a frozen `_RETRYABLE_STATUS_CODES` set). Committed atomically as `f5df377`. Unit tests (114) untouched — they only stub `_raw_gemini_call`. Live integration test passed with no `FutureWarning`. Installed version: `google-genai==1.73.1`. Decided by Basit on 2026-04-18.

### Q-006: Enum pattern — `class X(str, Enum)` vs `StrEnum`

- **Raised**: 2026-04-18 during M1
- **Type**: deferred
- **Context**: Python 3.11+ offers `enum.StrEnum`, which is marginally cleaner than the spec's `class X(str, Enum)` pattern in `freightcheck_data_models.md`. Ruff's `UP042` flagged the schema file for it, so the backend `pyproject.toml` carries a per-file `UP042` ignore to keep the code literally matching the spec.
- **Spec references**:
  - `freightcheck_data_models.md` (every enum declaration): `class SessionStatus(str, Enum):`, `class DocumentType(str, Enum):`, `class ValidationStatus(str, Enum):`, `class ExceptionSeverity(str, Enum):`
  - `freightcheck_agent_briefing.md` "no silent spec drift" rule
- **What I did**: Kept the spec's literal pattern. Agent Briefing forbids silently "improving" the spec.
- **What I need from a human**: No action. Purely cosmetic; zero behavioural impact.
- **Blocking?**: no
- **Status**: deferred (post-MVP, possibly never)
- **Resolution**: Deferred. If migration is ever done, the sequence is: (1) update Data Models spec to `StrEnum` across all enum declarations, (2) log the spec change here, (3) swap the three base classes in `backend/src/freightcheck/schemas/audit.py` and delete the `UP042` ignore in `pyproject.toml`. Tracked in `notes/manual_steps.md` under "Deferred". Decided by Basit on 2026-04-18.

### Q-001: "CI passes on empty PR" cannot be verified locally

- **Raised**: 2026-04-18 during M0
- **Type**: environment
- **Context**: M0 DoD (Agent Briefing §Milestone 0) includes the item "CI passes on an empty PR". This requires a GitHub remote with Actions enabled. The local repo was `git init`'d with no remote per user instruction, so this DoD item cannot be verified by the agent.
- **Spec references**:
  - `freightcheck_agent_briefing.md` §"Milestone 0 → Definition of Done": "CI passes on an empty PR"
- **What I did**: Wrote `.github/workflows/ci.yml` with three jobs (backend lint, backend typecheck, frontend lint+typecheck+build), verified each command succeeds locally, and left a `TODO(M2/M3/M6)` comment pointing at Implementation Rules §9.1 for the test-runner extensions added in later milestones. Marked this DoD item as deferred rather than green.
- **What I need from a human**: Create the GitHub remote, push `main`, open an empty PR, and confirm `ci.yml` passes. Report back whether either job needs adjustment for the hosted runner (e.g. uv cache, Node version mismatch).
- **Blocking?**: no — every other M0 DoD item is verified locally; this item is purely a remote-side check.
- **Status**: resolved
- **Resolution**: Repo pushed to `https://github.com/Basit-Ali0/FreightCheck.git` on 2026-04-18. CI run [24610743391](https://github.com/Basit-Ali0/FreightCheck/actions/runs/24610743391) on commit `c4a38af` passed both jobs. First push failed on `ruff format --check src/freightcheck/settings.py` (formatting drift from the same-day settings edit) — fixed and re-pushed. Remaining annotations are Node.js 20 deprecation notices from `actions/checkout@v4`, `astral-sh/setup-uv@v3`, and `actions/setup-node@v4`; non-blocking through June 2026 per GitHub's timeline. Decided by Basit on 2026-04-18.

### Q-002: README scope — M0 minimal vs M7 "full" vs M8 deploy

- **Raised**: 2026-04-18 during M0
- **Type**: ambiguity
- **Context**: Agent Briefing §"Milestone 0 → Build" says the repo skeleton includes `README.md` "(minimal — full README comes in Milestone 7)", but M7 is the Evaluation Harness milestone and the README requirements (deployed URL, demo GIF, caught-discrepancy example) appear only in M8's DoD. These three references don't line up.
- **Spec references**:
  - `freightcheck_agent_briefing.md` §"Milestone 0 → Build": "`README.md` (minimal — full README comes in Milestone 7)"
  - `freightcheck_agent_briefing.md` §"Milestone 7 → Build": no README items listed
  - `freightcheck_agent_briefing.md` §"Milestone 8 → Definition of Done": "README contains: deployed URL, 15-second GIF or screenshot, one concrete example..."
- **What I did**: Wrote a minimal M0 README per the explicit M0 wording (project name, 1-line description, pointer to `knowledge/freightcheck_prd.md` and `knowledge/freightcheck_environment_setup.md`). Will expand it in M8 per the M8 DoD. The "full README comes in Milestone 7" line in the M0 briefing appears to be a spec error — following M8 as the authoritative README milestone.
- **What I need from a human**: Confirm the README should be expanded in M8 (not M7). If that's correct, consider correcting the M0 briefing parenthetical to say "Milestone 8".
- **Blocking?**: no
- **Status**: resolved
- **Resolution**: Confirmed — README stays minimal through M7 and gets the full treatment (deployed URL, demo GIF/screenshot, one concrete caught-discrepancy example) in M8 per that milestone's DoD. The "Milestone 7" wording in the M0 briefing is a spec typo. Decided by Basit on 2026-04-18.

