# FreightCheck — LangGraph Flow Spec

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)

---

## Purpose

The authoritative, node-by-node definition of the FreightCheck agent graph. System Design §5 gives the picture; this spec is the implementation contract. When building the agent, implement against this document.

Read first: **Data Models** (for `AgentState` and every type), **Validation Rules Spec** (for what each tool computes), **Prompt Templates** (for every model call), and **Error Handling** (for what each node does on failure).

### What changed from v1

| Area | Change |
|---|---|
| Graph | Adds `classify_and_split`, `fetch_reference`, `recommend_resolutions`; an entry router so a job can resume at any node |
| Input | Files and per-page text layers replace three raw text strings |
| Extraction | Native PDF reading, source references, grounding checks, calibration |
| Tools | 13 planner tools. Catalogue tools take a single `check_id` argument instead of free-form field and document arguments |
| Exceptions | Tools return results; `execute_tool` builds exceptions through the severity table. Only `flag_exception` writes an exception itself |
| Floor | A named function, run at the start of `recommend_resolutions` and confirmed in `compile_report` |
| Checkpointing | Node-level resume driven by the application, with transient state rebuilt from the original files |
| Running | A job runner with leases replaces a fire-and-forget background task |

---

## 1. Graph Definition

```python
# backend/src/freightcheck/agent/graph.py

def build_graph():
    g = StateGraph(AgentState)

    g.add_node("classify_and_split", classify_and_split)
    g.add_node("extract_all", extract_all)
    g.add_node("fetch_reference", fetch_reference)
    g.add_node("plan_validations", plan_validations)
    g.add_node("execute_tool", execute_tool)
    g.add_node("reflect", reflect)
    g.add_node("recommend_resolutions", recommend_resolutions)
    g.add_node("compile_report", compile_report)

    g.add_conditional_edges(START, route_start, {
        "classify_and_split": "classify_and_split",
        "extract_all": "extract_all",
        "fetch_reference": "fetch_reference",
        "plan_validations": "plan_validations",
        "execute_tool": "execute_tool",
        "reflect": "reflect",
        "recommend_resolutions": "recommend_resolutions",
        "compile_report": "compile_report",
    })

    g.add_conditional_edges("classify_and_split", route_after_classify,
                            {"continue": "extract_all", "terminate": "compile_report"})
    g.add_edge("extract_all", "fetch_reference")
    g.add_edge("fetch_reference", "plan_validations")
    g.add_edge("plan_validations", "execute_tool")
    g.add_edge("execute_tool", "reflect")
    g.add_conditional_edges("reflect", route_from_reflect, {
        "continue": "plan_validations",
        "resolve": "recommend_resolutions",
        "terminate": "compile_report",
    })
    g.add_edge("recommend_resolutions", "compile_report")
    g.add_edge("compile_report", END)

    return g.compile()
```

The graph is compiled once at module load and reused. Per-session state is passed to `graph.ainvoke(initial_state)`. **The graph has no LangGraph checkpointer.** Persistence is the application's job (§7).

### Edges

| From | To | Condition |
|---|---|---|
| `START` | the node named by `route_start` | `resume_from` (default `classify_and_split`) |
| `classify_and_split` | `extract_all` | `route_after_classify() == "continue"` |
| `classify_and_split` | `compile_report` | `"terminate"`: `error` is set, or no page could be typed |
| `extract_all` | `fetch_reference` | unconditional |
| `fetch_reference` | `plan_validations` | unconditional |
| `plan_validations` | `execute_tool` | unconditional |
| `execute_tool` | `reflect` | unconditional |
| `reflect` | `plan_validations` | `"continue"` |
| `reflect` | `recommend_resolutions` | `"resolve"` |
| `reflect` | `compile_report` | `"terminate"` (`error` is set) |
| `recommend_resolutions` | `compile_report` | unconditional |
| `compile_report` | `END` | unconditional |

`extract_all` fans out internally (one model call per Document, in parallel) but presents as one node.

---

## 2. Nodes

Every node follows §6 (reducers): it returns a partial state update and never mutates state. Every node begins with `if state.get("error"): return {}` unless this section says otherwise, so a failure upstream passes through to `compile_report` without more work.

Timing: each node adds its own wall-clock time to `elapsed_ms` and its tokens to `tokens_used`, and appends one `UsageRecord` per model call to `usage` (the LLM layer produces the records; nodes pass them through).

### 2.1 `classify_and_split`

**Purpose**: type every page and group pages into Documents.

**Inputs**: `files`, `page_texts`, `data_class`.

**Procedure**:

1. **Labelled files.** A file with a `label` (UI slot upload) gets every page typed as that label, method `label`, confidence 1.0. Rules still run on it to detect a conflict (step 4).
2. **Rules pass** over every unlabelled page that has a text layer. Score the page's normalised text against the keyword table (below). A page is *decided* when its top score is at least 5 and exceeds the second-best by at least 3; confidence = `min(0.99, 0.60 + 0.05 × top_score)`. A page with fewer than 5 words and no images is decided as `other`, confidence 0.95.
3. **Model fallback** for every page still undecided, including all pages with no text layer. All undecided pages of a packet go in **one** call (up to 12 pages; more are split into calls of 12), with the page numbers and the types and confidences of decided pages as context (`PAGE_CLASSIFIER_V2`). The model returns a type and confidence per page.
4. **Conflict check.** For a labelled file whose rules-detected type (top score ≥ 5) differs from its label, record a `document_type_mismatch` Exception (warning). The **label wins** for extraction.
5. **Group.** Consecutive pages of the same type within a file become one Document. A type that appears again after a different type's pages starts a new Document of that type. Pages typed `other` between two pages of the same type do not split it; the Document's range spans them, and extraction later sends only pages of the Document's type. A Document's `classification_confidence` is the minimum over its pages.
6. **Duplicates.** If more than one Document has the same type, the first by (file order, page) is audited; the others get `ignored = true` and a `duplicate_document_type` Exception (warning).
7. **Missing types.** For each of the three types with no non-ignored Document, raise `missing_required_document` (critical).
8. **Uncertainty.** If any audited Document's classification confidence is below 0.8, raise `document_type_uncertain` (info) and set `needs_human_review` with reason `document_type_uncertain: <type> pages <a>–<b>`.

**Keyword table** (initial; tuned on `dev`; lives in `agent/classify_rules.py`). Matching is on `norm_text`. A *title phrase* scores 5, any other keyword 1 per distinct keyword.

| Type | Title phrases | Keywords |
|---|---|---|
| `bol` | `bill of lading`, `ocean bill`, `sea waybill` | `shipper`, `consignee`, `notify party`, `vessel`, `voyage`, `port of loading`, `port of discharge`, `shipped on board`, `freight prepaid`, `freight collect`, `container no` |
| `invoice` | `commercial invoice`, `tax invoice`, `export invoice`, `proforma invoice` | `invoice no`, `invoice date`, `unit price`, `amount`, `total`, `seller`, `buyer`, `terms of payment`, `currency` |
| `packing_list` | `packing list`, `packing slip` | `package`, `carton`, `gross weight`, `net weight`, `dimensions`, `measurement`, `marks and numbers`, `pallet` |

(`proforma invoice` is typed as an invoice; the Commercial Invoice check does not distinguish it in v2.)

**Outputs**:

```python
{
  "page_classifications": [...], "documents": [...],
  "exceptions": [...],            # system exceptions above (appended)
  "needs_human_review": bool, "review_reasons": [...],
  "usage": [...], "tokens_used": int, "elapsed_ms": int,
  "status": "processing",
}
```

**Routing** (`route_after_classify`): `terminate` if `error` is set or if no page was typed as any of the three types; for the latter, set `error = "ClassificationError: no page could be identified as a Bill of Lading, Commercial Invoice, or Packing List"`. Otherwise `continue`, including when some types are missing (the audit proceeds on what exists).

**Error paths**: a model failure after retries in the fallback leaves those pages typed `other` with confidence 0.0, adds the review reason `classification_model_failed`, and continues (rules-decided pages are still usable). If rules decided nothing and the model failed, the result is the `ClassificationError` above.

### 2.2 `extract_all`

**Purpose**: extract fields, confidence, and source references from every audited Document, then ground them.

**Inputs**: `documents` (non-ignored), `files`, `page_texts`, `data_class`.

**Procedure** (per Document, concurrently with `asyncio.gather`; no extraction depends on another):

1. **Slice.** Build a mini-PDF of the Document's pages that are typed with the Document's type, in order. Keep the mapping `relative page n → (file_id, absolute page)`.
2. **Model call** (`BOL_EXTRACTION_V2`, `INVOICE_EXTRACTION_V2`, `PACKING_LIST_EXTRACTION_V2`) with the mini-PDF attached natively. Response is `{fields, confidences}` validated against the Data Models schemas. Each confidence entry carries `model_confidence`, `rationale`, and `source_refs` as `[{page, text_span}]` where `page` is relative to the attached pages.
3. **Map references.** Convert each relative `page` to `(file_id, page)`. A reference to a page outside the attached range is dropped and noted in the trajectory.
4. **Ground** (§2.2.1) every non-null value and fill `grounding`, adjust `source_refs`.
5. **Adjust confidence**: `confidence = model_confidence`, then apply the grounding caps (Data Models §1.3), then the calibration function for the current prompt version (§2.2.2).
6. **Review flags**: any final `confidence < 0.5` sets `needs_human_review` with reason `low_confidence:<doc>.<field>:<confidence>: <rationale>`. The audit continues.

**Outputs**:

```python
{
  "extracted_fields": {...}, "extraction_confidence": {...},   # deep-merged
  "needs_human_review": bool, "review_reasons": [...],
  "usage": [...], "tokens_used": int, "elapsed_ms": int,
}
```

**Error paths**: if any Document's extraction raises `ExtractionError` or `LlmProviderError` after retries: set `error = "ExtractionError: <doc type>: <message>"` and return the partial results for the documents that succeeded. The graph routes through to `compile_report`, which sets `failed`.

**Missing document types** are not an error: `extracted_fields` simply lacks the key, and every check that needs it is `skipped` (`document_absent:<doc>`).

#### 2.2.1 Grounding algorithm

`grounding.check(value, source_refs, page_texts, doc_pages) -> (GroundingStatus, source_refs)`. Pure code, no model.

1. `value is None` → `not_applicable`.
2. Let `cited_pages` be the pages in `source_refs`; if none, use all of the Document's pages.
3. If every page in `cited_pages` has an empty text layer → `unverifiable_scanned` (the value cannot be confirmed by text).
4. Look for the value in the cited pages' text, by type, using the Validation Rules §2 normalisers:
   - **Strings**: `norm_text` of the value; supported if at least 80% of its tokens appear in one page's normalised text within a window of 3× the value's token count.
   - **Numbers**: find the digit sequence in `norm_number` of the page text; allow unit conversion for weights (`12.4 MT` supports `12400`); for money allow the number with or without thousands separators.
   - **Dates**: parse every date in the page text with `norm_date`; supported if any equals the value (either day-first or month-first reading).
   - **Currency codes**: the code, its symbol, or a context cue (`US$`, `Rs.`, `EUR`) appears.
   - **Lists** (`container_numbers`, `line_items`): each element is grounded separately with the rule for its type; the list is `grounded` only if every element is; otherwise `ungrounded`.
   - **Enumerations** (`freight_terms`): the word (`prepaid`/`collect`) or the common abbreviation appears.
5. If found on a cited page → `grounded`, keep the reference.
6. If not found on the cited pages but found on another page of the Document → `grounded`; replace the reference's page and `text_span` with where it was found, and note `source_ref_corrected` in the trajectory.
7. If not found anywhere in the Document's text → `ungrounded`.
8. Verify each `text_span`: the normalised span must occur in the cited page; if not, replace it with the best-matching snippet found in step 4 (at most 200 characters), or keep the model's span if the value is `ungrounded`.

#### 2.2.2 Calibration

`calibrate(confidence, prompt_name, prompt_version) -> float` applies a monotone non-decreasing mapping fitted on the `dev` split from (adjusted confidence, correct) pairs and stored with the prompt version (`calibration_version`). Before a mapping exists (first runs), calibration is the identity. The mapping is never fitted on `test` data. It may only lower or keep confidence when the evidence is a grounding failure (a cap is applied *before* calibration and calibration must not raise a capped value above its cap).

### 2.3 `fetch_reference`

**Purpose**: obtain the Reference Order from the ERP connector.

**Inputs**: `extracted_fields`, the session's `reference_order_id` if the Operator supplied one, the configured connector.

**Procedure**:

1. If no connector is configured (`ERP_CONNECTOR=none`): set `reference_order = None`, add nothing, continue. Checks that need it are `skipped` with `no_reference_order`; `report.reference_matched` will be `null`.
2. If the session carries an Operator-linked `reference_order_id`: `get_reference_order_by_id`.
3. Otherwise take the order number from the first non-null of Invoice `purchase_order_number`, BoL `purchase_order_number`, Packing List `purchase_order_number`; if none, raise `reference_order_not_found` with `val_a = null`.
4. Call `connector.get_reference_order(order_number, direction=None)`, which tries both order types and returns the record with its direction. Timeout 5 seconds.
5. Not found → `reference_order_not_found` (info) with the number searched; `reference_order = None`.

**Outputs**: `{"reference_order": dict | None, "exceptions": [...], "elapsed_ms": int}`.

**Error paths**: `ConnectorError` is non-fatal. Record a `reference_order_not_found` info exception whose description says the ERP could not be reached, add the trajectory note `connector_error: <message>`, and continue. Never set `error`.

### 2.4 `plan_validations`

**Purpose**: ask the planner which tools to run next.

**Inputs**: `extracted_fields`, `extraction_confidence`, `reference_order` (summary only), `validations`, `exceptions`, `tool_calls`, `planner_decisions`, `iteration_count`, budget remainders.

**Side effects**: one model call (`PLANNER_V2`) in tool-calling mode over the 13-tool registry. Response: `{chosen_tools: [{name, args}], rationale, terminate}`. The node splits it into the `plan` queue and a stored `PlannerDecision` (names only).

**Context rules** (what the prompt builder includes; see Prompt Templates §4): the extracted values; the lowest-confidence 10 fields with their `grounding`; which Documents exist; whether a Reference Order exists; every check already run with its status; checks that are **stale** (§2.5) or **skipped**; exceptions so far (severity and check only); the last 10 tool calls. Never the full document text and never document-derived strings beyond field values.

**Outputs**: `{"plan": [...], "planner_decisions": [...], "iteration_count": 1, "usage": [...], "tokens_used": int, "elapsed_ms": int}`.

**Error paths**:
- Malformed output after 2 retries → `error = "PlannerError: ..."`. The graph proceeds through `reflect` to `compile_report` (which runs the floor).
- A tool name not in `TOOL_REGISTRY` is not dispatched; `execute_tool` records a failed `ToolCall`; the planner sees it next iteration.
- `chosen_tools: []` with `terminate: false` is forced to `terminate: true` in the stored decision. The planner is not called again.
- An empty plan on iteration 1 is allowed (the floor covers everything).

### 2.5 `execute_tool`

**Purpose**: drain `plan` in FIFO order through the dispatcher (§5), record every call, and turn results into exceptions.

**Procedure** for each queued call:

1. `dispatch(...)` returns a `ToolCall` and, for validation tools, a list of `ValidationResult`s in `result`.
2. Append the `ToolCall`.
3. For validation results: append to `validations`; for each result that is not `match` or `skipped`, build an `ExceptionRecord` per Validation Rules §5 (severity from the table, descriptions from templates, duplicate suppression).
4. For `re_extract_field`: update `extracted_fields`, `extraction_confidence` (final confidence recomputed with grounding and calibration) through the reducer, and mark every previously run check whose inputs include that field **stale** (a record in the trajectory; the check will be offered again to the planner and re-run by the floor if the planner does not).
5. For `flag_exception` and `escalate_to_human_review`: apply their state effects (§4).

Tools run **sequentially** inside one invocation.

**Outputs**: `{"plan": [], "tool_calls": [...], "validations": [...], "exceptions": [...], "extracted_fields": {...}, "extraction_confidence": {...}, "needs_human_review": bool, "review_reasons": [...], "usage": [...], "tokens_used": int, "elapsed_ms": int}`.

**Error paths**: individual tool failures never escape; they become `ToolCall`s with `status = "error"` and the node continues. A semantic tool that fails records a `skipped` result with reason `model_error` and the review reason `semantic_check_failed:<check_id>`. If the node itself fails (for example a state-merge bug), set `error` and return.

### 2.6 `reflect`

**Purpose**: the only branching point of the loop. Pure logic; returns `{}`.

```python
def route_from_reflect(state: AgentState) -> Literal["continue", "resolve", "terminate"]:
    if state.get("error"):
        return "terminate"
    last = state["planner_decisions"][-1] if state["planner_decisions"] else None
    if last and last["terminate"]:
        return "resolve"
    if state["iteration_count"] >= settings.AGENT_MAX_ITERATIONS:
        return "resolve"
    if state["tokens_used"] >= settings.AGENT_TOKEN_BUDGET:
        return "resolve"
    if state["elapsed_ms"] >= settings.AGENT_TIME_BUDGET_MS:
        return "resolve"
    return "continue"
```

| Budget | Initial default | Env var |
|---|---|---|
| `AGENT_MAX_ITERATIONS` | 10 | `AGENT_MAX_ITERATIONS` |
| `AGENT_TOKEN_BUDGET` | 80_000 | `AGENT_TOKEN_BUDGET` |
| `AGENT_TIME_BUDGET_MS` | 50_000 | `AGENT_TIME_BUDGET_MS` |

Budgets cover the whole audit including classification and extraction. Hitting one is not an error (Error Handling §5): record the review reason `budget_exhausted:<iterations|tokens|time>` unless the planner had already terminated.

### 2.7 `recommend_resolutions`

**Purpose**: ensure every Exception exists, then draft a Resolution for each warning and critical one.

**Procedure**:

1. **Run the deterministic floor** (§2.9) and build exceptions from its results.
2. If `tokens_used >= AGENT_TOKEN_BUDGET` or `elapsed_ms >= AGENT_TIME_BUDGET_MS`: skip drafting, add the review reason `resolutions_not_drafted`, and return.
3. Select exceptions with severity `warning` or `critical`, at most 12 (highest severity first, then creation order). Record the rest in the trajectory as `resolutions_capped`.
4. For each selected exception, concurrently (at most 4 at once):
   1. Build `summary_text` from the exception's structured fields with the template (no party names, no document text): for example `"total_weight mismatch, Bill of Lading vs Packing List, 6.1% difference, critical"`.
   2. Embed it (role `embedding`) and query the case index for the 3 nearest approved or seed cases, preferring the same `check_id`. Retrieval failure is not an error: continue with no cases.
   3. Draft with `RESOLUTION_V2`: evidence values (fenced as untrusted), the typical action for the check (table below), and the similar cases (action and addressee only).
   4. Validate in code: `action` valid; `addressee` allowed for the action (Data Models §1.1); every number and identifier appearing in `message_body` also appears in the evidence values; `evidence_refs` indexes valid. On failure retry once with a corrective turn; on a second failure record `resolution_failed:<exception_id>:<reason>` in the trajectory and leave that Exception without a Resolution.
5. Attach each valid Resolution to its exception through `resolutions` (merged into the exception in `compile_report`). Info exceptions never get one.

**Typical action by check** (a hint passed to the model; the model may choose another action and must explain in `rationale`; for a `minor_mismatch` outcome the typical action is `accept_within_tolerance` wherever the severity table gives warning):

| `check_id` | Typical action |
|---|---|
| `incoterm`, `incoterm_port_plausibility`, `purchase_order_number`, `invoice_total_vs_line_items`, `line_total_arithmetic`, `hs_code_format`, `gstin_checksum`, all `ref_*` (critical outcomes) | `request_amended_invoice` |
| `total_quantity`, `total_weight`, `container_numbers`, `invoice_reference`, `net_gross_weight`, `hs_code_consistency` | `request_amended_packing_list` |
| `shipper_seller`, `consignee_buyer`, `description_of_goods`, `package_count`, `date_order` | `request_bl_amendment` |
| `container_number_format` | `request_bl_amendment` if the bad number is on the BoL, else `request_amended_packing_list` |
| `incoterm_freight_terms`, `document_type_mismatch`, `duplicate_document_type`, `field_missing`, `planner_flag` | `escalate` |
| `missing_required_document` | `hold_shipment` |
| `minor_mismatch` outcomes (`total_weight`, `invoice_total_vs_line_items`, `line_total_arithmetic`, `incoterm_port_plausibility`, `ref_*`) | `accept_within_tolerance` |

**Outputs**: `{"resolutions": [...], "exceptions": [...], "review_reasons": [...], "usage": [...], "tokens_used": int, "elapsed_ms": int}`.

**Error paths**: nothing in this node sets `error`. A failure here never fails the audit.

### 2.8 `compile_report`

**Purpose**: the last defence. It runs even when `error` is set so that every session reaches a terminal state.

**Procedure**:

1. **Floor confirmation.** If the floor has not run (the graph was routed here directly after an error or classification failure) and `error` is not a failure that makes validation meaningless, run it now (§2.9).
2. Merge `resolutions` into their exceptions.
3. Count exceptions by severity; `passed_count` = validations with status `match`; `skipped_count` = validations `skipped`.
4. **Summary.** One call (`SUMMARY_V2`, role `primary`, constrained to 280 characters). If `error` is set, a budget is exhausted, or the call fails, use the deterministic template (Prompt Templates §8) with an early-termination note.
5. **Auto-clear** (§2.10).
6. **Status**, in this precedence:
   - `failed` if `error` is set and no report could be built (no Document was extracted);
   - `awaiting_review` if `needs_human_review` is true;
   - `complete` otherwise.
   The graph never sets `resolved`.
7. Set `completed_at` and final `elapsed_ms`; compute `cost_usd` from `usage`.
8. **Final write** to MongoDB: synchronous, authoritative, a single `$set` of the whole session (§7.3).
9. Write `audit_log` only for auto-clear (action `auto_clear.applied`).

If `error` is set and some Documents were extracted, still build a report from whatever validations exist and set status `failed` only if nothing usable exists; otherwise the report is produced with `needs_human_review = true` and the error recorded in `review_reasons`.

**Outputs**: `{"report": dict, "status": "...", "auto_cleared": bool, "completed_at": datetime, "elapsed_ms": int}`.

**Error paths**: a failed final write is logged with the session id and full state and re-raised. The job runner then fails the attempt; the lease mechanism retries the final node (§7.4).

### 2.9 The deterministic floor

`run_floor(state) -> (validations, exceptions)` is a function, not a node. It runs, with **no model calls**:

- every catalogue check of method *rule* (Data Models §5.1) that has no successful, non-stale run;
- system checks not yet evaluated.

Semantic checks that have no successful run are recorded as `skipped` with reason `not_run_budget` and add the review reason `semantic_checks_not_run`.

**Staleness.** A check is stale when a field it reads (`CHECK_INPUTS`, derived once from the catalogue as a map `check_id → [(document, field)]`) was updated by `re_extract_field` after the check ran.

The floor is idempotent: calling it twice produces no duplicates (the exception duplicate-suppression rule).

### 2.10 Auto-clear decision

Evaluated in `compile_report` regardless of the setting, so evaluation can read `eligible`.

`eligible` is true only if **all** hold:

1. No exception of any severity (info included).
2. Every field in `CRITICAL_FIELDS` of every audited Document has final `confidence >= AUTO_CLEAR_MIN_CONFIDENCE` (taken from the reliability table; initial 0.9) and `grounding` is `grounded` or `not_applicable`.
3. A Reference Order matched, **if** a connector is configured.
4. The loop ended by planner decision (not a budget or iteration cap).
5. `needs_human_review` is false.
6. No semantic check was skipped.

`applied = enabled and eligible` where `enabled = settings.AUTO_CLEAR_ENABLED`. `reasons` lists every unmet condition, or `["all conditions met"]`. Applying auto-clear leaves `status = complete` and writes an `audit_log` entry; an Operator can revoke it (`auto_clear.revoked`), which sets the session to `awaiting_review`.

---

## 3. Entry and exit routing

```python
def route_start(state: AgentState) -> str:
    return state.get("resume_from") or "classify_and_split"
```

`resume_from` is one of the node names accepted by the START edge. It is set only when a job resumes (§7.4). A fresh job leaves it `None`.

---

## 4. Tool Registry

**File**: `backend/src/freightcheck/agent/tools.py`

```python
TOOL_REGISTRY: dict[str, BaseTool] = {
    "validate_field_match": validate_field_match,
    "validate_field_semantic": validate_field_semantic,
    "validate_against_reference": validate_against_reference,
    "check_arithmetic": check_arithmetic,
    "check_container_consistency": check_container_consistency,
    "check_container_number_format": check_container_number_format,
    "check_incoterm_port_plausibility": check_incoterm_port_plausibility,
    "check_date_consistency": check_date_consistency,
    "check_hs_code": check_hs_code,
    "check_gstin_checksum": check_gstin_checksum,      # registered only when the India locale pack is enabled
    "re_extract_field": re_extract_field,
    "flag_exception": flag_exception,
    "escalate_to_human_review": escalate_to_human_review,
}

def get_tool(name: str) -> BaseTool | None:
    """Return the tool or None. Never raises."""
```

### 4.1 Argument schemas

Catalogue tools take a **single `check_id`** from a closed set. The planner cannot invent a comparison that is not in the catalogue; free-form concerns go through `flag_exception`. This replaces v1's `(field, doc_a, doc_b)` arguments.

| Tool | Arguments | Allowed `check_id` values |
|---|---|---|
| `validate_field_match` | `check_id` | `incoterm`, `total_quantity`, `total_weight`, `package_count`, `invoice_reference`, `purchase_order_number` |
| `validate_field_semantic` | `check_id` | `shipper_seller`, `consignee_buyer`, `description_of_goods`, `currency_seller_plausibility` |
| `validate_against_reference` | `check_id` | `ref_parties`, `ref_currency`, `ref_incoterm`, `ref_line_item_set`, `ref_quantity`, `ref_unit_price`, `ref_total_value`, `ref_hs_code` |
| `check_arithmetic` | `check_id` | `invoice_total_vs_line_items`, `line_total_arithmetic`, `net_gross_weight` |
| `check_container_consistency` | none | `container_numbers` |
| `check_container_number_format` | none | `container_number_format` |
| `check_incoterm_port_plausibility` | `check_id` | `incoterm_port_plausibility`, `incoterm_freight_terms` |
| `check_date_consistency` | none | `date_order` |
| `check_hs_code` | `check_id` | `hs_code_format`, `hs_code_consistency` |
| `check_gstin_checksum` | none | `gstin_checksum` |
| `re_extract_field` | `doc: DocumentType`, `field: str` (a canonical field of that document), `hint: str` | — |
| `flag_exception` | `field: str`, `description: str`, `severity: "info" \| "warning"`, `doc_a: DocRef`, `val_a`, `doc_b: DocRef \| None`, `val_b` | — |
| `escalate_to_human_review` | `reason: str` (must name the field or condition) | — |

The `check_id` and `doc` types are `Literal` annotations, so the argument schema itself rejects anything outside the sets above (a failed `ToolCall`, §5).

### 4.2 Rules

- Tools receive a typed **`ToolContext`**, not the whole `AgentState`. It exposes read access to `documents`, `extracted_fields`, `extraction_confidence`, `reference_order`, `today`, `settings`, and the LLM client; and **write** methods only where noted below.
- **Validation tools** (everything except the last three) are read-only: they return a list of `ValidationResult`. They never create exceptions, never change extraction, never call another tool.
- `re_extract_field` is the **only** tool that changes extraction state (`ctx.update_field`).
- `flag_exception` is the **only** tool that creates an exception directly (`ctx.add_exception`). Severity above `warning` is rejected by the argument schema; `origin = planner`, `check_id = planner_flag`.
- `escalate_to_human_review` is the only other write: `ctx.set_review(reason)`.
- Tool docstrings are the model's only documentation for each tool and must match System Design §5.5 exactly. Adding a tool requires, together: a registry entry, unit tests, an entry in System Design §5.5, and its checks in Data Models §5 and the Validation Rules Spec. Otherwise it is not registered.
- Never call a model outside a node or a tool; never call a tool from another tool.

---

## 5. Tool Dispatcher Contract

```python
# backend/src/freightcheck/agent/dispatcher.py

def dispatch(tool_name: str, args: dict, ctx: ToolContext, iteration: int) -> ToolCall:
    tool = TOOL_REGISTRY.get(tool_name)
    started_at = utcnow(); t0 = perf_counter()

    if tool is None:
        return failed_call(tool_name, args, iteration, started_at,
                           error=f"Unregistered tool name: {tool_name}")
    try:
        validated = tool.args_schema.model_validate(args)
    except ValidationError as e:
        return failed_call(tool_name, args, iteration, started_at,
                           error=f"ToolArgsValidationError: {e}")
    try:
        result = tool.invoke(validated.model_dump(), config={"context": ctx})
        status, error = "success", None
    except FreightCheckError as e:
        result, status, error = None, "error", f"{type(e).__name__}: {e}"
    except Exception as e:                       # genuinely unexpected
        log.exception("agent.unexpected_tool_error", tool=tool_name)
        result, status, error = None, "error", f"UnexpectedToolError: {type(e).__name__}: {e}"
    ...
    return ToolCall(...)                          # always returns, never raises
```

Rules: the dispatcher never raises; it does not mutate state (it returns a `ToolCall`); argument validation precedes invocation, and invalid arguments are never passed to the tool. `ValidationResult`s are returned inside `ToolCall.result` as dicts.

---

## 6. State and Reducers

**File**: `backend/src/freightcheck/agent/state.py`. The fields are those of Data Models §2; this section adds the merge behaviour.

```python
def append_list(left, right):  return (left or []) + (right or [])
def sum_ints(left, right):     return (left or 0) + (right or 0)
def sum_floats(left, right):   return (left or 0.0) + (right or 0.0)
def or_bool(left, right):      return bool(left) or bool(right)
def deep_merge(left, right):   ...    # recursive dict merge; right wins on leaf conflicts

class AgentState(TypedDict):
    session_id: str
    data_class: str
    files: list[dict]
    page_texts: dict[str, list[str]]

    page_classifications: list[dict]
    documents: list[dict]

    extracted_fields: Annotated[dict, deep_merge]
    extraction_confidence: Annotated[dict, deep_merge]
    reference_order: dict | None

    plan: list[dict]                                        # replaced each plan_validations
    tool_calls: Annotated[list[dict], append_list]
    planner_decisions: Annotated[list[dict], append_list]
    iteration_count: Annotated[int, sum_ints]

    validations: Annotated[list[dict], append_list]
    exceptions: Annotated[list[dict], append_list]
    resolutions: Annotated[list[dict], append_list]

    report: dict | None
    auto_cleared: bool
    needs_human_review: Annotated[bool, or_bool]            # once true, stays true
    review_reasons: Annotated[list[str], append_list]

    resume_from: str | None
    usage: Annotated[list[dict], append_list]
    tokens_used: Annotated[int, sum_ints]
    cost_usd: Annotated[float, sum_floats]
    elapsed_ms: Annotated[int, sum_ints]
    error: str | None
    status: Literal["received", "processing", "complete", "awaiting_review", "failed", "resolved"]
```

Reducer rules:
- `plan` is **replaced** on every `plan_validations` update.
- `tool_calls`, `planner_decisions`, `validations`, `exceptions`, `resolutions`, `review_reasons`, `usage` are **appended**.
- `iteration_count`, `tokens_used`, `cost_usd`, `elapsed_ms` are **summed**; `plan_validations` returns `iteration_count: 1`.
- `extracted_fields` and `extraction_confidence` are **deep-merged**, so `re_extract_field` can change one field.
- `needs_human_review` is OR-merged: once flagged, it stays flagged.
- Only `classify_and_split` (to `processing`) and `compile_report` (to a terminal status) write `status`. The runner writes `received` and `processing` at claim time.

---

## 7. Persistence, Checkpointing, and Resume

### 7.1 Checkpoint after every node

After each node completes, the runner writes the merged persistent state into the `audit_sessions` document with one `$set` of the persisted fields (everything in Data Models §1.6 `AuditSession`). Transient keys are **not** written: `page_texts`, `resume_from`, and any rendered page images. The checkpoint also appends one `node_log` entry (node, completion time, duration), which the event stream turns into progress events. The `jobs` record gets `last_completed_node`.

Two working fields **are** persisted, because a crash between nodes must not lose them: `plan` (the planner's queued calls, between `plan_validations` and `execute_tool`) and `resolutions_pending` (drafted Resolutions, between `recommend_resolutions` and `compile_report`). `compile_report` merges `resolutions_pending` into the exceptions and clears both.

The streaming endpoint (System Design §8.1) reads these writes; `GET /sessions/:id` therefore shows live progress.

### 7.2 Why no LangGraph checkpointer

v1 stored the latest state only and could not resume. v2 needs resume, but the application already persists exactly the state it needs, so resume is implemented as "reconstruct state from the session, start at the node after `last_completed_node`". This keeps one source of truth (the session document) and avoids serialising LangGraph's internal channel versions.

### 7.3 Final write

`compile_report` writes the final state itself, synchronously, in a single `$set`, after the last checkpoint. It is authoritative. Checkpoint writes before it are best-effort (§Error Handling 6): a failed checkpoint is logged and the run continues.

### 7.4 Resume

When the job runner claims a job whose session already has progress (`last_completed_node` is set):

1. Load the session document and rebuild `AgentState` from it.
2. **Rebuild transient state**: read each original file from the object store and recompute `page_texts` and file metadata. If any original is missing (retention 0 after a terminal status, or manual deletion), the attempt fails with `ObjectStoreError` and the job is marked `failed`.
3. Set `resume_from` to the node that follows `last_completed_node` in this table, and invoke the graph.

| `last_completed_node` | `resume_from` |
|---|---|
| none | `classify_and_split` |
| `classify_and_split` | `extract_all` (or `compile_report` if `route_after_classify` terminated) |
| `extract_all` | `fetch_reference` |
| `fetch_reference` | `plan_validations` |
| `plan_validations` | `execute_tool` (the persisted `plan` is drained) |
| `execute_tool` | `reflect` |
| `recommend_resolutions` | `compile_report` |
| `compile_report` | none: the job is already complete; mark it `succeeded` |

`reflect` returns an empty update and is not checkpointed; a crash after it is resumed from `execute_tool`'s checkpoint by re-running `reflect`, which is pure and cheap.

Nodes are written to be **idempotent when re-run from their input state**: re-running a node from the last checkpoint recomputes its output and does not duplicate state (exception duplicate-suppression, deterministic ids derived from `session_id` and a stable key). Model calls repeated by a resume are charged again; this is accepted.

A job allows at most `max_attempts` (2) attempts.

---

## 8. Running the Graph

The API never runs the agent inside a request (except the job-drain endpoint). It enqueues a job; a runner claims and runs it.

```python
# backend/src/freightcheck/runner.py

async def run_job(job: Job, db: Database) -> None:
    session = await load_session(job.session_id)
    state = build_state(session)                   # §7.4 steps 1–3
    lease = LeaseKeeper(job, db, every_seconds=settings.JOB_LEASE_SECONDS // 3)
    async with lease:                              # renews the lease in the background
        try:
            await graph.ainvoke(state, config={"recursion_limit": 60})
            await mark_job(job, "succeeded")
        except FreightCheckError as e:
            await fail_attempt(job, str(e))
        except Exception as e:
            log.exception("agent.unhandled_error", session_id=job.session_id)
            await fail_attempt(job, f"UnhandledError: {type(e).__name__}: {e}")
```

- After each node a wrapper in the node decorator performs the checkpoint (§7.1) and updates `last_completed_node` and the lease.
- `fail_attempt` increments `attempts`; if `attempts < max_attempts` the job returns to `queued` (resumable); otherwise the session is marked `failed` with the error message and a `compile_report`-style terminal write.
- `recursion_limit` is set above the longest legal path (`10 iterations × 3 nodes + fixed nodes`).
- Runners are the in-process loop and the drain endpoint (System Design §9.1). Both call `run_job`.
- `graph.ainvoke` must be awaited; use the async interface.

---

## 9. Example Trace

A combined three-document PDF with an ERP order and one weight mismatch. Times are illustrative.

```
t=0.0s   job claimed; state rebuilt; resume_from = None
t=0.0s   classify_and_split: 6 pages, 5 decided by rules, 1 by model (1 call)
         → BoL p1–2, Invoice p3–4, Packing List p5, other p6
t=2.4s   [checkpoint]
t=2.4s   extract_all: 3 parallel native-PDF calls; grounding; calibration
t=17.0s  all critical fields ≥ 0.9, grounded; tokens_used = 31,800   [checkpoint]
t=17.0s  fetch_reference: PO number from invoice → ERP order found (inbound)   [checkpoint]
t=17.3s  plan_validations (iteration 1): validate_field_match(incoterm), (total_weight),
         check_container_consistency, validate_against_reference(ref_quantity), (ref_unit_price)
t=18.6s  execute_tool: total_weight → critical_mismatch (BoL 12400 vs PL 13200) → exception (critical)
t=18.7s  reflect → continue
t=18.7s  plan_validations (iteration 2): validate_field_semantic(shipper_seller), (consignee_buyer),
         check_arithmetic(invoice_total_vs_line_items)
t=21.0s  execute_tool: semantic matches; arithmetic match
t=21.0s  plan_validations (iteration 3): terminate = true   → reflect → resolve
t=22.2s  recommend_resolutions: floor runs remaining rule checks (all match);
         1 critical exception → retrieve 3 similar cases → draft: request_amended_packing_list
t=26.0s  compile_report: summary; auto-clear not eligible (an exception exists); status = complete
         final write; job succeeded
```

About 26 s, 46k tokens, 3 planner iterations, 1 resolution. A shipment with `needs_human_review` ends `awaiting_review` through the same path.

---

## 10. Implementation Notes and Gotchas

- **Never call a model outside a node or a tool.** This keeps usage accounted for and trajectories complete.
- **Never call a tool from within a tool.** Tools are leaves.
- `page_texts` and rendered images are transient. Do not write them to MongoDB or to logs.
- **Checkpoint writes are best-effort and may be awaited sequentially.** v1 let them race; v2 awaits them in order so SSE consumers never see state go backwards.
- The planner never creates or edits exceptions; only tools do (and only `flag_exception` directly).
- Tool arguments are validated before dispatch; a planner that invents a `check_id` produces a failed `ToolCall` that it sees on the next iteration.
- The deterministic floor and the planner can produce the same result; duplicate suppression makes that harmless.
- Do not add a node without updating: this document §1–§2, System Design §5.2–§5.3, Data Models §2, the resume table in §7.4, and the node tests.
- Do not raise the budgets to make a failing audit pass. Budgets are operator controlled (Error Handling §5).
