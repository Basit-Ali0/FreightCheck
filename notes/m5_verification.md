# M5 verification

## Status (2026-12-20, V2-M0)

**Live verification is BLOCKED at the model step — a real session exists, but
it ended `failed` with an empty trajectory.** MongoDB is now reachable and the
live test got past its skip guards; the configured Gemini key still returns
`403 PERMISSION_DENIED`, so the M5 DoD (real session id, final status,
trajectory length) is **not** satisfied. Do not treat this file as passing
evidence.

## Blocker evidence (2026-12-20)

- **MongoDB — resolved**: Atlas cluster `cluster0.sppdn9l.mongodb.net`,
  database `freightcheck`, user `freightcheck`. Connectivity check:

  ```text
  PING_OK 1
  ```

  The live test ran (no skip) and persisted a real session in
  `audit_sessions`.

- **Gemini — still blocked**: the configured key returns:

  ```text
  GeminiAPIError: 403 PERMISSION_DENIED
  {'error': {'code': 403, 'message': 'Permission denied on the service.',
   'status': 'PERMISSION_DENIED', ... 'reason': 'ACCESS_DENIED',
   ... 'service': 'generativelanguage.googleapis.com'}}
  ```

  A valid Gemini API key with access to `generativelanguage.googleapis.com`
  is required.

## Live attempt (not passing evidence)

Ran on 2026-12-20 from commit `188f1fd` with
`cd backend && uv run pytest tests/integration/test_audit_live_m5.py -m integration -v -s`.

- **Result**: FAILED —
  `AssertionError: Live audit ended with status='failed'; expected complete or awaiting_review`
- **Session id**: `d94fca2d-120a-4b26-bded-819b9f4fc900`
- **Final status**: `failed`
- **Trajectory length**: `iteration_count=0`, `tool_calls=0`,
  `planner_decisions=0`
- **Tokens used**: `0`
- **Elapsed**: `0 ms` recorded by the agent (`created_at` 18:08:06.702Z →
  `completed_at` 18:08:09.814Z, ~3.1 s wall)
- **Error stored on session**: `Agent crashed unexpectedly. Check server logs.`
  (root cause in the server log: the Gemini 403 above)
- **What completed**: `POST /upload` → 200, `POST /audit` → 201,
  `GET /sessions/:id/trajectory` → 200 with `status=failed`. Failure occurred
  in `extract_all`, before any tool calls or planner decisions.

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
