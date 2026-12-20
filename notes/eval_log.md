# Evaluation log

Dated entries for evaluation runs, harness fixes, and headline numbers.
Thresholds are never lowered to get a pass; any shortfall is recorded here and
in `notes/questions.md`.

---

## 2026-12-20 — V2-M0 baseline stabilisation (branch `v2-overhaul`, base `880b8fb`)

### Why the evaluation harness was failing in CI

1. **Failed workflow evidence.** Eval workflow run
   [`27898656228`](https://github.com/Basit-Ali0/FreightCheck/actions/runs/27898656228)
   (scheduled on `ecd4df8`) failed at the `Pytest integration (live external services)`
   / `Run eval harness` steps. The repository has no `GEMINI_API_KEY` or
   `MONGODB_URI` Actions secrets, so both environment variables arrived empty.
   The workflow had also been disabled by GitHub for inactivity, and all 62
   recent Eval runs had failed.
2. **Import-time crash from empty env.** Reproduced locally with an empty
   environment: `cd backend && python -m eval.run --all` crashes before any
   suite runs because importing `eval.run` imports `freightcheck.agent.prompts`
   and the agent graph, which instantiate `freightcheck.settings.Settings`;
   both `GEMINI_API_KEY` and `MONGODB_URI` are required non-empty fields. The
   pytest bootstrap (`tests/support/env_bootstrap.py`) is only loaded by
   `tests/conftest.py`, not by the eval CLI.
3. **Live-only v1 harness.** Even with credentials, the v1 harness calls live
   Gemini and has no replay mode, cassettes, or committed smoke shipments.
   That offline layer is specified as V2-M1/V2-M2 work, not present in this
   baseline (recorded as Q-009 in `notes/questions.md`).
4. **Nightly trigger without credentials.** `eval.yml` ran on a nightly
   schedule and on prompt/schema path PRs, guaranteeing repeated failures with
   no cost cap.

### Fixes made in V2-M0

- `.github/workflows/eval.yml` now triggers **only** on `workflow_dispatch`
  (inputs: `suite`, `max_cost_usd`, default `$2`) or a pull-request label
  `run-evals`. The schedule and path-filtered PR trigger are removed. A
  secrets guard fails clearly if `GEMINI_API_KEY` / `MONGODB_URI` are missing,
  reports upload always, and `summary.md` is posted to the PR when available.
- Added `--max-cost-usd` to `backend/eval/run.py` with `eval/budget.py`
  tracking token cost through the Gemini call boundary. Hitting the cap stops
  the run cleanly, writes a `summary.json`/`summary.md` marked
  `incomplete: true` / `overall_passed: false`, and exits non-zero. Baseline
  regressions (≥ 2 percentage-point key-metric move) also fail the run. No
  evaluation threshold was changed.
- Existing rubric behaviour left untouched; only reporting records cost,
  incompleteness, failure reason, and regression status.

### Evidence run in V2-M0

- Offline mocked eval smoke (existing baseline test, no API key):
  `cd backend && uv run pytest tests/eval/test_suite_smoke_mocked.py -q`
  → **1 passed**.
- Full backend non-integration suite:
  `cd backend && uv run pytest tests -m "not integration" -q`
  → **197 passed, 2 deselected**.
- Ruff (`ruff check .`, `ruff format --check .`) and mypy (`mypy src eval`)
  pass; `reportlab.*` missing-stub override added in `pyproject.toml` without
  lowering strictness for project code.
- **This is the v1 mocked suite smoke, not the v2 recorded-response replay
  smoke** (`--subset smoke --mode replay` on 10 committed shipments), which
  depends on V2-M1 dataset and V2-M2 LLM/cassette layers not yet built. See
  Q-009.

### Live evaluation / M5 status (at time of initial baseline pass)

Live model/database runs could not be executed in that first pass:
Gemini probe returned `403 PERMISSION_DENIED` (`Permission denied on the
service`), and MongoDB `ping()` returned `False`, so
`tests/integration/test_audit_live_m5.py -m integration` skipped with
`MongoDB not reachable for live /audit E2E test`. No live headline numbers
were produced; no thresholds were lowered or skipped. Details are in
`notes/m5_verification.md` and Q-010/Q-011. **Superseded 2026-12-21 — see
next section.**

---

## 2026-12-21 — Gemini model 404 fix, live M5 passing, Eval run diagnosis

### Manual Eval workflow failure (`50662834830`)

- The human added repository secrets `GEMINI_API_KEY` and `MONGODB_URI`,
  re-enabled the `Eval` workflow, and dispatched it manually. Run
  [`50662834830`](https://github.com/Basit-Ali0/FreightCheck/actions/runs/50662834830)
  ran on `main` (old pre-V2-M0 workflow) with both secrets present, and failed
  both live integration tests in 7.66 s.
- **Root cause**: `backend/src/freightcheck/settings.py` defaulted
  `GEMINI_MODEL` to `gemini-2.5-flash`, but the Gemini API now returns:
  `404 NOT_FOUND. This model models/gemini-2.5-flash is no longer available
  to new users. Please update your code to use models/gemini-3.5-flash-lite …`
  The two failures were `test_live_upload_audit_poll_session_within_30s`
  (session `7e23dfa8-df8e-4f8a-8c30-9e02258d88a9` ended `failed` in
  `extract_all`) and `test_call_gemini_reports_nonzero_tokens`.
- This was not a missing-secret failure (the secrets guard was not even in
  `main`'s old workflow).

### Fix and verification

- Verified against the live Gemini API that `gemini-3.5-flash-lite` is listed
  and supports both structured JSON output and native PDF input.
- Changed the default model to `gemini-3.5-flash-lite` in
  `backend/src/freightcheck/settings.py`, `backend/.env.example`, and
  `.github/workflows/eval.yml`; the workflow honors an optional repository
  variable `GEMINI_MODEL` override. Committed as `e089917`
  (`fix: use available gemini-3.5-flash-lite model default`). Recorded Q-013.
- **Live integration tests at `e089917`**:
  `cd backend && uv run pytest tests -m integration -v`
  → **2 passed, 197 deselected in 43.23s**
  - `tests/integration/test_audit_live_m5.py::test_live_upload_audit_poll_session_within_30s` PASSED
  - `tests/integration/test_gemini_live.py::test_call_gemini_reports_nonzero_tokens` PASSED
- **Live M5 session**: `d8d535fd-9198-4afd-a4fe-dada98706aba`, status
  `awaiting_review`, `iteration_count=3`, `tool_calls=14`,
  `planner_decisions=3`, `tokens_used=14363`, `elapsed_ms=36723`,
  `error_message=None`. Recorded in `notes/m5_verification.md`; Q-011
  resolved.
- **Offline checks at `e089917`**: `uv run pytest tests -m "not integration" -q`
  → **197 passed, 2 deselected**; mocked eval smoke
  (`tests/eval/test_suite_smoke_mocked.py`) → **1 passed**; `ruff check .`,
  `ruff format --check .`, and `mypy src eval` pass. No threshold changed.
- **Still open in GitHub**: dispatch `Eval` again from branch `v2-overhaul`
  (or from `main` after PR #3 merges) to confirm the updated workflow succeeds
  in Actions and to obtain the first live harness report; tracked in Q-010 /
  `notes/manual_steps.md`. A live Eval harness run was not needed to diagnose
  the model 404, and the `$2` cap remains in force.

## 2026-12-21 — Eval run `50666703297` cancelled: Gemini free-tier quota exhausted

- Manual dispatch on `v2-overhaul` at `535ce2f`, `suite=all`,
  `max_cost_usd=2`, model `gemini-3.5-flash-lite`. The job ran
  19:00:59–19:32:50 UTC and ended **cancelled**, not failed. `eval.yml` has no
  `timeout-minutes`, so this was a manual cancellation after ~32 minutes.
- **Root cause**: the Gemini API key is on the free tier. The first
  `429 RESOURCE_EXHAUSTED` appeared 15 seconds into the harness:
  `Generate content requests per day limit exceeded on Free Tier`, limit
  **500 requests/day** for `gemini-3.5-flash-lite`, with a suggested retry in
  ~12h28m. The log contains **1,169** `agent.gemini_retry` warnings. Each call
  retries up to 3 times with 2/4/6 s backoff, so the run kept crawling through
  a dead quota instead of failing fast.
- **Coverage**: only 4 of 8 suites produced reports — `extraction_accuracy`,
  `confidence_calibration`, `grounding`, `mismatch_detection`. `cost`,
  `false_positive`, `injection_defence`, and `latency` never ran.
- **The four FAIL reports are not trustworthy quality results**: 30/50
  extraction scenarios, 46/100 confidence scenarios, and 79/80 mismatch
  scenarios recorded errors after the 429 retries. The apparent threshold
  failures (`bol_accuracy` 0.86, `strict_document_accuracy` 0.12,
  `overall_recall` 0.0, etc.) are error-driven, not evidence of a model or
  rules regression.
- The `$2` cost cap was never reached; quota, not spend, stopped the run.
- **Required fix**: run the full suite with a billed Gemini API key (paid
  tier). The free-tier 500 requests/day cannot complete an `--all` run, which
  needs well over 1,000 model calls. After quota is available, rerun
  **Actions → Eval** on `v2-overhaul` and only then treat the thresholds as
  meaningful.
- **Optional harness hardening** (not done yet): detect a 429 whose retry
  delay is long or per-day, raise a clear quota-exhausted error immediately,
  and avoid three retries per call. No threshold was changed and no test was
  skipped.
