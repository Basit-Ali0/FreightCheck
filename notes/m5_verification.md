# M5 verification

## Status (2026-12-20, V2-M0)

**Live verification is BLOCKED in this environment — no real session id yet.**
The M5 DoD item requiring a real session id, final status, and trajectory
length is **not verified**. Do not treat this file as passing evidence until
the live section below is replaced with real output.

## Blocker evidence

The local stack credentials are configured (values intentionally not printed),
but both external services reject/unreachable:

- **Gemini**: a direct probe through `_raw_gemini_call` returns
  `GeminiAPIError: 403 PERMISSION_DENIED` —
  `Permission denied on the service` (`reason: ACCESS_DENIED`). A real key
  with access to `generativelanguage.googleapis.com` is required.
- **MongoDB**: `get_mongo_session_store().ping()` returns `False`.

Consequently the live test skips before calling the app:

```text
cd backend && uv run pytest tests/integration/test_audit_live_m5.py -m integration -q
SKIPPED [1] tests/integration/test_audit_live_m5.py:63: MongoDB not reachable for live /audit E2E test
1 skipped
```

## Non-live (CI / local without live credentials)

Run from `backend/` using the project environment:

```bash
cd backend && uv run pytest tests -m "not integration" -q
```

Result on 2026-12-20: **197 passed, 2 deselected**, including
`tests/integration/test_api_endpoints.py` (upload, audit, sessions,
trajectory, review-resolution endpoints).

## Live (`/upload` → `/audit` → trajectory poll → session detail)

Requires a real **`GEMINI_API_KEY`** with API access and a reachable
**`MONGODB_URI`** for the local stack.

```bash
cd backend && uv run pytest tests/integration/test_audit_live_m5.py -m integration -v -s
```

When it passes, record here:

- **Date**:
- **Commit**:
- **Session id**:
- **Final status** (`complete` / `awaiting_review`):
- **Trajectory length** (`iteration_count`, `tool_calls`, `planner_decisions`):
- **Elapsed time / tokens**:
- **Notes**:
