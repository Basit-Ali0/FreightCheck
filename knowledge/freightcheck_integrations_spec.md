# FreightCheck — Integrations Specification

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16

How FreightCheck plugs into other systems: signed webhooks out, the ERP connector (ERPNext and a mock), email intake, and the Python client and command line. The MCP server has its own document (MCP Server Spec). Routes and bodies are in the API Contract; scopes in System Design §8.2; the ERP safety decision is ADR 0002.

### Surfaces at a glance

| Surface | Direction | Who uses it | Scope needed |
|---|---|---|---|
| REST API | In and out | Any integrator | per route |
| Webhooks | Out | Systems that react to audits | admin creates the subscription |
| ERP connector | Out (read, one guarded write) | FreightCheck itself | connector credentials |
| Email intake | In | Operators and forwarders who email documents | mailbox credentials |
| Python client and CLI | In and out | Scripts, pipelines, developers | read / write |
| MCP server | In and out | AI agents | read / write |

### Principles that apply to every surface

1. **Least privilege.** Credentials carry the smallest scope that does the job; the ERP credential can read orders, add notes, and set one status field, and nothing else.
2. **No document text in notifications.** Webhooks carry identifiers, status, and counts. Receivers fetch details with their own credential.
3. **Idempotent.** Every inbound and outbound action can be repeated without duplicating its effect.
4. **Untrusted data stays marked.** Anything derived from a document is returned in fields listed in `untrusted_paths` (API Contract §1.4).
5. **Failures are isolated.** A broken integration never fails an audit (Error Handling §9–§10).
6. **Data class travels.** Intake sets the session's `data_class`; nothing here weakens the data-class policy.

---

## 1. Settings used by this document

The Environment Setup spec is the authority for every variable. Groups used here: webhook limits (`WEBHOOK_MAX_ATTEMPTS`, `WEBHOOK_TIMEOUT_SECONDS`), the ERP connector (`ERP_CONNECTOR` = `none` | `mock` | `erpnext`, `ERPNEXT_URL`, `ERPNEXT_API_KEY`, `ERPNEXT_API_SECRET`, `MOCK_ERP_FAILURE_MODE`), the mailbox (`IMAP_*`, `EMAIL_*`), internal endpoints (`INTERNAL_TOKEN`), and `APP_ENV`.

---

## 2. Webhooks

### 2.1 Events

| `type` | Fires when | `data` |
|---|---|---|
| `audit.completed` | A session reaches `complete` or `awaiting_review` | `status`, `critical_count`, `warning_count`, `info_count`, `needs_human_review`, `auto_cleared`, `source`, `data_class`, `elapsed_ms`, `cost_usd` |
| `audit.failed` | A session reaches `failed` | `error_code`, `source`, `data_class` |
| `review.required` | A session reaches `awaiting_review` (in addition to `audit.completed`) | `reason_codes` (the part before the first `:` of each review reason, for example `low_confidence`, `document_type_uncertain`, `budget_exhausted`), `critical_count`, `warning_count` |
| `resolution.approved` | An Operator approves a Resolution | `exception_id`, `check_id`, `severity`, `action`, `addressee`, `edited`, `approved_by_kind` (`admin` or `api_key`) |
| `erp.pushed` | A push to the ERP succeeds | `reference_id`, `connector`, `resolution_count` |
| `erp.push_failed` | A push fails | `reference_id`, `connector`, `error_kind` |
| `ping` | Sent by `POST /webhooks/:id/test` | `{}` |

**Envelope** (the request body):

```json
{
  "id": "evt_01HZX9…",
  "type": "audit.completed",
  "created_at": "2026-12-16T10:30:41Z",
  "session_id": "3f7a1c2d-89b4-4e6f-a123-456789abcdef",
  "data": { "status": "awaiting_review", "critical_count": 1, "warning_count": 0, "info_count": 0,
            "needs_human_review": true, "auto_cleared": false, "source": "email",
            "data_class": "real", "elapsed_ms": 26100, "cost_usd": 0.021 }
}
```

`id` identifies the **event**; the `X-FreightCheck-Delivery` header identifies one delivery attempt chain. Payloads never contain document-derived text, party names, extracted values, or messages (a test enforces this).

### 2.2 Delivery

- `POST` to the subscribed URL; `Content-Type: application/json`; body at most 8 KB; timeout 10 seconds; **redirects are not followed**.
- Headers: `X-FreightCheck-Event` (the `type`), `X-FreightCheck-Delivery` (delivery id), `X-FreightCheck-Signature`, `User-Agent: FreightCheck-Webhooks/2.0`.
- **At least once.** A receiver must be idempotent: deduplicate on the event `id`. **Ordering is not guaranteed**; use `created_at` and fetch current state from the API when order matters.
- Respond with any `2xx` quickly and do the work afterwards.
- Retries, backoff, and permanent failures: Error Handling §10 (1 minute, 5 minutes, 30 minutes, 2 hours, 12 hours, then failed; `410` deactivates the subscription). Every attempt is recorded and listed by `GET /webhooks/:id/deliveries`.

### 2.3 Signature

```
X-FreightCheck-Signature: t=1766000000,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd
```

`t` is the Unix time the delivery was signed. `v1` is the lowercase hex HMAC-SHA256, keyed with the subscription's signing secret, of the string `"{t}.{raw_request_body}"`. The receiver:

1. Parses `t` and `v1` from the header.
2. Recomputes the HMAC over `t`, a dot, and the **raw** body bytes (before any JSON parsing).
3. Compares with a constant-time comparison.
4. Rejects if `|now − t| > 300` seconds (replay protection).

```python
import hmac, hashlib, time

def verify(secret: str, header: str, raw_body: bytes, tolerance: int = 300) -> bool:
    parts = dict(p.split("=", 1) for p in header.split(","))
    t, sig = int(parts["t"]), parts["v1"]
    if abs(time.time() - t) > tolerance:
        return False
    expected = hmac.new(secret.encode(), f"{t}.".encode() + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, sig)
```

```javascript
const crypto = require("crypto")
function verify(secret, header, rawBody, tolerance = 300) {
  const p = Object.fromEntries(header.split(",").map(s => s.split("=")))
  if (Math.abs(Date.now() / 1000 - Number(p.t)) > tolerance) return false
  const expected = crypto.createHmac("sha256", secret).update(`${p.t}.`).update(rawBody).digest("hex")
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(p.v1))
}
```

The signing secret is generated by FreightCheck, returned once at creation or rotation, stored encrypted with an application key from the environment, and decrypted only to sign. A rotated secret takes effect immediately.

### 2.4 Subscriptions and URL safety

- URLs must be `https`, except `http://localhost` when `APP_ENV=development`.
- The host must resolve to **public addresses only**: no loopback, private (RFC 1918), link-local, or other reserved ranges. The check runs **when the subscription is created and again at every delivery** (the address is re-resolved and the connection is made to the checked address) so a DNS change cannot redirect traffic inside the network.
- A subscription lists the events it wants. An inactive subscription receives nothing.
- At most 20 subscriptions.

### 2.5 Tests

Signature computation and verification, a stale timestamp, a tampered body, the retry schedule, `410` deactivation, the SSRF rules (including rebinding at delivery time), and the "no document text in any payload" test (Testing Spec §4.5, §8).

---

## 3. ERP Connector

### 3.1 Interface

```python
class ErpConnector(Protocol):
    name: str                                   # "mock" | "erpnext"

    async def health(self) -> ConnectorHealth: ...

    async def get_reference_order(
        self, order_number: str, direction: Literal["inbound", "outbound"] | None = None
    ) -> ReferenceOrder | None: ...             # tries both order types when direction is None

    async def get_reference_order_by_id(self, reference_id: str) -> ReferenceOrder | None: ...

    async def search_reference_orders(self, query: str, limit: int = 10) -> list[ReferenceOrderSummary]: ...

    async def push_outcome(self, outcome: PushOutcome, idempotency_key: str) -> PushResult: ...
```

**There is no other method**, and no generic write (ADR 0002). `push_outcome` can add one note and set FreightCheck's own status field; the interface gives it nowhere to put anything else. A test asserts the method set and the requests a connector makes (Testing Spec §8). The types are in Data Models §1.4 and §1.7.

**Behavioural contract** (every implementation, tested by the shared contract suite):

| Behaviour | Requirement |
|---|---|
| Not found | `get_reference_order` returns `None`; it raises only for transport or authentication failures |
| Direction | Set from the ERP record's type, never guessed from party names |
| Ambiguity | If both an inbound and an outbound order match the number, return `None` and record `ambiguous_order` in the trajectory (the Operator can link one explicitly) |
| Timeouts | 5 seconds for reads, 10 for `push_outcome` |
| Errors | Wrapped in `ConnectorError(kind)` or `PushError(kind)` (Error Handling §1) |
| Idempotency | The same `idempotency_key` produces one note; later calls return `PushResult(ok=True, already_applied=True)` |
| Secrets | Never logged, never returned |
| Normalisation | Quantities are integers; a line with a fractional quantity raises `ConnectorError(kind="invalid_response")` naming the item (a v2 limitation) |

### 3.2 `ReferenceOrder` normalisation

Connectors produce the `ReferenceOrder` of Data Models §1.4. `order_number` is the number **printed on documents**: for an inbound order, the buyer's own order number; for an outbound order, the customer's purchase order number. `total_value` is the order's net total in the order's currency (before taxes), matching what an invoice total is compared with.

### 3.3 `PushOutcome`

Built by the review service (HITL Review Spec §3.5) from structured data only:

- `note_text`: `FreightCheck audit <session_id> — <check_id> (<severity>): <doc_a> <val_a> vs <doc_b> <val_b>. Action: <action>. Approved by <actor> at <ISO time>. [fc:<idempotency_key>]`. The `[fc:…]` marker is how idempotency is checked on the ERP side.
- `status_value`: `open` or `resolved` (HITL Review Spec §3.5).
- `idempotency_key`: `sha256(session_id + resolution_id + approval time)` truncated to 32 hex characters.

### 3.4 `MockConnector`

Used in tests, in the hosted demo, and in development without an ERP. Same interface and contract.

- **Orders** are read from the `mock_erp_orders` collection, seeded from the dataset's `reference_order.json` files (`python -m eval.data seed-mock-erp`) and from the demo samples.
- **Notes and statuses** are written to `mock_erp_notes` with a 7-day TTL, so a demo cannot accumulate data, and read back by the UI's mock-ERP panel.
- **Failure injection** for tests and E2E: `MOCK_ERP_FAILURE_MODE` = `none` | `lookup` | `push`, honoured only when `APP_ENV` is `development` or `test`.
- It exists so the hosted demo needs no ERP. It must behave identically to a real connector in everything the pipeline observes.

### 3.5 `ErpNextConnector`

**Verify before relying.** The DocType and field names below are the expected ones for ERPNext. Confirm each against the running version (for example `GET /api/resource/DocType/Purchase Order`) during milestone V2-M7, record the version in Environment Setup, and keep the mapping in one configuration file (`erpnext_mapping.py`) so a difference is a one-line change.

**Authentication.** ERPNext's token header: `Authorization: token <api_key>:<api_secret>`. Credentials belong to a dedicated integration user (§3.6) and live in the environment.

**Order types and lookup.**

| FreightCheck direction | ERPNext record | Number on documents is | Lookup |
|---|---|---|---|
| `inbound` | Purchase Order | the order's `name` | exact `name` |
| `outbound` | Sales Order | the customer's PO number (`po_no`) or the order's `name` | exact `po_no`, then exact `name` |

`get_reference_order(number, None)` queries Purchase Order by `name`, then Sales Order by `po_no`, then Sales Order by `name`. More than one distinct hit across these returns `None` with `ambiguous_order`. Documents are fetched with `GET /api/resource/<DocType>/<name>` (child item rows come with the parent). `search_reference_orders` uses list queries with a `like` filter on the same fields, split across both types.

**Expected field mapping.**

| `ReferenceOrder` | Purchase Order | Sales Order |
|---|---|---|
| `reference_id` | `name` | `name` |
| `order_number` | `name` | `po_no` if set, else `name` |
| `counterparty_name` | `supplier_name` (else `supplier`) | `customer_name` (else `customer`) |
| `own_company_name` | `company` | `company` |
| `currency` | `currency` | `currency` |
| `incoterm` | `incoterm` (when the field exists in this version) | `incoterm` |
| `order_date` | `transaction_date` | `transaction_date` |
| `total_value` | `total` (net, document currency) | `total` |
| line `item_code` | `items[].item_code` | `items[].item_code` |
| line `description` | `items[].description` (else `item_name`) | same |
| line `quantity` | `items[].qty` | same |
| line `unit_price` | `items[].rate` | same |
| line `unit_of_measure` | `items[].uom` | same |
| line `hs_code` | `items[].gst_hsn_code` if present, else the Item's `customs_tariff_number` (fetched once per item, cached for the request), else `null` | same |

**Push.**

1. **Idempotency check**: list Comments with `reference_doctype`, `reference_name`, and `content` containing the `[fc:<key>]` marker. If one exists, return `already_applied`.
2. **Note**: `POST /api/resource/Comment` with `{ "comment_type": "Comment", "reference_doctype": "<Purchase Order|Sales Order>", "reference_name": "<name>", "content": "<note_text>" }`.
3. **Status**: `POST /api/method/frappe.client.set_value` with `{ "doctype": …, "name": …, "fieldname": "custom_freightcheck_status", "value": "<status_value>" }`. This works on a submitted order because the custom field allows changes after submission (§3.6).

These are the **only** requests the connector ever makes that are not reads. The request-whitelist test (Testing Spec §8) records every request during a push and fails if anything else appears.

### 3.6 ERPNext setup (scripts, run by the owner)

**`scripts/erpnext_setup.py`** (idempotent; needs an administrator credential, used only for setup):

1. Creates the Custom Field `custom_freightcheck_status` on Purchase Order and Sales Order: text, read only in the UI, **allow on submit**, and a **permission level of 1**.
2. Creates a Role `FreightCheck Integration` and grants it: read (level 0) on Purchase Order, Sales Order, Item, Supplier, Customer, and Company; create and read on Comment; write at **permission level 1 only** on Purchase Order and Sales Order (which covers only the status field).
3. Creates the integration User with that role and one API key and secret, printed once.

Frappe's permission model varies by version. The in-code whitelist is the primary guarantee; the ERP-side role is defence in depth. **Human acceptance check (V2-M7)**: using the integration credentials, confirm that writing any other field of a Purchase Order is refused by ERPNext, and record the result in `notes/eval_log.md`.

**`scripts/erpnext_seed.py`** loads Reference Orders from a dataset split into ERPNext for development and the demo video: creates the own Company, Suppliers and Customers from the orders, non-stock Items (with description, unit of measure, and tariff code), and submitted Purchase Orders or Sales Orders (with a required-by date set from the order date). Expect to adjust required fields for the pinned ERPNext version.

**Local ERPNext.** `docker-compose.erpnext.yml` runs ERPNext for development, based on the project's official container setup, with the major version pinned to the current stable release at implementation time and recorded in Environment Setup. It is for local development and the recorded demo only; the hosted demo uses the mock connector.

### 3.7 Adding another ERP

Implement `ErpConnector`, add it to the connector factory and to `ERP_CONNECTOR`, run the shared contract suite against it, add its request whitelist test, and document its mapping and permission setup here. A connector that cannot satisfy the whitelist (it has no way to restrict its writes to a note and one status) must not be added.

---

## 4. Email Intake

A mailbox that turns incoming messages with PDF attachments into packets.

### 4.1 Configuration

| Setting | Purpose | Default |
|---|---|---|
| `IMAP_HOST`, `IMAP_PORT` | Server; TLS is required | port 993 |
| `IMAP_USER`, `IMAP_PASSWORD` | A dedicated mailbox with an application-specific password | none |
| `IMAP_FOLDER` | Folder to read | `INBOX` |
| `IMAP_PROCESSED_FOLDER` | If set, handled messages are moved here; otherwise the mailbox is not modified | unset |
| `EMAIL_ALLOWED_SENDERS` | Comma-separated addresses; **empty rejects everything** | empty |
| `EMAIL_REQUIRE_AUTH_RESULTS` | Require the receiving server's `Authentication-Results` header to show `dkim=pass` or `spf=pass` | `true` |
| `EMAIL_DATA_CLASS` | `data_class` for email-created sessions | `real` |
| `EMAIL_AUTO_RUN` | Queue the audit on arrival | `true` |
| `EMAIL_POLL_SECONDS` | In-process polling interval while an instance is alive | 60 |

Email defaults to `real` because mail comes from outside: with only free-tier providers configured, those audits fail closed with the data-policy message instead of sending documents to a provider that trains on them.

### 4.2 Poll procedure

Triggered by the scheduler (`POST /internal/mailbox/poll`) and by the in-process loop. A short-lived lock document in MongoDB prevents concurrent polls.

1. Connect over TLS and select the folder.
2. Find messages with a UID above the stored cursor. If `UIDVALIDITY` changed since the last poll, set the cursor to the highest UID, skip the backlog, and record a warning (never reprocess history).
3. For each message, in order:
   1. Parse with the standard library email parser. **Sender check**: the `From` address must be in `EMAIL_ALLOWED_SENDERS`; if `EMAIL_REQUIRE_AUTH_RESULTS` is on, `Authentication-Results` must show a pass. A failing message is skipped and recorded.
   2. **Idempotency**: key `email:<Message-ID>` (or `email:<sha256 of the raw message>` if absent). A message already processed is skipped.
   3. **Attachments**: keep parts that are `application/pdf` or named `.pdf` **and** start with the PDF signature. Ignore everything else (inline images, HTML bodies, other attachments). Zero PDFs: record `no PDF attachments`, create nothing. More than 6 PDFs, or limits exceeded: record the reason, create nothing.
   4. Create the packet through the **same intake service as the API** with `source = email`, `data_class = EMAIL_DATA_CLASS`, `auto_run = EMAIL_AUTO_RUN`, and the idempotency key above.
   5. Advance the cursor; optionally move the message to `IMAP_PROCESSED_FOLDER`.
4. Record counts in `intake_state`.

The message body, subject, and sender address are **not stored**. Only the idempotency key (a message identifier) is kept on the session, for tracing.

### 4.3 Errors and limits

Per-message failures are recorded in `intake_state.recent_errors` (last 50: message id and reason only, no content) and shown on the integrations screen (`GET /intake/email/status`). One bad message never stops the poll or causes the same message to be retried forever. An unreachable server or bad credentials is logged, reported in the status route, and retried at the next poll. FreightCheck **never sends email**; results appear in the UI and through webhooks.

### 4.4 Tests

A local IMAP stub (or a fake client behind the same interface): one message with a PDF becomes one session exactly once; a repeated poll creates nothing; allow-list and auth-results rejections; no-PDF and over-limit messages; `UIDVALIDITY` change; the lock; a failing server does not raise out of the poll.

---

## 5. Python Client and CLI

One distribution containing the client library and the command line.

- **Distribution name**: `freightcheck-client` (final name chosen at publish time depending on availability). **Import name**: `freightcheck_client`. CLI command: `freightcheck`. An optional extra, `freightcheck-client[mcp]`, adds the MCP stdio entry point `freightcheck-mcp` (MCP Server Spec §2).
- Python 3.11 or newer. Depends on `httpx` and `pydantic` only (plus `typer` for the CLI). Types are generated from the OpenAPI document; the generation tool is recorded in Implementation Rules.

### 5.1 Library

```python
from freightcheck_client import Client

fc = Client(base_url="https://…", api_key="fck_…")          # or FREIGHTCHECK_URL / FREIGHTCHECK_API_KEY

upload = fc.upload(["packet.pdf"], auto_run=True, data_class="real", idempotency_key="po-12345")
session = fc.wait(upload.session_id, timeout=300)           # polls trajectory, fetches the full session at the end
for exc in session.exceptions:
    print(exc.severity, exc.check_id, exc.description)      # description is untrusted text

fc.disposition(session.session_id, exc.exception_id, decision="accepted")
fc.approve(session.session_id, exc.exception_id)            # explicit; never implied
```

| Method | Route |
|---|---|
| `upload(paths, labels=None, auto_run=False, data_class=None, reference_order_id=None, parent_session_id=None, idempotency_key=None)` | `POST /upload` |
| `audit(session_id, reference_order_id=None)` | `POST /audit` |
| `rerun(session_id, type_overrides=None, reference_order_id=None, auto_run=True)` | `POST /sessions/:id/rerun` |
| `get_session(id)`, `list_sessions(**filters)`, `get_trajectory(id)` | `GET /sessions…` |
| `stream(id)` | `GET /sessions/:id/events` (iterator of events, reconnecting with `Last-Event-ID`) |
| `wait(id, timeout=300, poll_seconds=2)` | stream, falling back to polling, until a terminal status |
| `download_file(id, file_id, path)` | `GET /sessions/:id/files/:file_id` |
| `disposition(…)`, `preview_approval(session_id, exception_id, edited_message_body=None)`, `approve(session_id, exception_id, edited_message_body=None, preview_hash=None)`, `review_complete(…)`, `push(id)`, `revoke_auto_clear(id)`, `audit_log(session_id)` | review routes |
| `search_reference_orders(query)`, `get_reference_order(id)` | ERP routes |

An `AsyncClient` mirrors it. Behaviour:

- Errors raise `FreightCheckAPIError(code, detail, status, request_id)` using the API's `error` code.
- Retries: idempotent `GET`s retry on `429`/`5xx` with backoff and `Retry-After`; `POST`s retry only when an `Idempotency-Key` is supplied (the client generates one for uploads and audits if the caller does not).
- Response models carry `untrusted_paths`. The library exposes `session.is_untrusted(path)` so callers can tell which fields to isolate.
- The key is never logged and never appears in an exception message.

### 5.2 Command line

Configuration, in order of precedence: flags, environment (`FREIGHTCHECK_URL`, `FREIGHTCHECK_API_KEY`), then `~/.config/freightcheck/config.toml` (written by `freightcheck config set`; file mode `0600`).

```bash
freightcheck audit ./shipment/                  # every *.pdf in the folder (not recursive; at most 6)
freightcheck audit packet.pdf --wait --json     # print the full session as JSON when done
freightcheck audit a.pdf b.pdf c.pdf --data-class real --reference-order PUR-ORD-2026-00012
freightcheck audit packet.pdf --no-wait         # queue and print the session id
freightcheck sessions list --status awaiting_review --json
freightcheck sessions show <id> [--trajectory] [--json]
freightcheck sessions download <id> <file_id> -o out.pdf
freightcheck config set --url https://… --api-key fck_…
freightcheck config show                        # the key is masked
```

Default output is a short text report:

```
Shipment 3f7a1c2d…  status: awaiting_review   2 files, 6 pages   26.1 s   $0.021
  CRITICAL  incoterm        Bill of Lading states CIF, Commercial Invoice states FOB      → request_amended_invoice
  warning   total_weight    12400 kg vs 12450 kg (0.4%)                                   → accept_within_tolerance
  1 critical, 1 warning, 21 checks passed, 4 skipped. Needs review: document_type_uncertain
```

**Exit codes** (for pipelines): `0` success and no exception at or above `--fail-on`; `1` an exception at or above `--fail-on` (`critical` by default; also `warning` or `none`); `2` usage error; `3` API or authentication error; `4` the audit `failed`; `5` timeout; `6` the session is `awaiting_review` and `--fail-on-review` was given.

### 5.3 Pipeline example

```yaml
# GitHub Actions: audit a folder of documents on every change to it
- run: pip install freightcheck-client
- run: freightcheck audit ./shipment --wait --fail-on critical --json > report.json
  env:
    FREIGHTCHECK_URL: ${{ secrets.FREIGHTCHECK_URL }}
    FREIGHTCHECK_API_KEY: ${{ secrets.FREIGHTCHECK_API_KEY }}   # a write-scope key
```

### 5.4 Tests

The client against a test server in `replay` mode: upload, wait, the retry rules, idempotent re-upload, error mapping, stream reconnect; the CLI: folder audit, JSON output, every exit code, config precedence, key masking (Testing Spec §6).

---

## 6. Integration Safety Checklist

Applies to every surface, and is checked in review:

- [ ] The new or changed surface cannot write to an ERP business field.
- [ ] It authenticates every request and checks the scope in the single scope dependency.
- [ ] No document text leaves in a notification; document-derived fields are listed in `untrusted_paths`.
- [ ] It is idempotent, with a test that repeats the action.
- [ ] Inputs are validated: size, type by content, URL safety.
- [ ] Failure of the surface cannot fail an audit.
- [ ] It writes the audit-log entries named in Data Models §1.7 for any decision it makes.
- [ ] Secrets are never logged or returned, except once at creation.
- [ ] It respects the data class.
