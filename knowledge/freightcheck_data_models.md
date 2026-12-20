# FreightCheck — Data Models

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)

---

## Overview

This document is the **single source of truth** for every data structure, field name, enum value, and check identifier in FreightCheck. Every name defined here must be used identically in:

- Pydantic models (`backend/src/freightcheck/schemas/`)
- MongoDB documents
- API request and response bodies
- LangGraph `AgentState`
- Frontend TypeScript interfaces (`frontend/src/types/index.ts`)
- Eval datasets and reports

If a name changes, it changes here first. No exceptions. Concepts are defined in `CONTEXT.md`; behaviour is in the System Design; how each check computes is in the Validation Rules Spec.

### What changed from v1

| Area | Change |
|---|---|
| Extraction | Every scalar field is nullable ("not stated" is `null`, never a guess). New fields: `incoterm_place`, `freight_terms`, `shipped_on_board_date`, `total_packages` (BoL), `purchase_order_number`, `invoice_number` (on packing list), `total_net_weight`, tax IDs, line-item `hs_code`/`unit_of_measure`/`line_total`/`package_count`/`item_code` |
| Trust | Each field carries `source_refs`, `grounding`, and both the raw `model_confidence` and the adjusted `confidence` |
| Packet | New `PacketFile`, `PageClassification`, `Document`. Sessions start at `received` |
| Reference | New `ReferenceOrder` and `ReferenceLineItem`; `"reference"` is a valid evidence side |
| Exceptions | Add `check_id`, `origin`, source references on evidence, embedded `resolution` and `disposition` |
| Review | New `Resolution`, `Approval`, `Disposition`, `AutoClearDecision`, `ErpSync` |
| Status | `SessionStatus` gains `received` and `resolved` |
| Tolerances | Weight tolerance is relative with bands (fixes a v1 inconsistency, see §6) |
| Collections | New `jobs`, `audit_log`, `resolved_cases`, `api_keys`, `webhook_*`, `originals`, `eval_runs`, `intake_state` |

### Compatibility with v1 sessions

v1 `audit_sessions` documents remain readable. Missing v2 fields take the defaults in §1.4: `source="upload"`, `data_class="synthetic"`, empty lists for `files`, `documents`, `validations`, `usage`, and null for the rest. No migration script is required. v1 `session.status` values are all valid v2 values.

### Conventions

- Field and enum names are `snake_case`. Enum values are lowercase strings.
- Dates in extracted data are `YYYY-MM-DD` strings. Timestamps are timezone-aware UTC `datetime`.
- Identifiers are `uuid4` strings unless stated.
- Weights are kilograms, money is a plain float in the stated currency, quantities are integers.
- Document identifiers used everywhere (`doc_a`, `extracted_fields` keys, UI): `"bol"`, `"invoice"`, `"packing_list"`, plus `"reference"` where an ERP record is one side of a comparison.

---

## 1. Pydantic Models — Backend (`schemas/`)

### 1.1 Enums (`schemas/enums.py`)

```python
class DocumentType(str, Enum):
    BOL = "bol"
    INVOICE = "invoice"
    PACKING_LIST = "packing_list"

class PageType(str, Enum):            # a page may also be "other"
    BOL = "bol"
    INVOICE = "invoice"
    PACKING_LIST = "packing_list"
    OTHER = "other"

DocRef = Literal["bol", "invoice", "packing_list", "reference"]

class SessionStatus(str, Enum):
    RECEIVED = "received"
    PROCESSING = "processing"
    COMPLETE = "complete"
    AWAITING_REVIEW = "awaiting_review"
    FAILED = "failed"
    RESOLVED = "resolved"

class ValidationStatus(str, Enum):
    MATCH = "match"
    MINOR_MISMATCH = "minor_mismatch"
    CRITICAL_MISMATCH = "critical_mismatch"
    SKIPPED = "skipped"               # an input was missing; the check could not run

class ExceptionSeverity(str, Enum):
    INFO = "info"
    WARNING = "warning"
    CRITICAL = "critical"

class ExceptionOrigin(str, Enum):
    RULE = "rule"                     # deterministic check
    SEMANTIC = "semantic"             # model compared wording; severity still from the table
    PLANNER = "planner"               # flag_exception; capped at warning
    SYSTEM = "system"                 # document-level and reference-lookup conditions

class GroundingStatus(str, Enum):
    GROUNDED = "grounded"
    UNGROUNDED = "ungrounded"
    UNVERIFIABLE = "unverifiable_scanned"
    NOT_APPLICABLE = "not_applicable"  # value is null

class ResolutionAction(str, Enum):
    REQUEST_AMENDED_INVOICE = "request_amended_invoice"
    REQUEST_AMENDED_PACKING_LIST = "request_amended_packing_list"
    REQUEST_BL_AMENDMENT = "request_bl_amendment"
    ACCEPT_WITHIN_TOLERANCE = "accept_within_tolerance"
    HOLD_SHIPMENT = "hold_shipment"
    ESCALATE = "escalate"

class Addressee(str, Enum):
    SELLER = "seller"
    SHIPPER = "shipper"
    CARRIER = "carrier"
    FORWARDER = "forwarder"
    INTERNAL = "internal"

class DispositionDecision(str, Enum):
    ACCEPTED = "accepted"             # the discrepancy is real
    CORRECTED = "corrected"           # an extracted value was wrong; Operator supplies the right one
    REJECTED = "rejected"             # false alarm

class DataClass(str, Enum):
    SYNTHETIC = "synthetic"
    REAL = "real"

class DataTier(str, Enum):            # evaluation datasets
    SYNTHETIC = "synthetic"
    REAL_FORMAT = "real_format"
    REAL = "real"

class IntakeSource(str, Enum):
    UPLOAD = "upload"
    EMAIL = "email"
    API = "api"
    MCP = "mcp"

class ErpSyncStatus(str, Enum):
    NOT_APPLICABLE = "not_applicable"
    PENDING = "pending"
    PUSHED = "pushed"
    FAILED = "failed"

class JobState(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"

class Scope(str, Enum):
    READ = "read"
    WRITE = "write"
    ADMIN = "admin"
```

Resolution action → allowed addressees:

| Action | Addressee |
|---|---|
| `request_amended_invoice` | `seller` |
| `request_amended_packing_list` | `shipper` |
| `request_bl_amendment` | `carrier` or `forwarder` (default `carrier`; the Operator may change it) |
| `accept_within_tolerance`, `hold_shipment`, `escalate` | `internal` |

### 1.2 Document Extraction Models (`schemas/documents.py`)

Every extraction call must return data that validates against one of these models. **Every scalar field is nullable**: `null` means the document does not state it. Lists default to empty. A missing value is never guessed (see Prompt Templates). The "Expected" column says whether a normal document of that type states the field; absence of an expected field is reported by the `field_missing` check (§5) only for fields in `REQUIRED_PRESENCE` (§7).

#### `LineItem` (shared)

```python
class LineItem(BaseModel):
    description: str | None = None
    quantity: int | None = None
    unit_price: float | None = None       # invoice
    net_weight: float | None = None       # packing list: total net weight of this line, kg (not per package)
    hs_code: str | None = None            # as printed; normalised by the check, not at extraction
    unit_of_measure: str | None = None    # as printed ("PCS", "KGS", "MTR")
    line_total: float | None = None       # invoice, as stated
    package_count: int | None = None      # packing list
    item_code: str | None = None          # seller or ERP item code when printed
```

#### `BoLFields`

```python
class BoLFields(BaseModel):
    bill_of_lading_number: str | None = None
    shipper: str | None = None
    consignee: str | None = None
    vessel_name: str | None = None
    port_of_loading: str | None = None         # with country when stated
    port_of_discharge: str | None = None
    container_numbers: list[str] = []
    description_of_goods: str | None = None
    gross_weight: float | None = None          # kg; convert tonnes or lb
    incoterm: str | None = None                # 3-letter code only
    incoterm_place: str | None = None          # the named place, e.g. "Jebel Ali"
    freight_terms: Literal["prepaid", "collect"] | None = None
    shipped_on_board_date: str | None = None   # YYYY-MM-DD
    total_packages: int | None = None
    purchase_order_number: str | None = None   # when the BoL references one
```

#### `InvoiceFields`

```python
class InvoiceFields(BaseModel):
    invoice_number: str | None = None
    seller: str | None = None
    buyer: str | None = None
    invoice_date: str | None = None            # YYYY-MM-DD
    line_items: list[LineItem] = []
    total_value: float | None = None           # as stated; never summed by the model
    currency: str | None = None                # ISO 4217 code, never the symbol alone
    incoterm: str | None = None
    incoterm_place: str | None = None
    purchase_order_number: str | None = None
    seller_gstin: str | None = None            # India locale pack
    buyer_gstin: str | None = None
    seller_iec: str | None = None              # India locale pack; compared, not format-checked
    buyer_iec: str | None = None
```

#### `PackingListFields`

```python
class PackingListFields(BaseModel):
    total_packages: int | None = None
    total_weight: float | None = None          # gross, kg
    total_net_weight: float | None = None      # kg
    container_numbers: list[str] = []
    line_items: list[LineItem] = []
    invoice_number: str | None = None          # the invoice this list says it belongs to
    purchase_order_number: str | None = None
```

Extraction notes (units, normalisation) are specified in the Prompt Templates and are unchanged from v1 except where the new fields above add rules: dates to `YYYY-MM-DD`, weights to kg, `incoterm` to the 3-letter code, `incoterm_place` verbatim.

### 1.3 Source, Trust, and Packet Models

```python
class SourceRef(BaseModel):
    file_id: str
    page: int                          # 1-indexed within the file
    text_span: str                     # verbatim text as it appears, max 200 characters
    bbox: list[float] | None = None    # reserved; always null in v2

class ExtractionConfidence(BaseModel):
    field: str                         # canonical field name (key in the map)
    value: Any
    confidence: float                  # final: model confidence adjusted by grounding rules, then calibrated
    model_confidence: float            # raw, as reported by the model
    grounding: GroundingStatus
    source_refs: list[SourceRef] = []  # one per element for list fields
    rationale: str | None = None       # present when confidence < 0.7

class ExtractedDocument(BaseModel):
    fields: BoLFields | InvoiceFields | PackingListFields
    confidences: dict[str, ExtractionConfidence]   # keyed by canonical field name

class PacketFile(BaseModel):
    file_id: str
    filename: str
    sha256: str
    size_bytes: int
    page_count: int
    label: DocumentType | None = None    # set when the caller labelled the file (UI slots)
    has_text_layer: bool
    original_expires_at: datetime | None = None
    original_deleted: bool = False

class PageClassification(BaseModel):
    file_id: str
    page: int
    page_type: PageType
    confidence: float
    method: Literal["rules", "model", "label"]

class Document(BaseModel):
    document_id: str
    doc_type: DocumentType
    file_id: str
    page_start: int
    page_end: int
    classification_confidence: float     # minimum over its pages
    ignored: bool = False                # an extra document of a type already present
```

**Composite fields.** `container_numbers` and `line_items` have one `ExtractionConfidence` entry each. Their `confidence` is the minimum over elements and `source_refs` has one entry per element, in order. Line-item sub-fields are reachable by index in the trajectory but are not separate map keys.

**Confidence bands** (applied to the final `confidence`):

| Range | Meaning | Behaviour |
|---|---|---|
| `>= 0.9` | High | Proceed |
| `0.7 – 0.89` | Medium | Proceed; flag as warning context if the field is in a mismatch |
| `0.5 – 0.69` | Low | Planner should call `re_extract_field` before validating |
| `< 0.5` | Very low | Set `needs_human_review = true` |

**Grounding caps** (applied by code after extraction): `ungrounded` caps `confidence` at 0.4; `unverifiable_scanned` caps it at 0.7. Calibration is applied after the caps.

### 1.4 Reference Order Models (`schemas/reference.py`)

```python
class ReferenceLineItem(BaseModel):
    item_code: str | None = None
    description: str
    quantity: int
    unit_price: float
    unit_of_measure: str | None = None
    hs_code: str | None = None

class ReferenceOrder(BaseModel):
    reference_id: str                 # the ERP's own record name
    connector: str                    # "erpnext" | "mock"
    direction: Literal["inbound", "outbound"]
    order_number: str                 # the number printed on documents
    counterparty_name: str            # supplier (inbound) or customer (outbound)
    own_company_name: str             # buyer (inbound) or seller (outbound)
    currency: str
    incoterm: str | None = None       # when the ERP holds one
    order_date: str | None = None     # YYYY-MM-DD
    line_items: list[ReferenceLineItem]
    total_value: float
    fetched_at: datetime

class ReferenceOrderSummary(BaseModel):
    reference_id: str
    order_number: str
    counterparty_name: str
    direction: Literal["inbound", "outbound"]
    order_date: str | None = None
    total_value: float | None = None
    currency: str | None = None
```

Direction mapping for comparisons: for `inbound` orders, invoice `seller` ↔ `counterparty_name` and invoice `buyer` ↔ `own_company_name`; for `outbound`, the reverse.

### 1.5 Validation, Exception, Resolution, and Review Models (`schemas/audit.py`)

```python
class ValidationResult(BaseModel):
    check_id: str                     # from the catalogue in §5
    field: str                        # canonical field name
    doc_a: DocRef
    val_a: Any
    doc_b: DocRef | None = None
    val_b: Any = None
    status: ValidationStatus
    reason: str
    source_refs: list[SourceRef] = []

class Evidence(BaseModel):
    doc_a: DocRef
    val_a: Any
    ref_a: SourceRef | None = None
    doc_b: DocRef | None = None
    val_b: Any = None
    ref_b: SourceRef | None = None
    reference_id: str | None = None   # ERP record, when either side is "reference"

class Approval(BaseModel):
    approved_by: str
    approved_at: datetime
    edited: bool = False
    edited_message_body: str | None = None

class Resolution(BaseModel):
    resolution_id: str
    exception_id: str
    action: ResolutionAction
    addressee: Addressee
    message_subject: str
    message_body: str                 # drafted; never sent by FreightCheck
    rationale: str
    evidence_refs: list[SourceRef] = []
    similar_case_ids: list[str] = []
    prompt_version: str
    created_at: datetime
    approval: Approval | None = None

class Disposition(BaseModel):
    disposition_id: str
    exception_id: str
    decision: DispositionDecision
    note: str | None = None
    corrected_doc: DocumentType | None = None      # only when decision == corrected
    corrected_field: str | None = None
    corrected_value: Any = None
    decided_by: str
    decided_at: datetime
    review_seconds: float | None = None            # time spent, from the UI

class ExceptionRecord(BaseModel):
    exception_id: str
    check_id: str
    origin: ExceptionOrigin
    severity: ExceptionSeverity       # from the severity table (§5.2), never chosen by a model
    field: str
    description: str                  # for the Operator
    evidence: Evidence
    resolution: Resolution | None = None
    disposition: Disposition | None = None
    created_at: datetime

class AutoClearDecision(BaseModel):
    enabled: bool                     # the setting
    eligible: bool                    # all conditions met
    applied: bool                     # enabled and eligible
    reasons: list[str]                # which conditions failed, or why it cleared

class AuditReport(BaseModel):
    critical_count: int
    warning_count: int
    info_count: int
    passed_count: int
    skipped_count: int
    summary: str                      # one sentence
    reference_matched: bool | None    # null when no ERP connector is configured
    documents_found: list[DocumentType]
    auto_clear: AutoClearDecision
```

Disposition semantics for evaluation export: `accepted` labels the exception a true positive; `rejected` labels it a false positive; `corrected` labels it a false positive caused by an extraction error and adds a corrected-extraction label.

### 1.6 Trajectory, Usage, and Session Models (`schemas/agent.py`)

`ToolCall` and `PlannerDecision` are unchanged from v1 (fields: `tool_call_id`, `iteration`, `tool_name`, `args`, `result`, `started_at`, `completed_at`, `duration_ms`, `status`, `error`; and `iteration`, `chosen_tools`, `rationale`, `terminate`, `created_at`).

```python
class UsageRecord(BaseModel):
    call_id: str
    node: str                         # graph node or tool that made the call
    role: Literal["primary", "comparison", "generator", "embedding"]
    provider: str
    model: str
    prompt_name: str
    prompt_version: str
    input_tokens: int
    output_tokens: int
    latency_ms: int
    cost_usd: float                   # estimated from the versioned price table
    mode: Literal["live", "record", "replay"]
    at: datetime

class ErpSync(BaseModel):
    status: ErpSyncStatus = ErpSyncStatus.NOT_APPLICABLE
    connector: str | None = None
    reference_id: str | None = None
    idempotency_key: str | None = None
    last_attempt_at: datetime | None = None
    error: str | None = None

class NodeLogEntry(BaseModel):
    node: str                         # graph node that completed
    completed_at: datetime
    duration_ms: int

class ReviewCompletion(BaseModel):
    completed_by: str
    completed_at: datetime
    note: str | None = None

class AuditSession(BaseModel):
    session_id: str
    status: SessionStatus
    created_at: datetime
    completed_at: datetime | None = None
    resolved_at: datetime | None = None
    error_message: str | None = None

    # Intake
    source: IntakeSource = IntakeSource.UPLOAD
    data_class: DataClass = DataClass.SYNTHETIC
    parent_session_id: str | None = None
    idempotency_key: str | None = None
    files: list[PacketFile] = []
    page_classifications: list[PageClassification] = []
    documents: list[Document] = []

    # Extraction
    extracted_fields: dict[str, Any] = {}                  # keyed by DocumentType value
    extraction_confidence: dict[str, dict[str, ExtractionConfidence]] = {}
    reference_order: ReferenceOrder | None = None

    # Results
    validations: list[ValidationResult] = []               # all results, including matches and skips
    exceptions: list[ExceptionRecord] = []
    report: AuditReport | None = None

    # Working state between nodes (cleared by compile_report)
    plan: list[dict] = []                                  # queued tool calls
    resolutions_pending: list[Resolution] = []             # drafted, not yet merged into exceptions

    # Trajectory
    tool_calls: list[ToolCall] = []
    planner_decisions: list[PlannerDecision] = []
    iteration_count: int = 0
    needs_human_review: bool = False
    review_reasons: list[str] = []

    # Cost and versions
    usage: list[UsageRecord] = []
    tokens_used: int = 0
    cost_usd: float = 0.0
    elapsed_ms: int = 0
    prompt_versions: dict[str, str] = {}
    calibration_version: str | None = None

    erp_sync: ErpSync = ErpSync()
    node_log: list[NodeLogEntry] = []                      # one entry per completed node; feeds the event stream
    review_completed: ReviewCompletion | None = None       # set by the explicit review-complete action
    demo: bool = False                                     # seeded or created through demo mode
    eval_ref: str | None = None       # shipment id when produced by the eval harness
```

`needs_human_review` is true when any adjusted extraction confidence is below 0.5, document classification confidence is below 0.8, the planner escalated, or a budget ran out before the planner terminated. `review_reasons` holds one human-readable string per cause.

### 1.7 Operational Models (`schemas/ops.py`)

```python
class Job(BaseModel):
    job_id: str
    session_id: str
    state: JobState
    attempts: int = 0
    max_attempts: int = 2
    claimed_by: str | None = None
    lease_expires_at: datetime | None = None
    last_completed_node: str | None = None
    error: str | None = None
    created_at: datetime
    updated_at: datetime

class AuditLogEntry(BaseModel):          # append-only
    entry_id: str
    at: datetime
    actor_type: Literal["admin", "api_key", "system"]
    actor_id: str                        # "admin", key id, or "system"
    action: str                          # see list below
    session_id: str | None = None
    exception_id: str | None = None
    details: dict = {}                   # identifiers and counts only; never document text
```

`action` values: `disposition.recorded`, `resolution.approved`, `resolution.edited`, `erp.push_attempted`, `erp.pushed`, `erp.push_failed`, `session.originals_deleted`, `apikey.created`, `apikey.revoked`, `mcp.write`, `auto_clear.applied`, `auto_clear.revoked`, `retention.swept`, `review.opened`, `review.completed`, `session.rerun`, `study.result_recorded`.

```python
class ApiKeyRecord(BaseModel):
    key_id: str
    prefix: str                          # visible identifier
    secret_hash: str                     # the secret itself is never stored
    scope: Scope
    name: str
    created_at: datetime
    last_used_at: datetime | None = None
    revoked_at: datetime | None = None

class WebhookSubscription(BaseModel):
    subscription_id: str
    url: str
    events: list[str]                    # audit.completed, audit.failed, review.required,
                                         # resolution.approved, erp.pushed, erp.push_failed
    signing_secret_encrypted: str        # encrypted with an application key from the environment
    active: bool = True
    created_at: datetime

class WebhookDelivery(BaseModel):
    delivery_id: str
    subscription_id: str
    event: str
    session_id: str | None = None
    attempt: int
    status: Literal["pending", "delivered", "failed"]
    http_status: int | None = None
    next_attempt_at: datetime | None = None
    at: datetime

class OriginalRecord(BaseModel):
    original_id: str
    session_id: str
    file_id: str
    object_key: str
    size_bytes: int
    sha256: str
    expires_at: datetime | None
    deleted_at: datetime | None = None

class PushOutcome(BaseModel):            # what the ERP connector may write
    session_id: str
    reference_id: str
    note_text: str                       # built from structured data; no free document text
    status_value: str                    # FreightCheck's own status field value

class PushResult(BaseModel):
    ok: bool
    note_id: str | None = None
    already_applied: bool = False
    error: str | None = None

class ConnectorHealth(BaseModel):
    connector: str
    ok: bool
    detail: str | None = None

class ResolvedCase(BaseModel):
    case_id: str
    origin: Literal["approved", "seed_synthetic"]
    tier: DataTier
    check_id: str
    field: str
    severity: ExceptionSeverity
    summary_text: str                    # built from structured fields by template; contains no party names
    resolution_action: ResolutionAction
    addressee: Addressee
    embedding: list[float]
    embedding_model: str
    session_id: str | None = None
    created_at: datetime

class EvalRunRecord(BaseModel):
    run_id: str
    created_at: datetime
    git_sha: str
    tier: DataTier
    split: Literal["dev", "test", "comparison_subset", "adversarial"]
    dataset_version: str
    manifest_hash: str
    mode: Literal["live", "replay"]
    models: dict[str, str]               # role → provider/model
    prompt_versions: dict[str, str]
    calibration_version: str | None
    suites: dict[str, dict]              # suite → {metrics, thresholds, passed}
    baselines: dict[str, dict] | None = None
    reliability_table: list[dict] | None = None
    cost_usd_total: float
    passed: bool
```

### 1.8 API Models (`schemas/api.py`)

Request and response bodies are defined in the API Contract and must be composed from the models above. The core shapes that other documents rely on:

```python
class RejectedFile(BaseModel):
    filename: str
    reason: str                          # names the limit or problem

class UploadResponse(BaseModel):
    session_id: str
    status: SessionStatus                # "received"
    files_received: list[PacketFile]
    files_rejected: list[RejectedFile]
    message: str

class AuditRequest(BaseModel):
    session_id: str
    reference_order_id: str | None = None   # operator-linked ERP record

class AuditResponse(BaseModel):
    session_id: str
    status: SessionStatus
    message: str
    created_at: datetime

class SessionSummary(BaseModel):
    session_id: str
    status: SessionStatus
    source: IntakeSource
    data_class: DataClass
    created_at: datetime
    completed_at: datetime | None = None
    critical_count: int | None = None
    warning_count: int | None = None
    info_count: int | None = None
    needs_human_review: bool = False
    iteration_count: int = 0
    erp_sync_status: ErpSyncStatus = ErpSyncStatus.NOT_APPLICABLE
    auto_cleared: bool = False
    identifiers: dict[str, str | None] = {}     # bill_of_lading_number, invoice_number, purchase_order_number (document-derived: untrusted)
    undispositioned_count: int | None = None    # warning/critical exceptions without a Disposition

class SessionListResponse(BaseModel):
    sessions: list[SessionSummary]
    total: int

class TrajectoryResponse(BaseModel):
    session_id: str
    status: SessionStatus
    iteration_count: int
    planner_decisions: list[PlannerDecision]
    tool_calls: list[ToolCall]
    usage: list[UsageRecord]
    tokens_used: int
    cost_usd: float
    elapsed_ms: int
```

**Untrusted text.** Any API or MCP response that carries text originating in a document (`text_span`, extracted string values, exception descriptions built from them) is returned in fields documented as untrusted. The API Contract and MCP Server Spec name those fields; consumers must treat them as data, never as instructions.

---

## 2. LangGraph Agent State (`agent/graph.py`)

```python
class AgentState(TypedDict):
    # ---- Input ----
    session_id: str
    data_class: str                              # "synthetic" | "real"
    files: list[dict]                            # PacketFile dicts
    page_texts: dict[str, list[str]]             # file_id → text layer per page ("" when none)

    # ---- Classification ----
    page_classifications: list[dict]
    documents: list[dict]                        # Document dicts

    # ---- Extraction ----
    extracted_fields: dict[str, Any]             # keyed by DocumentType value
    extraction_confidence: dict[str, dict[str, dict]]   # ExtractionConfidence dicts

    # ---- Reference ----
    reference_order: dict | None

    # ---- Planner and trajectory ----
    plan: list[str]
    tool_calls: list[dict]
    planner_decisions: list[dict]
    iteration_count: int

    # ---- Accumulators ----
    validations: list[dict]
    exceptions: list[dict]
    resolutions: list[dict]                      # merged into exceptions at compile_report

    # ---- Terminal ----
    report: dict | None
    auto_cleared: bool
    needs_human_review: bool
    review_reasons: list[str]

    # ---- Control (transient, never persisted) ----
    resume_from: str | None                      # node to start at when a job resumes; see LangGraph Flow §7

    # ---- Cost and errors ----
    usage: list[dict]
    tokens_used: int
    cost_usd: float
    elapsed_ms: int
    error: str | None
    status: Literal["received", "processing", "complete", "awaiting_review", "failed", "resolved"]
```

Rules (v1 rules retained):
- Nodes never mutate state; they return a partial dict.
- All models are serialised to dicts before entering state.
- `error` is checked at the start of every node; if set, the node routes to `compile_report`.
- `iteration_count` is incremented by `plan_validations` only.
- `plan` is drained by `execute_tool`.
- `resolved` is never set by the graph; only the review service sets it.
- `page_texts` and `resume_from` are transient: they are not checkpointed and are rebuilt when a job resumes.
- State is checkpointed to the session after every node.

---

## 3. MongoDB Schemas

### 3.1 `audit_sessions`

The document mirrors `AuditSession` field for field. Abbreviated shape:

```json
{
  "_id": "<ObjectId>",
  "session_id": "<uuid4>",
  "status": "received | processing | complete | awaiting_review | failed | resolved",
  "created_at": "<ISODate>", "completed_at": "<ISODate>|null", "resolved_at": "<ISODate>|null",
  "error_message": "<string>|null",

  "source": "upload | email | api | mcp",
  "data_class": "synthetic | real",
  "parent_session_id": "<uuid4>|null",
  "idempotency_key": "<string>|null",
  "files": [ { "file_id": "...", "filename": "...", "sha256": "...", "size_bytes": 0, "page_count": 0,
               "label": "bol|invoice|packing_list|null", "has_text_layer": true,
               "original_expires_at": "<ISODate>|null", "original_deleted": false } ],
  "page_classifications": [ { "file_id": "...", "page": 1, "page_type": "bol", "confidence": 0.97, "method": "rules" } ],
  "documents": [ { "document_id": "...", "doc_type": "bol", "file_id": "...", "page_start": 1, "page_end": 2,
                   "classification_confidence": 0.95, "ignored": false } ],

  "extracted_fields": { "bol": { "...": "..." }, "invoice": { "...": "..." }, "packing_list": { "...": "..." } },
  "extraction_confidence": {
    "bol": { "<field>": { "field": "...", "value": "...", "confidence": 0.91, "model_confidence": 0.95,
                          "grounding": "grounded",
                          "source_refs": [ { "file_id": "...", "page": 1, "text_span": "...", "bbox": null } ],
                          "rationale": null } }
  },
  "reference_order": { "...": "ReferenceOrder" },

  "validations": [ { "check_id": "total_weight", "field": "total_weight", "doc_a": "bol", "val_a": 12400.0,
                     "doc_b": "packing_list", "val_b": 12403.0, "status": "match", "reason": "...", "source_refs": [] } ],
  "exceptions": [ { "exception_id": "...", "check_id": "...", "origin": "rule", "severity": "critical",
                    "field": "...", "description": "...", "evidence": { "...": "Evidence" },
                    "resolution": { "...": "Resolution" }, "disposition": null, "created_at": "<ISODate>" } ],
  "report": { "critical_count": 0, "warning_count": 0, "info_count": 0, "passed_count": 0, "skipped_count": 0,
              "summary": "...", "reference_matched": true, "documents_found": ["bol","invoice","packing_list"],
              "auto_clear": { "enabled": false, "eligible": false, "applied": false, "reasons": [] } },

  "plan": [ { "tool_name": "...", "args": {} } ],
  "resolutions_pending": [ { "...": "Resolution" } ],
  "tool_calls": [ "...v1 shape..." ],
  "planner_decisions": [ "...v1 shape..." ],
  "iteration_count": 0, "needs_human_review": false, "review_reasons": [],

  "usage": [ { "...": "UsageRecord" } ],
  "tokens_used": 0, "cost_usd": 0.0, "elapsed_ms": 0,
  "prompt_versions": { "planner": "v2", "...": "..." }, "calibration_version": "<string>|null",

  "erp_sync": { "status": "not_applicable", "connector": null, "reference_id": null,
                "idempotency_key": null, "last_attempt_at": null, "error": null },
  "node_log": [ { "node": "extract_all", "completed_at": "<ISODate>", "duration_ms": 14600 } ],
  "review_completed": { "completed_by": "...", "completed_at": "<ISODate>", "note": null },
  "demo": false,
  "eval_ref": "<string>|null"
}
```

### 3.2 Other collections

Each document mirrors the Pydantic model of the same name in §1.7: `jobs` (`Job`), `audit_log` (`AuditLogEntry`), `api_keys` (`ApiKeyRecord`), `webhook_subscriptions`, `webhook_deliveries`, `originals` (`OriginalRecord`), `resolved_cases` (`ResolvedCase`), `eval_runs` (`EvalRunRecord`). `intake_state` holds `{ "mailbox": "<id>", "last_uid": <int>, "processed_message_ids": ["..."], "recent_errors": ["..."] }`. Demo and test support: `mock_erp_orders` (seeded `ReferenceOrder`s), `mock_erp_notes` (notes and statuses pushed to the mock connector, with a TTL), `study_results` (review-time study rows; HITL Review Spec §8).

### 3.3 Indexes

```javascript
db.audit_sessions.createIndex({ session_id: 1 }, { unique: true })
db.audit_sessions.createIndex({ created_at: -1 })
db.audit_sessions.createIndex({ status: 1, created_at: -1 })
db.audit_sessions.createIndex({ parent_session_id: 1 })
db.audit_sessions.createIndex({ idempotency_key: 1 }, { sparse: true })
db.jobs.createIndex({ state: 1, lease_expires_at: 1 })
db.jobs.createIndex({ session_id: 1 })
db.audit_log.createIndex({ session_id: 1, at: 1 })
db.api_keys.createIndex({ key_id: 1 }, { unique: true })
db.originals.createIndex({ expires_at: 1 })
db.eval_runs.createIndex({ tier: 1, created_at: -1 })
// resolved_cases: Atlas Vector Search index on `embedding`, filterable on check_id and severity
```

`audit_log` is append-only: the application exposes no update or delete operation on it.

---

## 4. Frontend TypeScript Interfaces

Defined in `frontend/src/types/index.ts`. They mirror the API response shapes exactly. Enums become string unions.

```typescript
export type SessionStatus = "received" | "processing" | "complete" | "awaiting_review" | "failed" | "resolved"
export type ExceptionSeverity = "critical" | "warning" | "info"
export type DocumentType = "bol" | "invoice" | "packing_list"
export type DocRef = DocumentType | "reference"
export type ExceptionOrigin = "rule" | "semantic" | "planner" | "system"
export type GroundingStatus = "grounded" | "ungrounded" | "unverifiable_scanned" | "not_applicable"
export type ResolutionAction =
  | "request_amended_invoice" | "request_amended_packing_list" | "request_bl_amendment"
  | "accept_within_tolerance" | "hold_shipment" | "escalate"
export type Addressee = "seller" | "shipper" | "carrier" | "forwarder" | "internal"
export type DispositionDecision = "accepted" | "corrected" | "rejected"
export type DataClass = "synthetic" | "real"
export type IntakeSource = "upload" | "email" | "api" | "mcp"
export type ErpSyncStatus = "not_applicable" | "pending" | "pushed" | "failed"
export type ToolCallStatus = "success" | "error"

export interface SourceRef { file_id: string; page: number; text_span: string; bbox: number[] | null }

export interface ExtractionConfidence {
  field: string
  value: unknown
  confidence: number
  model_confidence: number
  grounding: GroundingStatus
  source_refs: SourceRef[]
  rationale: string | null
}

export interface LineItem {
  description: string | null; quantity: number | null; unit_price: number | null
  net_weight: number | null; hs_code: string | null; unit_of_measure: string | null
  line_total: number | null; package_count: number | null; item_code: string | null
}

export interface BoLFields {
  bill_of_lading_number: string | null; shipper: string | null; consignee: string | null
  vessel_name: string | null; port_of_loading: string | null; port_of_discharge: string | null
  container_numbers: string[]; description_of_goods: string | null; gross_weight: number | null
  incoterm: string | null; incoterm_place: string | null; freight_terms: "prepaid" | "collect" | null
  shipped_on_board_date: string | null; total_packages: number | null; purchase_order_number: string | null
}

export interface InvoiceFields {
  invoice_number: string | null; seller: string | null; buyer: string | null; invoice_date: string | null
  line_items: LineItem[]; total_value: number | null; currency: string | null
  incoterm: string | null; incoterm_place: string | null; purchase_order_number: string | null
  seller_gstin: string | null; buyer_gstin: string | null; seller_iec: string | null; buyer_iec: string | null
}

export interface PackingListFields {
  total_packages: number | null; total_weight: number | null; total_net_weight: number | null
  container_numbers: string[]; line_items: LineItem[]
  invoice_number: string | null; purchase_order_number: string | null
}

export interface PacketFile {
  file_id: string; filename: string; sha256: string; size_bytes: number; page_count: number
  label: DocumentType | null; has_text_layer: boolean
  original_expires_at: string | null; original_deleted: boolean
}

export interface DocumentRecord {
  document_id: string; doc_type: DocumentType; file_id: string
  page_start: number; page_end: number; classification_confidence: number; ignored: boolean
}

export interface ReferenceLineItem {
  item_code: string | null; description: string; quantity: number; unit_price: number
  unit_of_measure: string | null; hs_code: string | null
}
export interface ReferenceOrder {
  reference_id: string; connector: string; direction: "inbound" | "outbound"; order_number: string
  counterparty_name: string; own_company_name: string; currency: string; incoterm: string | null
  order_date: string | null; line_items: ReferenceLineItem[]; total_value: number; fetched_at: string
}

export interface ValidationResult {
  check_id: string; field: string; doc_a: DocRef; val_a: unknown; doc_b: DocRef | null; val_b: unknown
  status: "match" | "minor_mismatch" | "critical_mismatch" | "skipped"; reason: string; source_refs: SourceRef[]
}

export interface Evidence {
  doc_a: DocRef; val_a: unknown; ref_a: SourceRef | null
  doc_b: DocRef | null; val_b: unknown; ref_b: SourceRef | null
  reference_id: string | null
}

export interface Approval { approved_by: string; approved_at: string; edited: boolean; edited_message_body: string | null }
export interface Resolution {
  resolution_id: string; exception_id: string; action: ResolutionAction; addressee: Addressee
  message_subject: string; message_body: string; rationale: string
  evidence_refs: SourceRef[]; similar_case_ids: string[]; prompt_version: string
  created_at: string; approval: Approval | null
}
export interface Disposition {
  disposition_id: string; exception_id: string; decision: DispositionDecision; note: string | null
  corrected_doc: DocumentType | null; corrected_field: string | null; corrected_value: unknown
  decided_by: string; decided_at: string; review_seconds: number | null
}
export interface ExceptionRecord {
  exception_id: string; check_id: string; origin: ExceptionOrigin; severity: ExceptionSeverity
  field: string; description: string; evidence: Evidence
  resolution: Resolution | null; disposition: Disposition | null; created_at: string
}

export interface AutoClearDecision { enabled: boolean; eligible: boolean; applied: boolean; reasons: string[] }
export interface AuditReport {
  critical_count: number; warning_count: number; info_count: number; passed_count: number; skipped_count: number
  summary: string; reference_matched: boolean | null; documents_found: DocumentType[]; auto_clear: AutoClearDecision
}

export interface ToolCall { /* unchanged from v1 */ }
export interface PlannerDecision { /* unchanged from v1 */ }
export interface UsageRecord {
  call_id: string; node: string; role: "primary" | "comparison" | "generator" | "embedding"
  provider: string; model: string; prompt_name: string; prompt_version: string
  input_tokens: number; output_tokens: number; latency_ms: number; cost_usd: number
  mode: "live" | "record" | "replay"; at: string
}
export interface NodeLogEntry { node: string; completed_at: string; duration_ms: number }
export interface ReviewCompletion { completed_by: string; completed_at: string; note: string | null }
export interface ErpSync {
  status: ErpSyncStatus; connector: string | null; reference_id: string | null
  idempotency_key: string | null; last_attempt_at: string | null; error: string | null
}

export interface AuditSession {
  session_id: string; status: SessionStatus; created_at: string; completed_at: string | null
  resolved_at: string | null; error_message: string | null
  source: IntakeSource; data_class: DataClass; parent_session_id: string | null
  files: PacketFile[]; documents: DocumentRecord[]
  extracted_fields: { bol?: BoLFields; invoice?: InvoiceFields; packing_list?: PackingListFields }
  extraction_confidence: {
    bol?: Record<string, ExtractionConfidence>; invoice?: Record<string, ExtractionConfidence>
    packing_list?: Record<string, ExtractionConfidence>
  }
  reference_order: ReferenceOrder | null
  validations: ValidationResult[]; exceptions: ExceptionRecord[]; report: AuditReport | null
  tool_calls: ToolCall[]; planner_decisions: PlannerDecision[]; iteration_count: number
  needs_human_review: boolean; review_reasons: string[]
  usage: UsageRecord[]; tokens_used: number; cost_usd: number; elapsed_ms: number
  erp_sync: ErpSync
  node_log: NodeLogEntry[]
  review_completed: ReviewCompletion | null
  demo: boolean
}

export interface SessionSummary {
  session_id: string; status: SessionStatus; source: IntakeSource; data_class: DataClass
  created_at: string; completed_at: string | null
  critical_count: number | null; warning_count: number | null; info_count: number | null
  needs_human_review: boolean; iteration_count: number
  erp_sync_status: ErpSyncStatus; auto_cleared: boolean
  identifiers: Record<string, string | null>; undispositioned_count: number | null
}
export interface SessionListResponse { sessions: SessionSummary[]; total: number }
```

---

## 5. Validation Catalogue

The catalogue of checks available to the planner and to the deterministic floor. It is not a fixed sequence: the planner chooses what to run. `check_id` values are canonical and must never be abbreviated or renamed. `field` values in `ValidationResult` and `ExceptionRecord` use the canonical field names below; `field` may repeat across checks (for example `incoterm`), `check_id` may not.

If an input a check needs is `null` or its Document is absent, the check returns `skipped` with the reason. A skipped check raises no Exception.

### 5.1 Checks

**Cross-document**

| `check_id` | `field` | Compares | Method | Tool |
|---|---|---|---|---|
| `incoterm` | `incoterm` | BoL ↔ Invoice | Exact, uppercased | `validate_field_match` |
| `shipper_seller` | `shipper_seller` | BoL shipper ↔ Invoice seller | Semantic | `validate_field_semantic` |
| `consignee_buyer` | `consignee_buyer` | BoL consignee ↔ Invoice buyer | Semantic | `validate_field_semantic` |
| `total_quantity` | `total_quantity` | Invoice Σ quantity ↔ Packing List Σ quantity | Exact integer | `validate_field_match` |
| `total_weight` | `total_weight` | BoL gross_weight ↔ Packing List total_weight | Banded (§6) | `validate_field_match` |
| `container_numbers` | `container_numbers` | BoL ↔ Packing List | Set equality, normalised | `check_container_consistency` |
| `description_of_goods` | `description_of_goods` | BoL description ↔ Invoice line descriptions | Semantic | `validate_field_semantic` |
| `package_count` | `package_count` | BoL total_packages ↔ Packing List total_packages | Exact integer | `validate_field_match` |
| `invoice_reference` | `invoice_number` | Packing List invoice_number ↔ Invoice invoice_number | Exact, normalised | `validate_field_match` |
| `purchase_order_number` | `purchase_order_number` | Any two documents that state one | Exact, normalised | `validate_field_match` |
| `date_order` | `invoice_date` | Invoice invoice_date vs BoL shipped_on_board_date | Rule (see Validation Rules) | `check_date_consistency` |
| `invoice_total_vs_line_items` | `invoice_total_vs_line_items` | Invoice total_value ↔ Σ(quantity × unit_price) | Banded (§6) | `check_arithmetic` |
| `line_total_arithmetic` | `line_total` | Each line: quantity × unit_price ↔ line_total | Banded (§6) | `check_arithmetic` |
| `net_gross_weight` | `total_net_weight` | Packing List net ≤ gross, and Σ line net ≈ total net | Rule | `check_arithmetic` |
| `incoterm_port_plausibility` | `incoterm_port_plausibility` | Invoice incoterm and place ↔ BoL ports | Rule | `check_incoterm_port_plausibility` |
| `incoterm_freight_terms` | `freight_terms` | BoL freight_terms ↔ invoice incoterm | Rule | `check_incoterm_port_plausibility` |
| `container_number_format` | `container_numbers` | Every container number | ISO 6346 check digit | `check_container_number_format` |
| `currency_seller_plausibility` | `currency` | Invoice currency ↔ seller country | Heuristic, never above info | `validate_field_semantic` |
| `hs_code_format` | `hs_code` | Every printed HS code | Format | `check_hs_code` |
| `hs_code_consistency` | `hs_code` | Invoice lines ↔ Packing List lines (matched lines) | Exact after normalisation | `check_hs_code` |
| `gstin_checksum` | `seller_gstin` / `buyer_gstin` | Each GSTIN | Format and check character | `check_gstin_checksum` |

**Against the Reference Order** (skipped when no Reference Order exists)

| `check_id` | `field` | Compares | Method | Tool |
|---|---|---|---|---|
| `ref_parties` | `ref_parties` | Invoice seller and buyer ↔ order counterparty and own company (by direction) | Semantic | `validate_against_reference` |
| `ref_currency` | `currency` | Invoice currency ↔ order currency | Exact | `validate_against_reference` |
| `ref_incoterm` | `incoterm` | Invoice incoterm ↔ order incoterm | Exact, uppercased | `validate_against_reference` |
| `ref_line_item_set` | `line_items` | Which invoiced lines exist in the order, and which ordered lines are invoiced | Matching (see Validation Rules) | `validate_against_reference` |
| `ref_quantity` | `quantity` | Per matched line: invoiced ↔ ordered | Directional exact | `validate_against_reference` |
| `ref_unit_price` | `unit_price` | Per matched line | Banded (§6) | `validate_against_reference` |
| `ref_total_value` | `total_value` | Invoice total ↔ Σ(invoiced quantity × order unit price) | Banded (§6) | `validate_against_reference` |
| `ref_hs_code` | `hs_code` | Per matched line, when the order holds one | Exact after normalisation | `validate_against_reference` |

**System** (raised by the pipeline, not chosen by the planner)

| `check_id` | Meaning |
|---|---|
| `missing_required_document` | One of the three Document types is absent from the packet |
| `document_type_mismatch` | A labelled file's detected type differs from its label |
| `duplicate_document_type` | More than one Document of a type; the first by page order is audited, the rest are `ignored` |
| `document_type_uncertain` | Classification confidence below 0.8 (also sets review) |
| `field_missing` | A field in `REQUIRED_PRESENCE` (§7) is `null` in a Document that is present |
| `reference_order_not_found` | A connector is configured but no matching order was found |
| `planner_flag` | Exception raised by the planner through `flag_exception` (`origin = planner`) |

### 5.2 Severity table

Severity is a lookup on (`check_id`, status). **No model chooses a severity** (ADR 0001). `—` means the check never returns that status. A `match` or `skipped` result never raises an Exception.

| `check_id` | `critical_mismatch` → | `minor_mismatch` → |
|---|---|---|
| `incoterm` | critical | — |
| `shipper_seller` | critical | info |
| `consignee_buyer` | critical | info |
| `total_quantity` | critical | — |
| `total_weight` | critical | warning |
| `container_numbers` | critical | — |
| `description_of_goods` | critical | info |
| `package_count` | critical | — |
| `invoice_reference` | warning | — |
| `purchase_order_number` | warning | — |
| `date_order` | warning | — |
| `invoice_total_vs_line_items` | critical | warning |
| `line_total_arithmetic` | critical | warning |
| `net_gross_weight` | warning | — |
| `incoterm_port_plausibility` | critical | warning |
| `incoterm_freight_terms` | warning | — |
| `container_number_format` | warning | — |
| `currency_seller_plausibility` | info | — |
| `hs_code_format` | warning | — |
| `hs_code_consistency` | warning | — |
| `gstin_checksum` | warning | — |
| `ref_parties` | critical | info |
| `ref_currency` | critical | — |
| `ref_incoterm` | critical | — |
| `ref_line_item_set` | critical (invoiced line not in order) | warning (ordered line not invoiced) |
| `ref_quantity` | critical (more than ordered) | warning (less than ordered) |
| `ref_unit_price` | critical | warning |
| `ref_total_value` | critical | warning |
| `ref_hs_code` | warning | — |
| `missing_required_document` | critical | — |
| `document_type_mismatch` | warning | — |
| `duplicate_document_type` | warning | — |
| `document_type_uncertain` | info | — |
| `field_missing` | warning | — |
| `reference_order_not_found` | info | — |
| `planner_flag` | planner-chosen, capped at warning | — |

The table is implemented once in code (`validation/severity.py`). A unit test fails if any `check_id` in §5.1 lacks an entry, and a second test fails if code can emit a severity that differs from this table.

---

## 6. Validation Tolerance Rules

All values are **initial defaults**, held in one configuration module and changed there only. They should be reviewed with a freight practitioner before any real-document use.

| Quantity | `match` | `minor_mismatch` | `critical_mismatch` |
|---|---|---|---|
| Weight (BoL gross ↔ Packing List gross) | \|Δ\| ≤ max(0.5 kg, 0.1% of the larger value) | ≤ 1% of the larger value | greater |
| Invoice arithmetic (total and line totals) | \|Δ\| ≤ 0.01 + 0.005 × number of lines | ≤ max(1.00, 0.1% of the larger value) | greater |
| Unit price against the Reference Order | \|Δ\| ≤ 0.01 | ≤ 0.5% | greater |
| Total value against the Reference Order | \|Δ\| ≤ 0.01 + 0.005 × number of lines | ≤ 0.5% | greater |
| Quantity (document ↔ document) | equal | — | any difference |
| Quantity against the Reference Order | equal | invoiced less than ordered | invoiced more than ordered |
| Codes (incoterm, currency, invoice and PO numbers) | equal after normalisation | — | different |
| Container numbers | equal as sets after normalisation | — | different |
| Names and descriptions | semantic validator returns `match` | semantic validator returns `minor_mismatch` | semantic validator returns `critical_mismatch` |

**v1 correction.** v1 stated a weight tolerance of ±0.5 kg but also expected a 12,400 kg versus 12,403 kg difference to pass. These contradicted each other. Under the rule above that pair is a `match` (3 kg ≤ 12.4 kg), and 12,400 versus 13,200 (6.4%) is `critical_mismatch`.

---

## 7. Field Criticality

Two sets, used by auto-clear, the extraction eval, and the `field_missing` check.

**`CRITICAL_FIELDS`** — fields whose extraction accuracy is a headline metric and whose confidence gates auto-clear:

| Document | Fields |
|---|---|
| `bol` | `bill_of_lading_number`, `shipper`, `consignee`, `port_of_loading`, `port_of_discharge`, `container_numbers`, `gross_weight` |
| `invoice` | `invoice_number`, `seller`, `buyer`, `invoice_date`, `line_items`, `total_value`, `currency`, `incoterm` |
| `packing_list` | `total_packages`, `total_weight`, `container_numbers`, `line_items` |

**`REQUIRED_PRESENCE`** — fields that a normal document of that type always states; a `null` raises `field_missing`:

| Document | Fields |
|---|---|
| `bol` | `bill_of_lading_number`, `shipper`, `consignee`, `container_numbers`, `gross_weight` |
| `invoice` | `invoice_number`, `seller`, `buyer`, `line_items`, `total_value`, `currency`, `incoterm` |
| `packing_list` | `total_packages`, `total_weight`, `container_numbers` |

A BoL that does not state an incoterm is normal and raises nothing; the `incoterm` check is simply skipped.

---

## 8. Container Number Examples

Fixtures and docs must use container numbers whose check digit is valid under ISO 6346. v1 examples `MSCU1234565` and `MSCU1234567` are **not** valid. Use:

| Number | Valid |
|---|---|
| `MSCU1234566` | yes |
| `CSQU3054383` | yes |
| `TCLU9876543` | yes |
| `MSCU1234565` | no (check digit should be 6) |
