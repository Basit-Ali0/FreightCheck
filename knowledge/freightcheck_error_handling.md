# FreightCheck — Error Handling

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)

---

## Purpose

How FreightCheck fails. Every failure point, its error type, how it is retried, whether it stops the audit, what the Operator sees, and what is logged. Read with the LangGraph Flow (node behaviour) and System Design §12 (the summary table this document expands).

### Principles

1. **A session is never lost.** Whatever fails, the session reaches a terminal status and is persisted.
2. **Fail soft where the result is still useful.** A reference lookup that fails still allows an audit. A resolution that cannot be drafted does not fail the audit. A semantic check that cannot run is reported as unverified, not as a pass.
3. **Fail closed where safety is at stake.** A policy violation (real data to a training provider), a scope failure, or an unexpected ERP write path stops the operation.
4. **Every error has a type.** No bare `Exception` is raised or caught for control flow (§1).
5. **Humans get messages, logs get tracebacks.** The UI and API return a plain sentence and a request id; the traceback goes to the server log only.
6. **No silent substitution.** A failing model is never replaced by another provider or model automatically. A failing replay never falls back to a live call.

### What changed from v1

| v1 | v2 |
|---|---|
| `GeminiAPIError` only | `LlmProviderError` with a `kind`; `GeminiAPIError` remains as its Gemini subclass |
| `MissingDocumentError` (upload needed three PDFs) | Removed. A missing document is an Exception on the audit |
| `ImageOnlyPDFError` (scans rejected at upload) | Removed. Scans are supported and handled by grounding rules |
| Background task, no leases | Jobs with leases and resumable attempts (§7) |
| Pre-parse only | Packet limits, content-based type checks, idempotency (§11) |
| No ERP, no storage, no webhooks | Connector, object store, webhook, and credential errors (§8–§11) |

---

## 1. Exception Hierarchy

**File**: `backend/src/freightcheck/errors.py`

```
FreightCheckError                       # base; carries `message`, `error_code`, `http_status`
├── IntakeError
│   ├── InvalidFileTypeError            # not a PDF by content            (415)
│   ├── FileTooLargeError               # over MAX_FILE_SIZE_MB           (413)
│   ├── PacketLimitError                # too many files, pages, or total bytes (413)
│   ├── NoValidFilesError               # every file in the request was rejected (422)
│   ├── PDFParseError                   # corrupted, encrypted, unreadable (422)
│   └── IdempotencyConflictError        # same key, different content    (409)
├── SessionError
│   ├── SessionNotFoundError                                              (404)
│   ├── ExceptionNotFoundError                                            (404)
│   ├── ReferenceOrderNotFoundError     # GET /reference-orders/:id        (404)
│   ├── NotFoundError                   # any other missing resource       (404)
│   ├── DuplicateAuditError             # audit already started           (409)
│   └── InvalidStateError               # action not allowed in this status (409)
├── LlmError
│   ├── LlmProviderError                # kind: rate_limited | quota_exhausted | timeout |
│   │   │                               #       server_error | blocked | auth | invalid_request
│   │   └── GeminiAPIError              # the Gemini provider's subclass
│   ├── DataPolicyError                 # real-class data to a training provider
│   ├── ReplayMissError                 # replay mode, no recorded response
│   └── RoleSeparationError             # one model in both generator and evaluated roles
├── AgentError
│   ├── ClassificationError
│   ├── ExtractionError
│   ├── PlannerError
│   ├── SemanticValidationError
│   ├── ResolutionError
│   └── ToolExecutionError
├── RequestValidationError              # malformed request body or parameters (400)
├── RateLimitedError                    # per-credential request limit (429)
├── ConnectorError                      # kind: unreachable | auth | not_found | invalid_response
├── PushError                           # kind: rejected | unreachable | auth | conflict
├── StorageError
│   ├── DatabaseError
│   └── ObjectStoreError
├── JobError
│   └── LeaseLostError                  # another runner took the job
├── WebhookDeliveryError
├── AuthError                           # missing or invalid credential   (401)
└── ScopeError                          # valid credential, wrong scope   (403)
```

Each class sets a stable snake_case `error_code`, its HTTP status where one applies, and a human-readable `message`. The codes used on the wire (the API Contract defines the response envelope) are:

| Class | `error_code` |
|---|---|
| `InvalidFileTypeError` | `invalid_file_type` |
| `FileTooLargeError` | `file_too_large` |
| `PacketLimitError` | `packet_limit_exceeded` |
| `PDFParseError` | `pdf_parse_error` |
| `IdempotencyConflictError` | `idempotency_conflict` |
| `SessionNotFoundError` | `session_not_found` |
| `ExceptionNotFoundError` | `exception_not_found` |
| `ReferenceOrderNotFoundError` | `reference_order_not_found` |
| `NotFoundError` | `not_found` |
| `DuplicateAuditError` | `duplicate_audit` |
| `InvalidStateError` | `invalid_state` |
| `LlmProviderError` (`quota_exhausted`) | `llm_quota_exhausted` |
| `LlmProviderError` (other) | `llm_unavailable` |
| `DataPolicyError` | `data_policy_violation` |
| `AuthError` | `auth_required` |
| `ScopeError` | `insufficient_scope` |
| `DatabaseError` | `service_unavailable` |
| `NoValidFilesError` | `no_valid_files` |
| `RequestValidationError` | `validation_error` |
| `RateLimitedError` | `rate_limited` |
| `ConnectorError` (on a connector route) | `connector_unavailable` |
| `ObjectStoreError` (original not readable) | `original_unavailable` |
| anything else | `internal_error` |

**Rules**:
- Raise the most specific class. Never raise `FreightCheckError` directly.
- Catch specific classes. A broad `except Exception` is allowed only at the five boundaries named in §12 (API handler, job runner, tool dispatcher, webhook sender, retention sweep), where it logs the traceback and converts to a typed error.
- Wrap library exceptions at the boundary: Gemini SDK exceptions become `LlmProviderError`; `pymongo` errors become `DatabaseError`; storage client errors become `ObjectStoreError`; HTTP client errors from the ERP become `ConnectorError` or `PushError`.

---

## 2. Model Calls

### 2.1 The call contract

All model calls go through `LlmClient.call(role, prompt_name, ..., schema, session_ctx)`. The steps, in order:

1. **Data-class policy.** If `session_ctx.data_class == "real"` and the provider for `role` is declared `trains_on_data = true`, raise `DataPolicyError` before anything is sent. Not retried. Not logged with any content.
2. **Role separation.** In an eval run, if the model for `generator` is in the same family as `primary` or `comparison`, raise `RoleSeparationError` at run start (once, not per call).
3. **Mode.** `replay`: serve the recorded response keyed by (provider, model, prompt version, input hash) or raise `ReplayMissError`. `record`: call live, then save. `live`: call live.
4. **Provider call** with the role's timeout and the retry policy in §2.2.
5. **Schema validation** of the response. On failure, corrective turns (`RETRY_SCHEMA_V2`, then `RETRY_STRICT_V2`), at most two.
6. **Usage record** written: provider, model, prompt name and version, tokens, latency, estimated cost, mode.

### 2.2 Retry policy

| Condition (`kind`) | Retry | Detail |
|---|---|---|
| `rate_limited` (per-minute or burst) | Yes, up to `LLM_MAX_RETRIES` (default 2) | Backoff 1 s then 3 s with jitter; honour `Retry-After` up to 10 s |
| `timeout` | Yes, once | Timeout 30 s per call; extraction calls 60 s |
| `server_error` (5xx) | Yes, up to `LLM_MAX_RETRIES` | Backoff 1 s then 3 s |
| `quota_exhausted` (daily or monthly limit) | **No** | Raise immediately. Waiting will not help |
| `blocked` (provider refused or safety-blocked the content) | No | Raise `LlmProviderError(kind="blocked")` |
| `auth`, `invalid_request` | No | Configuration errors; raise |
| Malformed or schema-invalid output | Corrective turns, max 2 | Then raise the mapped agent error (§2.3) |
| `DataPolicyError`, `ReplayMissError` | Never | |

Provider adapters are responsible for classifying each provider's raw error into a `kind`. Free providers signal daily limits differently from per-minute limits; the adapter must tell them apart, because the first is terminal and the second is not.

### 2.3 Mapping an exhausted call to an agent error

| Prompt | Error after exhaustion |
|---|---|
| `page_classifier` | `ClassificationError` |
| `bol_extraction`, `invoice_extraction`, `packing_list_extraction`, `re_extraction` | `ExtractionError` |
| `planner` | `PlannerError` |
| `semantic_entity`, `semantic_description`, `semantic_currency`, `semantic_line_item` | `SemanticValidationError` |
| `resolution` | `ResolutionError` |
| `summary` | none: the deterministic fallback is used (Prompt Templates §8) |
| `baseline_model_only`, `textgen_*` | the caller (eval or builder) handles it |

`LlmProviderError(kind="quota_exhausted")` is not wrapped; it propagates unchanged so callers can tell "out of quota" from "model gave garbage". In a product audit it fails the affected node as below. In the eval harness it stops the run gracefully and marks it `incomplete` (Evaluation Spec §2.17).

### 2.4 No fallback

There is no automatic fallback to a different model or provider, and no fallback from `replay` to `live`. A model that is unavailable is an error to report, because silently changing models changes results and may change where data goes.

---

## 3. Node-Level Behaviour

| Node | Failure | Sets `error`? | Effect |
|---|---|---|---|
| `classify_and_split` | Model fallback fails | No | Affected pages typed `other`, confidence 0.0; review reason `classification_model_failed`; continue |
| | Rules and model both fail, nothing typed | Yes | `ClassificationError`; route to `compile_report`; session `failed` |
| | Unreadable page | No | Page typed `other`; noted in the trajectory |
| `extract_all` | One Document's extraction fails after retries | Yes | `ExtractionError: <doc type>`; partial results from other Documents kept; route to `compile_report` |
| | A confidence below 0.5 | No | `needs_human_review`; continue |
| | A source reference outside the attached pages | No | Dropped; trajectory note |
| `fetch_reference` | Connector unreachable or error | No | Info Exception, trajectory note `connector_error`; continue without a reference |
| | Order not found | No | Info Exception `reference_order_not_found`; continue |
| `plan_validations` | Model failure or malformed output after corrective turns | Yes | `PlannerError`; route through `reflect` to `compile_report`, which runs the floor |
| | Tool name not in the registry | No | Not dispatched; a failed `ToolCall` is recorded |
| `execute_tool` | Tool raises | No | Failed `ToolCall`; loop continues |
| | Semantic tool fails | No | Result `skipped: model_error`; review reason `semantic_check_failed:<check_id>` |
| | The node itself fails | Yes | Route to `compile_report` |
| `reflect` | Cannot fail (pure logic) | | |
| `recommend_resolutions` | Floor raises | Yes | Treated like an `execute_tool` node failure |
| | Draft fails after corrective turn | No | That Exception has no Resolution; trajectory note `resolution_failed`; continue |
| | Embedding or case index fails | No | Draft proceeds with no similar cases |
| | Budget exhausted | No | Drafting skipped; review reason `resolutions_not_drafted` |
| `compile_report` | Summary call fails | No | Deterministic summary |
| | Final write fails | **Re-raise** | Retried (§6); the job attempt fails and is retried (§7) |

`error` is always a string of the form `<ErrorClass>: <message>`. After it is set, every node except `compile_report` returns `{}`.

**Terminal status when `error` is set**: `failed` only if no Document was extracted. If at least one Document was extracted, `compile_report` builds a report from whatever validations exist, sets `needs_human_review`, adds the error to `review_reasons`, and the session ends `awaiting_review`. A partial audit is more useful than none, and the Operator is told it is partial.

---

## 4. Tool-Level Behaviour

Tools never raise into the graph. The dispatcher converts every outcome into a `ToolCall` (Flow §5):

| Situation | `ToolCall.status` | `error` text |
|---|---|---|
| Success | `success` | none |
| Name not in the registry | `error` | `Unregistered tool name: <name>` |
| Arguments fail the tool's schema | `error` | `ToolArgsValidationError: …` |
| A `FreightCheckError` raised inside the tool | `error` | `<ClassName>: <message>` |
| Any other exception | `error` | `UnexpectedToolError: …`; traceback logged |

A failed `ToolCall` is visible to the planner on the next iteration. A semantic tool whose model call failed returns a `skipped` result instead (§3).

**Validation rules are pure functions.** A rule that raises is a bug, not a runtime condition: it is logged with the session id and inputs' field names (never values for real-class sessions), recorded as a failed `ToolCall`, and the check is `skipped` with `rule_error`. A test must exist for every rule asserting it never raises on null, empty, or malformed inputs.

---

## 5. Budget Exhaustion

Hitting a budget is not an error. It ends the planning loop deliberately.

| Budget | Initial default | Env var |
|---|---|---|
| Planner iterations | 10 | `AGENT_MAX_ITERATIONS` |
| Tokens (whole audit) | 80,000 | `AGENT_TOKEN_BUDGET` |
| Wall time (whole audit) | 50,000 ms | `AGENT_TIME_BUDGET_MS` |

When one is hit (checked in `reflect`):

1. The planner loop ends; the graph goes to `recommend_resolutions`.
2. The deterministic floor runs every rule check that has not run. Semantic checks not yet run are `skipped: not_run_budget`.
3. If tokens or time are exhausted, resolution drafting is skipped (review reason `resolutions_not_drafted`).
4. `needs_human_review` is set with reason `budget_exhausted:<iterations|tokens|time>`, unless the planner had already terminated.
5. The report carries a note that the audit ended early; the summary uses the early-termination fallback if the summary call would exceed the budget.
6. The status is `awaiting_review`.

Budgets are operator-controlled settings. Never raise a budget in code to make an audit succeed.

---

## 6. Persistence Errors

| Operation | Failure | Handling |
|---|---|---|
| Intake: create session | MongoDB unavailable | `DatabaseError` → 503 `service_unavailable`. No session exists, so nothing to repair |
| Intake: duplicate `session_id` | Duplicate key | Regenerate the id once; a second failure is `internal_error` |
| Checkpoint write (after each node) | Any failure | **Best-effort.** Log `agent.checkpoint_failed` with session and node, continue. The next checkpoint overwrites. Checkpoints are awaited in order |
| Final write (`compile_report`) | Any failure | Retry 3 times with 0.5 s, 1 s, 2 s backoff. Still failing: log the session id and full state at ERROR, re-raise `DatabaseError`; the job attempt fails and the lease mechanism retries the final node |
| Read session | Not found | `SessionNotFoundError` → 404 |
| Read session | `DatabaseError` | 503 |
| `ensure_indexes()` at startup | Failure | Log at ERROR and continue; `/health` reports `degraded`. A missing vector index selects the in-memory case index with a warning |

**Stuck sessions.** A periodic sweep (inside the drain endpoint) finds sessions in `processing` whose job has no activity for three lease periods and either returns the job to the queue (if attempts remain) or marks the session `failed` with `Audit stopped unexpectedly. Please try again.`

---

## 7. Jobs and Leases

| Situation | Handling |
|---|---|
| Runner crashes or the instance is recycled mid-audit | The lease expires; another runner claims the job and resumes from the last checkpoint (Flow §7.4). Counts as one attempt |
| Attempts exhausted (`max_attempts = 2`) | Session `failed`, message `Audit stopped unexpectedly. Please try again.`; error logged |
| Resume needs an original file that is gone | `ObjectStoreError`; the attempt fails; no further attempts (resuming cannot succeed) |
| A runner discovers its lease was taken | Raises `LeaseLostError`; stops at the next node boundary **without** writing a final result; the new owner continues |
| Two runners claim the same job | Prevented by the atomic claim. If it somehow happens, checkpoint writes carry the lease token and the stale writer's write is rejected |
| Drain endpoint called with no due jobs | Returns success with a count of zero |
| Drain endpoint request times out | Claimed jobs keep their leases; they are resumable by the next call |

Job transitions are idempotent: marking `succeeded` or `failed` twice has no further effect.

---

## 8. Object Store and Retention

| Operation | Failure | Handling |
|---|---|---|
| Write original at intake | Any failure | `ObjectStoreError`; that upload is rejected (no session is created for it) |
| Read original for the viewer | Missing or failed | `404 original_unavailable`; the UI shows "original expired" or "original unavailable" and falls back to the cited text |
| Read original for a job resume | Missing | §7 |
| Delete on request (admin) | Failure | Retried once; if it still fails the API returns an error and the audit-log entry is not written; the retention sweep tries again |
| Retention sweep | Per-object failure | Logged, other objects continue, retried at the next sweep; never blocks anything |

Deletion of an original never affects the persisted session data (ADR 0003).

---

## 9. ERP Connector and Push

| Operation | Failure | Handling |
|---|---|---|
| `health()` | Any | Returns `ConnectorHealth(ok=False, detail=…)`; shown on the integrations screen |
| `get_reference_order` | Unreachable, timeout (5 s), invalid response | `ConnectorError`; non-fatal in the audit (§3) |
| `get_reference_order` | Not found | Not an error; `None` |
| `get_reference_order` | Auth failure | `ConnectorError(kind="auth")`; the integrations screen shows the reason; the audit continues without a reference |
| `push_outcome` | Rejected, unreachable, auth, timeout (10 s) | `PushError`; `erp_sync.status = "failed"` with the reason; `erp.push_failed` webhook; the Operator can retry |
| `push_outcome` | Already applied (same idempotency key) | Success with `already_applied = true` |
| Any connector method | Attempt to write a business field | Impossible by construction (the interface has no such method). A contract test asserts it |

A push failure never undoes an approval: the approval stands, the sync state shows `failed`, and the Operator retries. There is no automatic retry loop for pushes.

---

## 10. Webhooks

Delivery never affects an audit.

| Response | Handling |
|---|---|
| `2xx` | `delivered` |
| `408`, `429`, `5xx`, network error, timeout (10 s) | Retry |
| `410` | Mark the subscription inactive; stop |
| Other `4xx` | `failed` after this attempt; not retried (the receiver rejected the payload) |

Retry schedule after the first failure: 1 minute, 5 minutes, 30 minutes, 2 hours, 12 hours; then `failed`. Each attempt is recorded in `webhook_deliveries`. The sender is one of the five permitted broad-`except` boundaries (§1).

---

## 11. Intake, Authentication, and Idempotency

| Condition | Error | Handling |
|---|---|---|
| File not a PDF by content | `InvalidFileTypeError` | That file rejected with the filename; other files kept |
| File over `MAX_FILE_SIZE_MB` | `FileTooLargeError` | That file rejected |
| More than 6 files, 40 pages, or the total-size limit | `PacketLimitError` | The whole packet rejected with the limit named (no session) |
| Encrypted or corrupted PDF | `PDFParseError` | That file rejected |
| All files rejected | — | 4xx with the list of rejections; no session |
| Same `Idempotency-Key`, same content | — | Return the existing session (200) |
| Same `Idempotency-Key`, different content | `IdempotencyConflictError` | 409 |
| Missing or invalid credential | `AuthError` | 401; no detail beyond "authentication required" |
| Valid credential, scope too low | `ScopeError` | 403 naming the required scope |
| Action not allowed in this status (for example approving on a `failed` session) | `InvalidStateError` | 409 |
| `POST /audit` for a session already started | `DuplicateAuditError` | 409 |
| MCP tool errors | — | Returned as MCP tool errors with the same message; never a stack trace |

---

## 12. Logging

Structured JSON in production (human-readable in development), as in v1. Every line carries `session_id` and `job_id` when applicable, plus a `request_id` for API calls.

**Required events**: v1's (`agent.node_started`, `agent.node_completed`, `agent.planner_decision`, `agent.tool_call`, `agent.checkpoint_failed`, `agent.final_write_failed`, `agent.budget_exhausted`, `agent.unhandled_error`, `llm.call`, `llm.retry`, `llm.corrective_turn`) plus: `job.claimed`, `job.lease_renewed`, `job.lease_lost`, `job.resumed`, `job.failed`, `intake.rejected`, `intake.idempotent_hit`, `llm.policy_refusal`, `llm.replay_miss`, `connector.error`, `push.attempted`, `push.failed`, `webhook.attempt`, `retention.swept`, `auth.rejected`, `scope.rejected`, `review.disposition`, `review.approval`, `autoclear.applied`.

**Never log**:
- Secrets: API keys, passwords, signing secrets, connection strings, tokens.
- Document text, extracted values, text spans, party names, or message bodies for any session whose `data_class` is `real`. For these, log field names, ids, counts, and confidence only.
- Prompt or response bodies for `real` sessions. For `synthetic` sessions they may be logged at DEBUG only.
- Tracebacks to clients.

**Broad `except` boundaries** (the only places they are allowed, each logging the traceback and converting to a typed error): the API exception handler, the job runner, the tool dispatcher, the webhook sender, the retention sweep.

---

## 13. User-Facing Messages

The UI and API return these (the API Contract defines the envelope). Messages are plain, state what happened and what to do, and never include internals.

| Situation | Message |
|---|---|
| Invalid file type | `"<filename>" is not a PDF. Please upload PDF files only.` |
| File too large | `"<filename>" is larger than <N> MB.` |
| Packet limits | `This packet has <what>, over the limit of <limit>. Please split it and try again.` |
| Unreadable PDF | `"<filename>" could not be read. It may be corrupted or password-protected.` |
| Model usage limit | `The AI service's usage limit has been reached. Please try again later.` |
| Model unavailable | `The AI service is temporarily unavailable. Please try again in a few minutes.` |
| Data policy | `This session contains real documents and the configured AI provider is not approved for them. No data was sent.` |
| Session not found | `That shipment could not be found.` |
| Audit already started | `This shipment has already been audited. Re-run it from the shipment page.` |
| Invalid state | `That action isn't available while the shipment is <status>.` |
| Audit failed | `The audit could not be completed: <short reason>. Your documents were kept; you can retry.` |
| Audit stopped | `The audit stopped unexpectedly. Please try again.` |
| Early termination | `The audit stopped early to stay within its limits. Rule checks ran in full; some checks need review.` |
| Reference order not found | `No matching order was found in the ERP, so documents were checked against each other only.` |
| ERP unreachable | `The ERP could not be reached, so the order check was skipped.` |
| Push failed | `The note could not be added to the ERP: <reason>. You can retry.` |
| Original expired | `The original file has expired. The cited text is shown instead.` |
| Authentication | `Authentication is required.` |
| Scope | `This action needs "<scope>" access.` |
| Service unavailable | `The service is temporarily unavailable. Please try again shortly.` |
| Anything else | `Something went wrong. Reference <request_id>.` |

---

## 14. What Not To Do

- Do not catch exceptions to hide them. If a failure is swallowed, it must be logged and, where it affects results, recorded in the trajectory or review reasons.
- Do not raise generic exceptions or return `None` as an error signal. Use the hierarchy.
- Do not retry non-retryable conditions (`quota_exhausted`, `blocked`, policy and scope errors).
- Do not substitute another model, or a live call for a missing replay.
- Do not mark a failed check as a pass. A check that could not run is `skipped`, and the report says so.
- Do not let a webhook, a push, a resolution draft, or a retention sweep fail an audit.
- Do not write a final session state from a runner that has lost its lease.
- Do not include stack traces, prompts, document text, or internal paths in any client-visible message.
- Do not log document content for real-class sessions.
- Do not raise a budget, a timeout, or a retry count to make a test pass. Fix the cause.
