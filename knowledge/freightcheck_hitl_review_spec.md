# FreightCheck — Human-in-the-Loop Review Specification

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16

What happens after the agent finishes: the review queue, Dispositions, Approvals, pushing to the ERP, closing a review, auto-clear, the audit log, review-time measurement, the review-time study, and the export of Operator decisions back into evaluation data.

The graph always runs to completion and persists (System Design §4, §5.7); everything here is an operation on a stored session. Terms are in `CONTEXT.md`. Routes are in the API Contract §5; fields in Data Models §1.5–§1.7; the guarded ERP write is ADR 0002.

### Principles

1. **A person decides.** Nothing is approved, sent, or written to an ERP without an Operator's explicit action. Auto-clear is the one automatic outcome and it never approves anything (§7).
2. **Every action is recorded** in the append-only audit log, with who, when, and what changed, but never with document text.
3. **Decisions are separate from data.** A correction records what the Operator says is right; it never edits the original extraction, so the audit trail stays honest.
4. **Fast triage.** The queue and the controls exist so an Operator can clear a typical shipment in minutes; the measurements in §6 and §8 test whether that is true.
5. **Review feeds evaluation.** Operator decisions become labelled cases (§9), under protections for real data.

---

## 1. Actors and Permissions

FreightCheck is single-tenant. An **actor** is the admin (login) or an API key. `decided_by`, `approved_by`, and audit-log actors are `admin` or `key:<prefix>`.

| Action | Scope |
|---|---|
| View the queue, sessions, audit log for a session | `read` |
| Record `review-events`, Dispositions, preview and approve, `review-complete`, retry a push, revoke auto-clear, re-run | `write` |
| Delete originals, read the global audit log, study routes | `admin` |

There are no per-user roles, assignments, or notifications in v2.

---

## 2. States

### 2.1 Session status and what is allowed

| Action | `received` | `processing` | `complete` | `awaiting_review` | `failed` | `resolved` |
|---|---|---|---|---|---|---|
| Open (`review-events`) | yes | yes | yes | yes | yes | yes |
| Record a Disposition | no | no | yes | yes | no | yes |
| Preview or approve a Resolution | no | no | yes | yes | no | yes |
| Complete the review | no | no | no | yes | no | no |
| Retry a push | no | no | yes | yes | no | yes |
| Revoke auto-clear | no | no | yes (if applied) | no | no | no |
| Re-run | no | no | yes | yes | yes | yes |

A disallowed action is `409` `invalid_state` naming the current status.

### 2.2 Per exception

An exception needs a Disposition only if its severity is `warning` or `critical`. `info` exceptions never need one, and a Disposition on an `info` exception is refused (`validation_error`).

```
(no disposition) ──record──► accepted | corrected | rejected      (replaceable, §3.2)
Resolution:  drafted ──approve──► approved (optionally edited) ──push──► pushed | failed
```

### 2.3 When a session becomes `resolved`

Evaluated **only after an Operator action** on the session (a Disposition, an approval, or review-complete), never by the agent and never merely because a session is clean:

```python
needs = [e for e in session.exceptions if e.severity in ("warning", "critical")]
all_dispositioned = all(e.disposition is not None for e in needs)
review_ok = (not session.needs_human_review) or session.review_completed is not None
if session.status in ("complete", "awaiting_review") and needs and all_dispositioned and review_ok:
    session.status = "resolved"; session.resolved_at = now   # set once
```

Consequences: a clean `complete` session with nothing to decide stays `complete`; an `awaiting_review` session with only low-confidence reasons and no warning or critical exceptions leaves via **review-complete** (§3.4), and then becomes `resolved` only if it has exceptions that were dispositioned. To avoid leaving such sessions in limbo, review-complete on an `awaiting_review` session that has **no** warning or critical exceptions sets `resolved` directly. `resolved` never reverts; a re-run creates a new session.

---

## 3. Review Actions

### 3.1 Opening a shipment

The UI calls `POST /sessions/:id/review-events` with `opened` when an Operator opens a session in review mode and `closed` when they leave. `opened` writes `review.opened` to the audit log. These events exist for review-time measurement (§6).

### 3.2 Dispositions

Route: `POST /sessions/:id/exceptions/:exception_id/disposition`.

| `decision` | Meaning | Extra fields | Evaluation label |
|---|---|---|---|
| `accepted` | The discrepancy is real | none | true positive |
| `rejected` | False alarm: there is no real discrepancy | none | false positive |
| `corrected` | An extracted value was wrong, so the exception is not real; the Operator supplies the right value | `corrected_doc`, `corrected_field`, `corrected_value` (required) | false positive caused by an extraction error, plus a corrected extraction label |

Rules:
- `note` is optional free text typed by the Operator (kept on the Disposition only, never in the audit log).
- `corrected_field` must be a canonical field of `corrected_doc` (Data Models §1.2) and `corrected_value` must match its type. v2 supports corrections of **scalar fields and `container_numbers`**; for `line_items` the Operator uses a note and `rejected` or `accepted`.
- A correction **does not change** `extracted_fields`, `extraction_confidence`, validations, or exceptions. The UI shows the corrected value beside the original. Nothing is re-checked automatically; to re-check, the Operator re-runs (§3.6).
- Recording a Disposition for an exception that already has one **replaces** it. The previous decision is kept in the audit log entry (`previous_decision`).
- `decided_by` is the actor; `review_seconds` is the optional active time (§6).
- After recording, `resolved` is evaluated (§2.3). The response says whether the session is now resolved.

### 3.3 Approving a Resolution

Routes: `POST …/resolution/preview` (nothing changes) and `POST …/resolution/approve`.

Preconditions: the exception has a Resolution; the session status allows it (§2.1).

- **Edit.** The Operator may replace `message_body` (`edited_message_body`). The original draft stays on the Resolution; the approval records `edited = true`. Editing the action or addressee is not supported in v2 (the Operator who disagrees rejects the exception and acts outside the tool).
- **Implied Disposition.** Approving a Resolution on an exception with **no** Disposition records `accepted` with the note "Recorded with approval" (audit log entry `disposition.recorded` with `via: approval`). If the exception already has an `accepted` Disposition, nothing changes. If it has `rejected` or `corrected`, approval is refused with `409` `invalid_state` ("Change the disposition before approving a resolution"): approving a fix for a discrepancy the Operator called not real is contradictory.
- **Idempotent.** Approving an already-approved Resolution returns the existing approval and pushes nothing further.
- **Preview hash.** If `preview_hash` is supplied, it is verified (API Contract §5); a mismatch changes nothing.
- **Sending.** FreightCheck never sends the message. The UI gives the Operator the text to copy.
- Writes `resolution.approved`, and `resolution.edited` when edited, then evaluates `resolved`, then pushes (§3.5).

### 3.4 Completing a review

`POST /sessions/:id/review-complete` for an `awaiting_review` session, with an optional `note`.

- Refused (`409`) while any warning or critical exception lacks a Disposition; the message names how many.
- Stores `review_completed` (who, when, note) and writes `review.completed`.
- Then `resolved` is evaluated (§2.3).

The `review_reasons` (low confidence, uncertain document type, budget, unverified checks) are not cleared by this action; they remain in the record so the history shows what the Operator looked at.

### 3.5 Pushing to the ERP

Applies when a connector is configured and the session has a Reference Order.

1. After the approval and implied Disposition are stored, `resolved` is evaluated.
2. A `PushOutcome` is built (Integrations Spec §3.3): a note from structured data, and `status_value` = `resolved` if the session is now `resolved`, else `open`.
3. The connector pushes with the idempotency key; the result updates `erp_sync`.
4. Webhooks `resolution.approved` and `erp.pushed` or `erp.push_failed` are queued.

`erp_sync.status` for the session: `not_applicable` (no connector or no Reference Order); `pending` (an approved Resolution awaits its push); `pushed` (every approved Resolution is pushed); `failed` (the last attempt failed, with the reason).

A failed push leaves the approval in place and does not undo it. **Retry** (`POST /sessions/:id/erp/push`) pushes every approved-but-unpushed Resolution, each with its own key, and sets the status value as above. There is no automatic retry. **Auto-clear never pushes** (the ERP changes only from an Operator's approval).

### 3.6 Re-running

`POST /sessions/:id/rerun` creates a new session from the same files (or `POST /upload` with `parent_session_id` for corrected documents). The parent is untouched and keeps its Dispositions; nothing carries over to the child. The UI links each to the other. Use it for: a corrected document type, a newly linked Reference Order, or corrected documents from the seller.

---

## 4. The Review Queue

`GET /review/queue`. A session is in the queue when:

- its status is `awaiting_review`, or
- its status is `complete` and it has at least one warning or critical exception without a Disposition.

**Order**: `critical_count` descending, then `created_at` ascending (oldest first). Each item shows the session summary, `undispositioned_count`, `oldest_open_age_seconds`, and the `review_reasons`. Sessions leave the queue when they become `resolved` or when a `complete` session has no undispositioned warning or critical exception left.

The queue is a read-only view of stored state; it never changes anything. Filters on the sessions list (`status`, `severity`, `source`, `needs_review`) are available for everything else.

---

## 5. The Audit Log

Append-only (System Design §7). Entries are written by the service layer, never by clients, and there is no update or delete path (a test asserts the module exposes none).

`GET /sessions/:id/audit-log` (`read`) lists a session's entries; `GET /audit-log?action=&limit=&offset=` (`admin`) lists across sessions. Both return `AuditLogEntry` rows oldest first, with `limit` and `offset`.

| `action` | `details` (identifiers and enumerations only) |
|---|---|
| `review.opened` | `{}` |
| `review.completed` | `{ "had_note": bool }` |
| `disposition.recorded` | `{ "decision", "previous_decision" \| null, "via": "operator" \| "approval", "has_correction": bool }` |
| `resolution.approved` | `{ "check_id", "severity", "action", "addressee", "edited": bool, "via": "ui" \| "api" \| "mcp" }` |
| `resolution.edited` | `{ "original_length", "edited_length" }` |
| `erp.push_attempted` | `{ "connector", "reference_id", "idempotency_key" }` |
| `erp.pushed` | `{ "connector", "reference_id", "already_applied": bool }` |
| `erp.push_failed` | `{ "connector", "reference_id", "error_kind" }` |
| `auto_clear.applied` | `{ "reasons_count" }` |
| `auto_clear.revoked` | `{}` |
| `session.rerun` | `{ "new_session_id", "overrides_count", "reference_order_id": string \| null }` |
| `session.originals_deleted` | `{ "files" }` |
| `mcp.write` | `{ "tool", "confirm": bool }` |
| `apikey.created`, `apikey.revoked` | `{ "key_id", "scope" }` |
| `retention.swept` | `{ "deleted", "errors" }` |
| `study.result_recorded` | `{ "participant_id", "shipment_id", "condition" }` |

Never in `details`: document text, extracted values, party names, message bodies, Operator notes. (The note lives on the Disposition.)

---

## 6. Review-Time Measurement

Operational timing (always on):

| Measure | Definition |
|---|---|
| `review_seconds` (per Disposition) | **Active** time on one exception: from when the exception is shown to the Operator until they record the decision, counting only time the page is visible and focused, resetting when they move to another exception, capped at 1,800 seconds. Supplied by the UI; informational |
| Time to first open | First `review.opened` minus `completed_at` |
| Time to resolved | `resolved_at` minus first `review.opened` |

These come from the audit log and Dispositions; a small script (`scripts/review_metrics.py`) prints medians. They are operational information, not the study.

The **study** (§8) measures decision time and accuracy under controlled conditions and uses its own timer and records.

---

## 7. Auto-Clear

Rules are in LangGraph Flow §2.10; this section is what review needs.

- Off by default (`AUTO_CLEAR_ENABLED=false`). Whether on or off, every report records `auto_clear.eligible` and `reasons`, so evaluation can count "would have auto-cleared" (Evaluation Spec §2.15).
- When applied, the session stays `complete` and the report says why. It is **not** `resolved` (no human acted), it does not appear in the queue, and **nothing is pushed to the ERP**.
- An Operator can **revoke** it (`POST /sessions/:id/auto-clear/revoke`): the session becomes `awaiting_review`, and `auto_clear.revoked` is logged. A revoked session enters the queue like any other `awaiting_review` session.
- Real-class sessions: auto-clear is available only if the owner has switched it on explicitly for the deployment; the default is off everywhere.

---

## 8. Review-Time Study

The protocol, participants, shipments, and analysis are in Evaluation Spec §6. This section is the support the product provides.

### 8.1 Study set

`backend/eval/study_set.json` (committed) lists 10 shipments from the `test` split: 3 clean, 2 hard-negative, 5 mutated (at least four mutation families), including 2 combined packets and 2 scans. `scripts/seed_study.py` creates a pre-audited session for each, using `replay` mode (no cost, identical results for every participant), marked `demo = true`.

### 8.2 Assignment and order

For participant index `k` (0-based, `P01` is 0) and the study set in its fixed order `S0 … S9`:

- Condition for item `i`: `tool` if `(i + k)` is even, else `manual`. Each participant therefore gets 5 and 5, and the assignment rotates across participants.
- Presentation order: the fixed list rotated by `k mod 10`.

`GET /study/set?participant_id=P01` returns the ordered assignments `{ order_index, session_id, condition }`.

### 8.3 Study mode in the UI

An admin-only route `/study`:

- Start screen: purpose, what is recorded (timing and answers, a pseudonymous participant id, nothing else), consent checkbox, and a statement that results are reported in aggregate.
- Each item: **manual**: the PDFs in a plain viewer and the answer form; **tool**: the normal review UI for that session and the same answer form. The same timer runs in both: it starts when the item is shown and stops at submit.
- Answer form: `decision` (`ready` or `needs_fixes`) and a list of discrepancies found, each with a document, a canonical field (a dropdown), and a free-text description.
- Submitting calls `POST /study/results`.

### 8.4 Records

`study_results` rows (Data Models §3.2) and the CSV from `GET /study/export.csv`:

`participant_id, shipment_id, order_index, condition, started_at, submitted_at, seconds, decision, listed_discrepancies`

`listed_discrepancies` is a JSON array of `{document, field, description}`. Each row writes `study.result_recorded` to the audit log (participant, shipment, condition only).

### 8.5 Analysis

`eval/study/analyze.py` reads the CSV and the study set's labels and prints: median seconds per item by condition and by shipment category; the ratio of medians; human recall and precision against the expected warning and critical entries, matching a listed discrepancy to an expected one by (document, canonical field); decision error rate by condition; per-participant ranges. Listed discrepancies that match nothing are printed for the owner to adjudicate by hand; the script never guesses. It does no significance testing. Output feeds the metrics page and the case study with the caveats in the Evaluation Spec.

Participants may ask for their rows to be deleted; the owner removes them from `study_results` and the CSV (the audit-log entries hold only the pseudonymous id).

---

## 9. From Review Back to Evaluation

`python -m eval.review_export --since <date> --out backend/eval/data/reviewed`

Turns completed reviews into labelled cases in the real-format folder layout (Synthetic Data Spec §10.1).

**Which sessions**: those with at least one Disposition **and** every warning or critical exception dispositioned. Others are skipped (their labels would be incomplete). Demo sessions are skipped unless `--include-demo`.

**Mapping**:

| In the session | In the exported case |
|---|---|
| `extracted_fields` with each `corrected` value applied | `written.yaml` |
| Each `accepted` warning or critical exception | an expected exception (`check_id`, severity, documents) in `labels.yaml` |
| Each `rejected` or `corrected` exception | listed under `known_false_positives` (`check_id`, documents); treated as a hard negative in the false-positive suite |
| The Reference Order snapshot | `reference_order.yaml` |
| The original files, if still stored | copied into the folder |
| `data_class` | `meta.yaml`: `tier` is `synthetic` or `real`; `source: reviewed` |

**Limits to state wherever the data is used**: review can only label what FreightCheck raised, so exported labels reflect **false positives and confirmed true positives, not missed discrepancies**. They are therefore used for precision and for hard-negative coverage, not as evidence of recall.

**Real data protections**: exporting a `real` session is refused unless `--allow-real` is given **and** a consent file is supplied **and** the owner confirms at an interactive prompt that the documents are redacted. Real exports go only to the gitignored `real/` area, are never committed, never leave the owner's machine for a training provider, and are reported as the `real` tier.

**Use**: reviewed cases extend the `dev` split as a separate `dev_reviewed` subset for tuning prompts and calibration. They are **never** added to the `test` split, and results on them are reported as their own row.

---

## 10. Edge Cases

| Situation | Behaviour |
|---|---|
| Two actors act on one exception | Last write wins; both are in the audit log |
| Disposition changed after `resolved` | Allowed; status stays `resolved`; both versions logged |
| Approval attempted on an exception with no Resolution (info, or drafting failed) | `400` `validation_error` |
| Resolution drafting failed for an exception | The exception can still receive a Disposition; the UI shows "no recommendation" |
| Approving with the ERP unreachable | Approval stored; `erp_sync = failed` with the reason; retry later |
| No connector, or no Reference Order | Approval stored; `erp_sync = not_applicable`; no push is attempted |
| Originals expired | Review works from stored text and spans; the viewer shows the fallback |
| Session is a re-run | Independent of its parent; links shown both ways |
| An `awaiting_review` session has no warning or critical exceptions | The Operator uses review-complete; it becomes `resolved` immediately (§2.3) |
| Auto-clear revoked | The session enters the queue as `awaiting_review` |
| Operator closes the browser mid-review | Nothing is lost; each Disposition was saved when recorded |

---

## 11. Not in v2

Editing a Resolution's action or addressee; assigning sessions to people; comments or discussion threads; bulk disposition; due dates, SLA timers, and notifications; automatic re-checking after a correction; adding an exception the agent missed; sending messages.

---

## 12. Acceptance (maps to V2-M6)

| Criterion | Verified by |
|---|---|
| Every Operator action writes the audit-log entry in §5; the log cannot be changed through the API | Unit and safety tests (Testing Spec §4.5, §8) |
| A session becomes `resolved` exactly under §2.3 | Unit tests for each branch, including clean, review-only, and info-only sessions |
| Approval implies `accepted` when no Disposition exists, and is refused after `rejected` or `corrected` | Unit tests |
| Preview changes nothing; a hash mismatch changes nothing | Integration and MCP tests |
| Approval pushes once; repeating or retrying does not duplicate | Integration and contract tests |
| Auto-clear off: nothing is auto-cleared; on: only under all conditions, with reasons, never pushing | Unit and evaluation (`autoclear_safety`) |
| Review timing events recorded in an end-to-end flow | E2E |
| Export produces cases the harness loads, keeps real data out of git, and refuses without consent | Unit tests for the exporter |
| Study assignment is counterbalanced as in §8.2; results export to CSV; the analysis script runs on a sample CSV | Unit tests |
