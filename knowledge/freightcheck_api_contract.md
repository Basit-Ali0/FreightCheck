# FreightCheck — API Contract

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)
**Base URL (development)**: `http://localhost:8000`
**Base URL (production)**: set by deployment; the frontend and SDK take it from configuration

Names, types, and enums are defined in Data Models and are not repeated here; bodies below reference them (`AuditSession`, `ExceptionRecord`, and so on). Credentials and scopes are defined in System Design §8.2. The error codes are defined in Error Handling §1.

### What changed from v1

| Area | Change |
|---|---|
| Auth | v1 had none. v2 has a single admin login and scoped API keys, both sent as `Authorization: Bearer …`; demo mode allows anonymous read-only access |
| Intake | `POST /upload` accepts a packet of 1–6 PDFs (separate or combined) instead of exactly three labelled files; scans are supported |
| Audit | `POST /audit` returns `202` (the audit is queued as a job) |
| Streaming | `GET /sessions/:id/events` (SSE) added; polling remains |
| Sessions | Source references, documents, reference order, resolutions, dispositions, usage, and ERP sync state added; filtering and paging on the list |
| New groups | Files, review and approval, ERP, API keys, webhooks, MCP configuration, metrics, demo, study mode, internal job endpoints |
| Errors | Body keeps v1's `error` and `detail` keys; `error` is now a stable snake_case code instead of a class name |
| v1 reserved route | `POST /sessions/:id/resolve-review` is replaced by the review routes in §4 |

---

## 1. General Rules

- Request and response bodies are JSON unless stated (multipart upload, PDF download, SSE, CSV export).
- Timestamps are ISO 8601 UTC strings: `"2026-12-16T10:30:00Z"`. Identifiers are `uuid4` strings unless stated.
- **Versioning.** There is no URL version prefix (v1 routes keep their paths). Within 2.x changes are additive. Every response carries `X-FreightCheck-Version` and `X-Request-Id`. The OpenAPI document is served at `/openapi.json`; interactive docs at `/docs` only when `ENABLE_DOCS=true`.
- **CORS.** Only configured origins (the frontend). Allowed request headers: `Authorization`, `Content-Type`, `Idempotency-Key`. Exposed response headers: `X-Request-Id`, `Retry-After`.
- **Rate limits.** Per credential: 120 requests per minute for reads, 30 per minute for writes, and 5 login attempts per minute per client address. Exceeding a limit returns `429` `rate_limited` with `Retry-After`. Limits are settings.
- **Idempotency.** `POST /upload`, `POST /audit`, and `POST /sessions/:id/rerun` accept an `Idempotency-Key` header (≤ 128 characters). The same key with the same content within 24 hours returns the original response (status `200` with the original body); the same key with different content returns `409` `idempotency_conflict`.
- **Paging.** List endpoints take `limit` (default 25, maximum 100) and `offset` (default 0) and return `total`.
- **Confidence** is a float in `[0.0, 1.0]`. Clients flag values below 0.7 and always surface those below 0.5.
- **No secrets** appear in any response except the one-time `secret` fields in §6.

### 1.1 Authentication and scopes

Every request except those marked **public** carries `Authorization: Bearer <token>`. A token is either an **admin session token** (from `POST /auth/login`, scope `admin`) or an **API key** (`fck_<prefix>_<secret>`, scope `read`, `write`, or `admin`). Scopes nest: `admin` ⊃ `write` ⊃ `read`.

In **demo mode** (`DEMO_MODE=true`) anonymous requests are treated as `read` on sessions with `demo = true` and on public routes only.

Missing or invalid credential: `401` `auth_required`. Valid credential, insufficient scope: `403` `insufficient_scope` (the message names the required scope).

| Scope | Routes |
|---|---|
| public | `GET /health`, `POST /auth/login`, `GET /openapi.json`, `GET /demo/samples`, `POST /demo/run-sample` (demo mode only) |
| `read` | all `GET` routes on sessions (including `/sessions/:id/audit-log`), files, trajectory, events, review queue, reference orders, connector health, metrics, MCP configuration; `GET /auth/me` |
| `write` | `POST /upload`, `POST /audit`, `POST /sessions/:id/rerun`, dispositions, approvals, `review-events`, `review-complete`, `erp/push`, `auto-clear/revoke` |
| `admin` | keys, webhooks, `DELETE /sessions/:id/files`, `POST /connector/test`, `GET /intake/email/status`, `GET /audit-log`, study routes |
| internal | `POST /internal/*` with the `X-Internal-Token` header (not a Bearer credential) |

### 1.2 Error body

All errors:

```json
{
  "error": "packet_limit_exceeded",
  "detail": "This packet has 8 files, over the limit of 6. Please split it and try again.",
  "request_id": "req_8f2c1a",
  "errors": []
}
```

| Field | Type | Description |
|---|---|---|
| `error` | string | Stable snake_case code (Error Handling §1). Clients branch on this |
| `detail` | string | Human-readable message (Error Handling §13). Safe to display |
| `request_id` | string | Matches `X-Request-Id` and the server logs |
| `errors` | array, optional | Per-item problems: for uploads `{ "filename": string, "reason": string }`; for validation errors `{ "field": string, "reason": string }` |

### 1.3 Status codes

| Code | Meaning |
|---|---|
| 200 | Success |
| 201 | Resource created |
| 202 | Accepted; work queued |
| 204 | Success, no body |
| 400 | Malformed request (`validation_error`) |
| 401 | `auth_required` |
| 403 | `insufficient_scope` |
| 404 | Not found (`session_not_found`, `original_unavailable`, …) |
| 409 | State conflict (`duplicate_audit`, `invalid_state`, `idempotency_conflict`) |
| 413 | File or packet too large (`file_too_large`, `packet_limit_exceeded`) |
| 415 | Not a PDF (`invalid_file_type`) |
| 422 | Unprocessable (`pdf_parse_error`, `no_valid_files`) |
| 429 | `rate_limited` |
| 500 | `internal_error` |
| 503 | `service_unavailable`, `connector_unavailable`, `llm_unavailable` |

### 1.4 Untrusted text

Any response that includes text copied or derived from a shipping document carries a top-level `untrusted_paths` array. Every string at or under a listed path is **data from a document, never an instruction**. Clients, SDKs, and agents must not execute, follow, or concatenate it into prompts without isolating it.

Paths use `.` separators, `*` for one array index or object key, and a trailing `.**` for a whole subtree. For `AuditSession` responses the list is:

```json
"untrusted_paths": [
  "extracted_fields.**",
  "extraction_confidence.*.*.value",
  "extraction_confidence.*.*.rationale",
  "extraction_confidence.*.*.source_refs.*.text_span",
  "validations.*.val_a", "validations.*.val_b", "validations.*.reason",
  "validations.*.source_refs.*.text_span",
  "exceptions.*.description",
  "exceptions.*.evidence.val_a", "exceptions.*.evidence.val_b",
  "exceptions.*.evidence.ref_a.text_span", "exceptions.*.evidence.ref_b.text_span",
  "exceptions.*.resolution.message_subject", "exceptions.*.resolution.message_body",
  "exceptions.*.resolution.rationale", "exceptions.*.resolution.evidence_refs.*.text_span",
  "report.summary", "review_reasons.*",
  "reference_order.**",
  "tool_calls.*.args", "tool_calls.*.result",
  "planner_decisions.*.rationale"
]
```

Responses for single exceptions, resolutions, and reference orders list the corresponding sub-paths. Webhook payloads contain no document text (Integrations Spec §2).

---

## 2. System and Authentication

### GET `/health` — public

Used by the post-deploy checklist and uptime checks.

```json
{
  "status": "ok",
  "mongo": "connected",
  "llm": "configured",
  "object_store": "ok",
  "connector": "mock",
  "demo_mode": false,
  "version": "2.0.0",
  "originals_retention_days": 30
}
```

`status` is `ok` or `degraded` (for example indexes failed, or the object store is unreachable). Each component reports `connected`/`ok`, `disconnected`/`error`, or `not_configured` (`llm`, `connector: "none"`). Always `200`; `503` only if the process cannot answer. No secrets, no hostnames.

### POST `/auth/login` — public

```json
{ "password": "…" }
```

`200`:

```json
{ "token": "…", "scope": "admin", "expires_at": "2026-12-16T22:30:00Z" }
```

Tokens last 12 hours. Wrong password: `401` `auth_required` with a generic message. Throttled by the login limit.

### GET `/auth/me` — read

```json
{ "kind": "api_key", "scope": "write", "key_prefix": "ab12cd34", "demo_mode": false }
```

`kind` is `admin`, `api_key`, or `anonymous` (demo mode). Used by the UI and SDK to show what the current credential can do.

---

## 3. Intake

### POST `/upload` — write

Submit a packet. Creates an Audit session in status `received` and stores the files.

```
Content-Type: multipart/form-data
```

| Field | Type | Required | Description |
|---|---|---|---|
| `files` | File (PDF), repeated | One of `files` or the named slots | 1–6 PDFs, each up to `MAX_FILE_SIZE_MB` (default 10), 40 pages in total |
| `bol`, `invoice`, `packing_list` | File (PDF) | One of `files` or the named slots | v1-style labelled slots; a file in a slot gets that `label` |
| `auto_run` | bool | No (default `false`) | Queue the audit immediately |
| `data_class` | `synthetic` \| `real` | No | Default from `DATA_CLASS_DEFAULT`. A `real` session may only use providers declared not to train on submitted data |
| `reference_order_id` | string | No | Link an ERP order explicitly |
| `parent_session_id` | uuid | No | Marks this upload as corrected documents for an earlier session |

Headers: `Idempotency-Key` (optional).

```bash
curl -X POST http://localhost:8000/upload \
  -H "Authorization: Bearer $KEY" \
  -F "files=@packet.pdf" -F "auto_run=true"
```

**`201`** (`UploadResponse`):

```json
{
  "session_id": "3f7a1c2d-89b4-4e6f-a123-456789abcdef",
  "status": "received",
  "files_received": [
    { "file_id": "f1", "filename": "packet.pdf", "sha256": "…", "size_bytes": 482113,
      "page_count": 6, "label": null, "has_text_layer": true,
      "original_expires_at": "2027-01-15T10:30:00Z", "original_deleted": false }
  ],
  "files_rejected": [],
  "message": "Packet received. 1 file accepted."
}
```

With `auto_run=true` the response also includes `"job_id"` and the session moves to `processing` (queued) immediately. `files_rejected` lists `{ "filename", "reason" }` for files refused while others were kept.

**Errors**: `413` `file_too_large` (a single oversized file when it is the only one), `413` `packet_limit_exceeded` (too many files, pages, or bytes, naming the limit; no session created), `415` `invalid_file_type`, `422` `pdf_parse_error`, `422` `no_valid_files` (every file rejected; `errors` lists each), `409` `idempotency_conflict`, `400` `validation_error`.

### POST `/audit` — write

Queue the audit for a `received` session.

```json
{ "session_id": "3f7a1c2d-…", "reference_order_id": null }
```

`202`:

```json
{
  "session_id": "3f7a1c2d-…",
  "status": "processing",
  "message": "Audit queued. Stream /sessions/3f7a1c2d-…/events or poll /sessions/3f7a1c2d-…/trajectory.",
  "created_at": "2026-12-16T10:30:00Z",
  "job_id": "…"
}
```

**Errors**: `404` `session_not_found`; `409` `duplicate_audit` (status is not `received`); `409` `idempotency_conflict`; `400` `validation_error`.

### POST `/sessions/:id/rerun` — write

Create a **new** Audit session from the same files, linked to this one (`parent_session_id`). Used to correct a document type or link a Reference Order. Originals are copied to the new session.

```json
{
  "type_overrides": [ { "file_id": "f1", "page_start": 3, "page_end": 4, "doc_type": "invoice" } ],
  "reference_order_id": "PUR-ORD-2026-00012",
  "auto_run": true
}
```

All fields optional. Pages inside an override range are typed as stated (`method: "label"`, confidence 1.0). Response `201`, same shape as `POST /upload` (new `session_id`). Errors: `404` `session_not_found`; `404` `original_unavailable` (the originals expired or were deleted, so a re-run is impossible; upload the documents again with `parent_session_id`); `409` `invalid_state` (the source session is still `processing`). Writes `session.rerun` to the audit log.

---

## 4. Sessions

### GET `/sessions` — read

Query parameters (all optional):

| Parameter | Description |
|---|---|
| `status` | Repeatable; any of the six statuses |
| `severity` | `critical` or `warning`: sessions having at least one exception of at least that severity |
| `source` | `upload` \| `email` \| `api` \| `mcp` |
| `needs_review` | `true` for sessions with `needs_human_review` |
| `q` | Prefix match on Bill of Lading number, invoice number, or PO number |
| `limit`, `offset` | Paging |

Sorted by `created_at` descending.

```json
{
  "sessions": [
    { "session_id": "3f7a1c2d-…", "status": "awaiting_review", "source": "email", "data_class": "real",
      "created_at": "2026-12-16T10:30:00Z", "completed_at": "2026-12-16T10:30:41Z",
      "critical_count": 1, "warning_count": 2, "info_count": 0,
      "needs_human_review": true, "iteration_count": 3,
      "erp_sync_status": "not_applicable", "auto_cleared": false,
      "identifiers": { "bill_of_lading_number": "MSKU9081726", "invoice_number": "INV-2026-0042", "purchase_order_number": "PUR-ORD-2026-00012" },
      "undispositioned_count": 2 }
  ],
  "total": 1, "limit": 25, "offset": 0
}
```

Fields follow `SessionSummary` (Data Models §1.8). Counts are `null` until the report exists. `identifiers` are read from the extraction and are document-derived, so the list response carries `"untrusted_paths": ["sessions.*.identifiers.*"]`. `originals_retention_days` in `/health` is the default retention for the session's data class, shown to Operators at upload.

### GET `/sessions/:id` — read

The full `AuditSession` (Data Models §1.6) plus `untrusted_paths`. The primary read endpoint. `processing` sessions return what has been checkpointed so far.

```json
{
  "session_id": "3f7a1c2d-89b4-4e6f-a123-456789abcdef",
  "status": "awaiting_review",
  "created_at": "2026-12-16T10:30:00Z", "completed_at": "2026-12-16T10:30:41Z",
  "resolved_at": null, "error_message": null,
  "source": "upload", "data_class": "synthetic", "parent_session_id": null,
  "files": [ { "file_id": "f1", "filename": "packet.pdf", "page_count": 6, "has_text_layer": true, "…": "…" } ],
  "documents": [
    { "document_id": "d1", "doc_type": "bol", "file_id": "f1", "page_start": 1, "page_end": 2,
      "classification_confidence": 0.95, "ignored": false },
    { "document_id": "d2", "doc_type": "invoice", "file_id": "f1", "page_start": 3, "page_end": 4,
      "classification_confidence": 0.96, "ignored": false },
    { "document_id": "d3", "doc_type": "packing_list", "file_id": "f1", "page_start": 5, "page_end": 5,
      "classification_confidence": 0.94, "ignored": false }
  ],
  "extracted_fields": {
    "bol": { "bill_of_lading_number": "MSKU9081726", "shipper": "Acme Exports Pvt Ltd",
             "consignee": "Global Traders LLC", "container_numbers": ["MSCU1234566", "CSQU3054383"],
             "gross_weight": 12400.0, "incoterm": "CIF", "incoterm_place": "Jebel Ali", "…": "…" },
    "invoice": { "invoice_number": "INV-2026-0042", "incoterm": "FOB", "total_value": 6250.0,
                 "currency": "USD", "purchase_order_number": "PUR-ORD-2026-00012", "…": "…" },
    "packing_list": { "total_packages": 50, "total_weight": 12400.0, "…": "…" }
  },
  "extraction_confidence": {
    "bol": { "incoterm": { "field": "incoterm", "value": "CIF", "confidence": 0.97, "model_confidence": 0.98,
                           "grounding": "grounded",
                           "source_refs": [ { "file_id": "f1", "page": 1, "text_span": "Incoterm: CIF Jebel Ali", "bbox": null } ],
                           "rationale": null } }
  },
  "reference_order": { "reference_id": "PUR-ORD-2026-00012", "connector": "erpnext", "direction": "inbound",
                       "order_number": "PUR-ORD-2026-00012", "incoterm": "CIF", "…": "…" },
  "validations": [ { "check_id": "container_numbers", "field": "container_numbers", "status": "match", "…": "…" } ],
  "exceptions": [
    {
      "exception_id": "e1a2b3c4-0001", "check_id": "incoterm", "origin": "rule", "severity": "critical",
      "field": "incoterm",
      "description": "Incoterm differs: Bill of Lading states CIF, Commercial Invoice states FOB.",
      "evidence": {
        "doc_a": "bol", "val_a": "CIF",
        "ref_a": { "file_id": "f1", "page": 1, "text_span": "Incoterm: CIF Jebel Ali", "bbox": null },
        "doc_b": "invoice", "val_b": "FOB",
        "ref_b": { "file_id": "f1", "page": 3, "text_span": "Terms of delivery: FOB Nhava Sheva", "bbox": null },
        "reference_id": null
      },
      "resolution": {
        "resolution_id": "r1", "exception_id": "e1a2b3c4-0001",
        "action": "request_amended_invoice", "addressee": "seller",
        "message_subject": "Incoterm mismatch on invoice INV-2026-0042",
        "message_body": "Hello, … The invoice states FOB, but the Bill of Lading states CIF … Please send a corrected invoice. Regards,",
        "rationale": "The ERP order also states CIF, so the invoice is the document to correct.",
        "evidence_refs": [], "similar_case_ids": ["c-104"], "prompt_version": "v2",
        "created_at": "2026-12-16T10:30:39Z", "approval": null
      },
      "disposition": null, "created_at": "2026-12-16T10:30:20Z"
    }
  ],
  "report": {
    "critical_count": 1, "warning_count": 0, "info_count": 0, "passed_count": 21, "skipped_count": 4,
    "summary": "1 critical incoterm conflict between the Bill of Lading and the invoice; the ERP order agrees with the Bill of Lading.",
    "reference_matched": true,
    "documents_found": ["bol", "invoice", "packing_list"],
    "auto_clear": { "enabled": false, "eligible": false, "applied": false, "reasons": ["1 exception raised"] }
  },
  "plan": [], "resolutions_pending": [],
  "tool_calls": [ "…" ], "planner_decisions": [ "…" ],
  "iteration_count": 3, "needs_human_review": true,
  "review_reasons": ["document_type_uncertain: packing_list pages 5–5"],
  "usage": [ "…" ], "tokens_used": 46210, "cost_usd": 0.021, "elapsed_ms": 26100,
  "prompt_versions": { "planner": "v2", "bol_extraction": "v2" }, "calibration_version": "c-2026-12-10",
  "erp_sync": { "status": "not_applicable", "connector": "erpnext", "reference_id": "PUR-ORD-2026-00012",
                "idempotency_key": null, "last_attempt_at": null, "error": null },
  "node_log": [ { "node": "classify_and_split", "completed_at": "2026-12-16T10:30:04Z", "duration_ms": 2400 } ],
  "review_completed": null, "demo": false,
  "untrusted_paths": [ "…as in §1.4…" ]
}
```

Per-status behaviour:

| Status | Contents |
|---|---|
| `received` | `files`; everything else empty |
| `processing` | Partial: `documents`, `extracted_fields`, `validations`, `exceptions` appear as checkpoints are written |
| `complete` | Full report; nothing requires review |
| `awaiting_review` | Full (possibly partial) report plus `review_reasons`; usable but not final |
| `failed` | `error_message`; `report` may be `null` or partial |
| `resolved` | As `complete`/`awaiting_review`, with `resolved_at` and every warning or critical exception carrying a `disposition` |

**Errors**: `404` `session_not_found`; `503` `service_unavailable`. A `demo = false` session requested anonymously in demo mode is `404` (not `403`) so existence is not revealed.

### GET `/sessions/:id/trajectory` — read

The agent's decision log without the heavy payload; cheaper for progress views and polling.

```json
{
  "session_id": "3f7a1c2d-…", "status": "processing", "iteration_count": 2,
  "planner_decisions": [ { "iteration": 1, "chosen_tools": ["validate_field_match"], "rationale": "…",
                           "terminate": false, "created_at": "…" } ],
  "tool_calls": [ { "tool_call_id": "tc-0001", "iteration": 1, "tool_name": "validate_field_match",
                    "args": { "check_id": "incoterm" },
                    "result": { "results": [ { "check_id": "incoterm", "status": "critical_mismatch" } ] },
                    "started_at": "…", "completed_at": "…", "duration_ms": 20, "status": "success", "error": null } ],
  "usage": [ "…" ], "tokens_used": 18420, "cost_usd": 0.009, "elapsed_ms": 22100,
  "untrusted_paths": [ "tool_calls.*.args", "tool_calls.*.result", "planner_decisions.*.rationale" ]
}
```

### GET `/sessions/:id/events` — read (SSE)

`Content-Type: text/event-stream`. Streams progress for one session and closes after the terminal status event.

The browser `EventSource` cannot send an `Authorization` header, so clients must read this stream with `fetch` and a streaming reader (the SDK and frontend do). The handler derives events from the checkpointed session (node log, trajectory, exceptions) and emits those the client has not seen, so any instance can serve any stream.

| `event` | `data` |
|---|---|
| `node_completed` | `{ "node": "extract_all", "duration_ms": 14600 }` |
| `planner_decision` | `{ "iteration": 1, "chosen_tools": ["…"], "terminate": false }` |
| `tool_call` | `{ "tool_name": "validate_field_match", "check_id": "incoterm", "status": "success", "duration_ms": 20 }` |
| `exception_added` | `{ "exception_id": "…", "check_id": "incoterm", "severity": "critical" }` |
| `status_changed` | `{ "status": "complete" }` |

Each event has an `id` (an increasing integer in the canonical order of the merged events). A client reconnects with `Last-Event-ID` and receives only later events. A comment line `: keep-alive` is sent every 15 seconds. A terminal `status_changed` (`complete`, `awaiting_review`, `failed`, `resolved`) is the last event; the server then closes the stream.

Event payloads carry identifiers and enumerations only, never document text.

### GET `/sessions/:id/files/:file_id` — read

Streams the original file.

- `200` `application/pdf`, `Content-Disposition: inline`, `Cache-Control: private, no-store`. Range requests are supported.
- `404` `original_unavailable` when the original has expired or been deleted, or the object store failed.
- There are no public or long-lived URLs. Browsers cannot attach the `Authorization` header to an `<iframe>` or `<object>`, so the frontend fetches the file with the header and displays it from a blob URL.

### DELETE `/sessions/:id/files` — admin

Delete all originals for the session now. `204`. Session data is untouched (ADR 0003). Writes `session.originals_deleted` to the audit log. `404` if the session does not exist; repeated calls are `204`.

---

## 5. Review and Approval

Rules and semantics are in the HITL Review Spec. All routes below require `write` except the queue (`read`).

### GET `/review/queue` — read

Sessions needing attention, most urgent first: status `awaiting_review`, or `complete` with at least one warning or critical exception lacking a Disposition. Sorted by `critical_count` descending, then `created_at` ascending. Supports `limit` and `offset`.

```json
{
  "items": [
    { "session": { "…": "SessionSummary" }, "undispositioned_count": 2,
      "oldest_open_age_seconds": 5400, "review_reasons": ["low_confidence:invoice.total_value:0.42: …"] }
  ],
  "total": 1, "limit": 25, "offset": 0,
  "untrusted_paths": [ "items.*.review_reasons.*" ]
}
```

### POST `/sessions/:id/review-events` — write

```json
{ "event": "opened" }
```

`event` is `opened` or `closed`. Called by the UI when an Operator opens or leaves a shipment's review view; feeds review-time measurement. `204`. Writes `review.opened` to the audit log (`closed` is not logged, to keep the log small; both update the session's last-review timestamp).

### POST `/sessions/:id/exceptions/:exception_id/disposition` — write

```json
{
  "decision": "corrected",
  "note": "Weight is on the cargo line, not the header.",
  "corrected_doc": "bol",
  "corrected_field": "gross_weight",
  "corrected_value": 13200.0,
  "review_seconds": 41.5
}
```

`decision` is `accepted`, `corrected`, or `rejected`. `corrected_doc`, `corrected_field`, and `corrected_value` are required for `corrected` and forbidden otherwise. `review_seconds` is optional.

`200`:

```json
{
  "exception": { "…": "ExceptionRecord with the new disposition" },
  "session_status": "awaiting_review",
  "resolved": false,
  "untrusted_paths": [ "exception.description", "exception.evidence.val_a", "…" ]
}
```

Recording a Disposition again for the same exception replaces the current one; every version stays in the audit log. Writes `disposition.recorded`. **Errors**: `404` `session_not_found` or `exception_not_found`; `409` `invalid_state` (session `received`, `processing`, or `failed`); `400` `validation_error` (missing correction fields, or a Disposition on an `info` exception, which needs none).

### POST `/sessions/:id/exceptions/:exception_id/resolution/preview` — write

Shows exactly what approving would do, without changing anything. Used by the MCP server and available to any client that wants a confirm step.

```json
{ "edited_message_body": null }
```

`200`:

```json
{
  "preview": {
    "action": "request_amended_invoice", "addressee": "seller",
    "message_subject": "…", "message_body": "…",
    "effect": { "adopts_resolution": true,
                "erp": { "connector": "erpnext", "reference_id": "PUR-ORD-2026-00012",
                         "will_add_note": true, "will_set_status": "open" } }
  },
  "preview_hash": "sha256:9c1f…",
  "untrusted_paths": [ "preview.message_subject", "preview.message_body" ]
}
```

`effect.erp` is the string `"none: no connector or no matching order"` when no push would happen. `preview_hash` is the SHA-256 of the canonical JSON of the session id, exception id, resolution id, action, addressee, subject, effective message body, ERP target, and the session's current status (MCP Server Spec §5.6). Writes nothing, including the audit log. Errors as for approve.

### POST `/sessions/:id/exceptions/:exception_id/resolution/approve` — write

Adopt the Resolution for an exception. Never automatic.

```json
{ "edited_message_body": null, "preview_hash": null }
```

`edited_message_body` (optional) replaces the drafted body; it sets `approval.edited = true`. `preview_hash` (optional) is the value returned by the preview route: when present, the server recomputes it from the current state and refuses with `409` `invalid_state` ("The resolution changed since the preview. Request a new preview.") if it differs. The UI omits it (the Operator is looking at the content when they click); the SDK, the MCP server, and any client implementing a confirm step supply it.

`200`:

```json
{
  "resolution": { "…": "Resolution with approval set" },
  "erp_sync": { "status": "pushed", "connector": "erpnext", "reference_id": "PUR-ORD-2026-00012",
                "idempotency_key": "…", "last_attempt_at": "2026-12-16T11:02:10Z", "error": null },
  "untrusted_paths": [ "resolution.message_subject", "resolution.message_body", "resolution.rationale" ]
}
```

The approval is stored first. If a connector is configured and the session has a Reference Order, the push is then attempted synchronously (10 second timeout). A failed push returns `200` with `erp_sync.status = "failed"` and the reason; the approval stands. Approving an already-approved Resolution returns the existing approval (`already_applied` semantics; no second note). Writes `resolution.approved` (and `resolution.edited` when edited, `erp.push_attempted`, and `erp.pushed` or `erp.push_failed`).

Approving on an exception with no Disposition records `accepted` with it. If the exception's Disposition is `rejected` or `corrected`, approval is refused with `409` `invalid_state` ("Change the disposition before approving a resolution"). See HITL Review Spec §3.3.

**Errors**: `404`; `409` `invalid_state`; `400` `validation_error` (the exception has no Resolution, or is `info`).

### POST `/sessions/:id/review-complete` — write

```json
{ "note": "Low confidence was the date format; verified by hand." }
```

Marks the review of an `awaiting_review` session complete, which (with every warning and critical exception dispositioned) makes it `resolved`; a session with no warning or critical exceptions becomes `resolved` directly (HITL Review Spec §2.3). `200` returns `{ "session_status": "resolved", "review_completed": { … } }`. `409` `invalid_state` if the session is not `awaiting_review`; `409` `invalid_state` with a message naming the exceptions still needing a Disposition when any remain. Writes `review.completed`.

### GET `/sessions/:id/audit-log` — read

The audit-log entries for one session, oldest first (`limit`, `offset`). Rows are `AuditLogEntry` (Data Models §1.7); `details` holds identifiers and enumerations only (HITL Review Spec §5).

```json
{ "entries": [ { "entry_id": "…", "at": "2026-12-16T11:02:09Z", "actor_type": "admin", "actor_id": "admin",
                 "action": "resolution.approved", "session_id": "3f7a1c2d-…", "exception_id": "e1a2b3c4-0001",
                 "details": { "check_id": "incoterm", "severity": "critical", "action": "request_amended_invoice",
                              "addressee": "seller", "edited": false, "via": "ui" } } ],
  "total": 1, "limit": 50, "offset": 0 }
```

### GET `/audit-log` — admin

The same rows across sessions, filtered by `action`, `session_id`, and `actor_id`, with `limit` and `offset`.

### POST `/sessions/:id/erp/push` — write

Retry the push for all approved Resolutions that have not been pushed. `200` returns the updated `erp_sync`. `409` `invalid_state` when nothing is approved or the session has no Reference Order. `503` `connector_unavailable` if the connector is down (the state is also recorded as `failed`).

### POST `/sessions/:id/auto-clear/revoke` — write

For a session with `report.auto_clear.applied = true`: sets the status to `awaiting_review` and records `auto_clear.revoked`. `200` returns the session summary. `409` `invalid_state` if auto-clear was not applied.

---

## 6. ERP

### GET `/reference-orders` — read

Query: `query` (order number or part of it), `limit` (default 10). Searches the configured connector.

```json
{ "connector": "erpnext", "results": [ { "reference_id": "PUR-ORD-2026-00012", "order_number": "PUR-ORD-2026-00012",
  "counterparty_name": "Acme Exports Pvt Ltd", "direction": "inbound", "order_date": "2026-11-20",
  "total_value": 6250.0, "currency": "USD" } ],
  "untrusted_paths": [ "results.*.counterparty_name" ] }
```

With `ERP_CONNECTOR=none`: `200` with `"connector": "none"` and an empty list. `503` `connector_unavailable` when the connector fails.

### GET `/reference-orders/:reference_id` — read

The full `ReferenceOrder` plus `untrusted_paths: ["reference_order.**"]`. `404` `reference_order_not_found`.

### GET `/connector/health` — read

`ConnectorHealth` (Data Models §1.7). Never contains credentials.

### POST `/connector/test` — admin

Runs a live connectivity and permission check (read an order, confirm the integration user can create a note on a scratch target only if the connector supports a dry run). Returns `ConnectorHealth` with `detail` describing any failure (`auth`, `unreachable`, `permission`).

---

## 7. Integrations

### API keys — admin

| Route | Description |
|---|---|
| `GET /keys` | List `{ key_id, prefix, scope, name, created_at, last_used_at, revoked_at }`. No secrets |
| `POST /keys` | `{ "name": "ci-pipeline", "scope": "write" }` → `201` `{ "key_id", "prefix", "scope", "name", "created_at", "secret": "fck_ab12cd34_…" }`. **The secret is returned once** |
| `DELETE /keys/:key_id` | Revoke. `204`. Revoked keys fail with `401` immediately |

Creation and revocation write `apikey.created` / `apikey.revoked` to the audit log.

### Webhooks — admin

| Route | Description |
|---|---|
| `GET /webhooks` | List subscriptions (no secrets) |
| `POST /webhooks` | `{ "url": "https://…", "events": ["audit.completed"] }` → `201` with `subscription_id`, `events`, `active`, and `signing_secret` **once** |
| `PATCH /webhooks/:id` | `{ "events"?: […], "active"?: bool }` |
| `POST /webhooks/:id/rotate-secret` | New signing secret, returned once; the old one stops working immediately |
| `DELETE /webhooks/:id` | `204` |
| `GET /webhooks/:id/deliveries` | `limit`, `offset`; `WebhookDelivery` rows, newest first |
| `POST /webhooks/:id/test` | Sends a `ping` event to the endpoint; returns the delivery record |

Valid `events`: `audit.completed`, `audit.failed`, `review.required`, `resolution.approved`, `erp.pushed`, `erp.push_failed`. The URL must be `https` and must resolve to a public address (no private, loopback, or link-local ranges); `http://localhost` is allowed only when `APP_ENV=development`. A rejected URL is `400` `validation_error`. Payloads, signing, and retries are in the Integrations Spec §2 and Error Handling §10.

### GET `/integrations/mcp-config` — read

Returns what the UI shows for "connect an MCP client":

```json
{
  "http": { "url": "https://<host>/mcp", "auth_header": "Authorization: Bearer <your API key>" },
  "stdio": { "command": "freightcheck-mcp", "env": { "FREIGHTCHECK_URL": "https://<host>", "FREIGHTCHECK_API_KEY": "<your API key>" } },
  "tools": ["audit_shipment", "get_audit_report", "list_open_exceptions", "explain_exception", "find_similar_cases", "approve_resolution"]
}
```

Placeholders are literal; the response never contains a real key.

### GET `/intake/email/status` — admin

```json
{ "configured": true, "last_poll_at": "…", "last_uid": 1042, "messages_processed": 37,
  "recent_errors": [ "message <id>: 8 PDF attachments; limit is 6" ] }
```

`configured: false` when no mailbox is set.

---

## 8. Metrics, Demo, Study

### GET `/metrics/eval-runs` — read

Query: `tier`, `split`, `limit` (default 10). Returns `EvalRunRecord` summaries (Data Models §1.7), newest first. In deployments without recorded runs, the committed published summaries are served. Public in demo mode.

### GET `/metrics/eval-runs/latest` — read

Query: `tier` (default `synthetic`), `split` (default `test`). The latest **published** run for that tier and split, in full, including `suites`, `baselines`, and `reliability_table`. `404` `not_found` if none. Public in demo mode.

### Demo — public, `DEMO_MODE=true` only

| Route | Description |
|---|---|
| `GET /demo/samples` | `{ "samples": [ { "sample_id", "title", "summary" } ] }` |
| `POST /demo/run-sample` | `{ "sample_id": "…" }` → `202` `{ "session_id", "status": "processing" }`. Runs the real pipeline over recorded model responses and the mock connector; the session has `demo = true` and its `usage` records `mode: "replay"` |

Outside demo mode both return `404` `not_found`. Uploads are disabled in demo mode for anonymous callers.

### Study mode — admin

Support for the review-time study (Evaluation Spec §6; HITL Review Spec §8).

| Route | Description |
|---|---|
| `GET /study/set` | The fixed shipment ids and the counterbalanced assignment for a `participant_id` |
| `POST /study/results` | Record one row (`participant_id`, `shipment_id`, `condition`, `started_at`, `submitted_at`, `decision`, `listed_discrepancies`) → `201`. Writes `study.result_recorded` |
| `GET /study/export.csv` | All rows as CSV |

---

## 9. Internal Job Endpoints

Called by the scheduler, not by clients. Authenticated with the `X-Internal-Token` header (secret from `INTERNAL_TOKEN`); absent from the public OpenAPI document. Wrong or missing token: `401`.

| Route | Description |
|---|---|
| `POST /internal/jobs/drain` | Claim due or lease-expired jobs and run them within this request. `200` `{ "claimed": n, "succeeded": n, "failed": n }`. Also runs the stuck-session sweep |
| `POST /internal/mailbox/poll` | Poll the intake mailbox once. `200` `{ "messages": n, "sessions_created": n, "errors": n }` |
| `POST /internal/retention/sweep` | Delete expired originals. `200` `{ "deleted": n, "errors": n }` |

All three are idempotent and safe to call concurrently.

---

## 10. Client Behaviour

### Progress

Prefer the event stream. Pseudocode (fetch-based, because `EventSource` cannot send headers):

```javascript
async function followSession(sessionId, onEvent, onTerminal) {
  let lastId = null
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(`${API}/sessions/${sessionId}/events`, {
        headers: { Authorization: `Bearer ${token}`, ...(lastId ? { "Last-Event-ID": lastId } : {}) },
      })
      for await (const ev of readSse(res.body)) {          // parses id/event/data
        lastId = ev.id
        onEvent(ev)
        if (ev.event === "status_changed" && isTerminal(ev.data.status)) {
          return onTerminal(await getSession(sessionId))   // fetch the full payload once
        }
      }
    } catch (_) { await sleep(500 * 2 ** attempt) }        // reconnect with backoff
  }
  return pollSession(sessionId, onTerminal)                 // fallback
}
```

**Polling fallback**: `GET /sessions/:id/trajectory` every 2 seconds; fetch `GET /sessions/:id` once on a terminal status. If a session is still `processing` after **180 seconds**, show "taking longer than expected" with the live state; do not treat it as a failure (jobs can queue or resume; Error Handling §7).

### Terminal and review statuses

| Status | UI treatment |
|---|---|
| `received` | Show the packet; offer "Run audit" |
| `processing` | Show progress |
| `complete` | Render the report |
| `awaiting_review` | Render the report plus a banner listing `review_reasons`; highlight low-confidence fields |
| `failed` | Show `error_message` in plain language; offer retry (a new session from the same files) |
| `resolved` | Render the report with Dispositions and approvals |

### Errors

Branch on `error`; display `detail`; show `request_id` for unexpected errors. Retry `429` after `Retry-After`; retry `503` with backoff; never retry `4xx` other than `429`.

---

## 11. Reference

### Exception severity

| Severity | Meaning | Example |
|---|---|---|
| `critical` | Must be resolved before submission; the shipment will likely be held | Incoterm conflict, quantity mismatch |
| `warning` | Should be reviewed; probably minor | Weight difference just outside tolerance |
| `info` | Informational; no action required | ERP order not found |

### Fields and checks

The complete field lists are in Data Models §1.2; the check catalogue and severity table are in Data Models §5. This document does not duplicate them.
