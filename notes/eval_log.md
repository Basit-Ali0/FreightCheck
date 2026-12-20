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

### Live evaluation / M5 status

Live model/database runs could not be executed in this environment:
Gemini probe returns `403 PERMISSION_DENIED` (`Permission denied on the
service`), and MongoDB `ping()` returns `False`, so
`tests/integration/test_audit_live_m5.py -m integration` skips with
`MongoDB not reachable for live /audit E2E test`. No live headline numbers
were produced; no thresholds were lowered or skipped. Details are in
`notes/m5_verification.md` and Q-010/Q-011.
