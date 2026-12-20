# M5 verification

## Status (2026-12-21, V2-M0)

**Live verification PASSED on commit `e089917`.** The real
`/upload` → `/audit` → trajectory polling → `/sessions/:id` flow completed
against the local stack with MongoDB Atlas and live Gemini
(`gemini-3.5-flash-lite`). The M5 DoD evidence (real session id, final status,
trajectory length) is recorded below.

## Passing live run (2026-12-21; UTC 2026-12-20)

- **Command**: `cd backend && uv run pytest tests -m integration -v`
- **Result**: **2 passed, 197 deselected in 43.23s**
  - `tests/integration/test_audit_live_m5.py::test_live_upload_audit_poll_session_within_30s` — PASSED
  - `tests/integration/test_gemini_live.py::test_call_gemini_reports_nonzero_tokens` — PASSED
- **Commit**: `e089917` (`fix: use available gemini-3.5-flash-lite model default`)
- **Model / DB**: `gemini-3.5-flash-lite` (live Gemini); Atlas
  `cluster0.sppdn9l.mongodb.net`, database `freightcheck`
- **Session id**: `d8d535fd-9198-4afd-a4fe-dada98706aba`
- **Final status**: `awaiting_review` (accepted terminal status; the minimal
  synthetic PDFs trigger `needs_human_review=true` with 4 exceptions and 40
  review reasons)
- **Trajectory length**: `iteration_count=3`, `tool_calls=14`,
  `planner_decisions=3`
- **Tokens used**: `14363`
- **Elapsed**: `36723 ms` agent-recorded (about 36.9 s wall from upload to
  completion)
- **Created / completed (UTC)**: `2026-12-20T18:34:26.690744Z` /
  `2026-12-20T18:35:03.593710Z`
- **Error stored on session**: `None`
- **API flow verified**: `POST /upload` → 200, `POST /audit` → 201,
  `GET /sessions/:id/trajectory` polled to terminal `awaiting_review`,
  `GET /sessions/:id` → 200 with matching session id/status and trajectory
  fields.

No live test was skipped and no threshold or assertion was changed. The test
function keeps its baseline name `...within_30s`; its existing assertion
deadline is 90 s (unchanged in V2-M0), and the observed agent run took 36.7 s.

## Earlier non-passing attempts (resolved)

These sessions remain in Atlas as history and are **not** passing evidence:

| Session id | Final status | Cause |
|---|---|---|
| `d94fca2d-120a-4b26-bded-819b9f4fc900` | `failed` | Old `GEMINI_API_KEY` returned `403 PERMISSION_DENIED` (`Permission denied on the service` on `generativelanguage.googleapis.com`) in `extract_all`. Trajectory was empty (`iteration_count=0`, `tool_calls=0`, `planner_decisions=0`, `tokens_used=0`). |
| `7e23dfa8-df8e-4f8a-8c30-9e02258d88a9` | `failed` | `gemini-2.5-flash` returned `404 NOT_FOUND` (“no longer available to new users”). This was the same failure seen in GitHub Eval run `50662834830`. |
| `311e7306-961d-46cc-ab94-d3f5dcd6d5b8` | `failed` | Same `404 NOT_FOUND` for `gemini-2.5-flash` before the model default fix. |
| `dff616c3-77fb-4aab-9327-567acba4ce11` | `awaiting_review` | Passing run on 2026-12-20 with `gemini-3.5-flash-lite` via a temporary environment override, before the default was committed. |
| `2f30931e-50fd-48d1-8f15-af44f517e106` | `awaiting_review` | Passing run on 2026-12-20 with the default fix in the working tree, before commit `e089917`. |

## Non-live (CI / local without live credentials)

Run from `backend/` using the project environment:

```bash
cd backend && uv run pytest tests -m "not integration" -q
```

Result on 2026-12-21: **197 passed, 2 deselected**, including
`tests/integration/test_api_endpoints.py` (upload, audit, sessions,
trajectory, review-resolution endpoints). Mocked eval smoke
(`uv run pytest tests/eval/test_suite_smoke_mocked.py -q`): **1 passed**.

## Live (`/upload` → `/audit` → trajectory poll → session detail)

Requires a real `GEMINI_API_KEY` with API access and a reachable
`MONGODB_URI` for the local stack.

```bash
cd backend && uv run pytest tests -m integration -v
```

When it passes, record here:

- **Date**: 2026-12-21 (UTC 2026-12-20)
- **Commit**: `e089917`
- **Session id**: `d8d535fd-9198-4afd-a4fe-dada98706aba`
- **Final status**: `awaiting_review`
- **Trajectory length**: `iteration_count=3`, `tool_calls=14`,
  `planner_decisions=3`
- **Elapsed time / tokens**: `36723 ms` / `14363` tokens
- **Notes**: Live Gemini call also passed
  (`test_call_gemini_reports_nonzero_tokens`) in the same run.
