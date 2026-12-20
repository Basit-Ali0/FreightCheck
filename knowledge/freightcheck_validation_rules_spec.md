# FreightCheck — Validation Rules Specification

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16

This document specifies **how each check computes its result**. Names, enums, severities, tolerances, and the list of checks are owned by the Data Models spec (§5–§7) and are not repeated here except where an algorithm needs them. Concepts are in `CONTEXT.md`; the decision that rules, not models, decide severity is ADR 0001.

---

## 1. Conventions

### 1.1 Result contract

Every check is a pure function from extracted fields (and, for reference checks, a `ReferenceOrder`) to one or more `ValidationResult`s. Each result has a `status` of `match`, `minor_mismatch`, `critical_mismatch`, or `skipped`.

- **Skip, don't guess.** If an input is `null`, a list is empty, or a Document is absent, return `skipped` with a reason (`input_missing:<field>`, `document_absent:<doc>`, `incomplete_lines`, `unit_mismatch`, `place_unresolved`, `no_reference_order`). A skip never raises an Exception.
- **Severity is not computed here.** The pipeline looks up (`check_id`, `status`) in the severity table (Data Models §5.2). A check never returns a severity.
- **Purity.** Rule checks use no network, clock, or randomness. The only clock-dependent value, "today", is passed in as a parameter.
- **One check, possibly several results.** A check that inspects many items (every line, every container, both parties) returns one result per logical comparison, except where this document says to aggregate. Aggregated results list at most 5 offending items in `reason` and state the total.
- **Reasons** are built from per-check templates, never by a model. Form: *what* differs, *which document states what*, and the size of the difference where numeric. Example: `Gross weight differs: Bill of Lading states 12400 kg, Packing List states 13200 kg (6.1% difference).`
- **Locations.** `source_refs` on a result are copied from the extraction's `source_refs` for the values compared.

### 1.2 Code layout

```
backend/src/freightcheck/validation/
├── normalize.py      # §2 — every normaliser
├── tolerances.py     # Data Models §6, the only place numbers live
├── severity.py       # Data Models §5.2, the only place severities live
├── matching.py       # §4 — line-item alignment
├── rules/            # one module per check family: crossdoc.py, arithmetic.py, incoterms.py,
│                     #   containers.py, hs.py, dates.py, reference.py, system.py
└── locale/
    ├── in_.py        # GSTIN, Indian ports and inland depots
    └── ports.py      # port aliases and UN/LOCODE lookup
```

Rules receive tolerances and "today" by argument so tests can vary them.

### 1.3 The deterministic floor

The floor runs every check whose method is **rule** (not semantic) that has not yet run. Semantic checks that did not run before the planner stopped are recorded as `skipped` with reason `not_run_budget` and add the review reason `semantic_checks_not_run`.

If a semantic check fails because of a model error, it returns `skipped` with reason `model_error` and adds the review reason `semantic_check_failed:<check_id>`.

---

## 2. Normalisation

All normalisers are total functions: they return a normalised value or `None`, never raise.

| Normaliser | Behaviour | Examples |
|---|---|---|
| `norm_text` | Unicode NFKC, casefold, replace punctuation with spaces, collapse whitespace, strip | `"ACME  Exports, Ltd."` → `"acme exports ltd"` |
| `norm_company` | `norm_text`, then remove legal-form words (below) from the end and anywhere they stand alone | `"Acme Exports Ltd."` and `"ACME EXPORTS LIMITED"` → `"acme exports"` |
| `norm_code` | Strip, uppercase | `" cif "` → `"CIF"` |
| `norm_incoterm` | `norm_code`, then alias map `CNF→CFR`, `DDU→DAP`, `DAT→DPU` | `"CNF"` → `"CFR"` |
| `norm_identifier` | Uppercase, delete spaces, hyphens, slashes, dots, underscores | `"INV-2026-0042"` and `"INV/2026/0042"` → `"INV20260042"` |
| `norm_container` | Uppercase, delete spaces, hyphens, dots | `"MSCU 123456-6"` → `"MSCU1234566"` |
| `norm_hs` | Keep digits only | `"6204.62.10"` → `"62046210"` |
| `norm_gstin` | Uppercase, delete spaces | |
| `norm_port` | `norm_text`, remove a trailing country, resolve through the alias table to a UN/LOCODE when found, else return the normalised text | `"Nhava Sheva, India"` and `"JNPT"` → the same code |
| `norm_number` | Parse a number from text for grounding (not for comparing extracted floats): strip currency symbols and spaces; if both `.` and `,` appear the last one is the decimal separator; if one separator appears followed by exactly three digits it is a thousands separator, otherwise decimal | `"1,000.00"`, `"1.000,00"`, `"1000"` → `1000.0` |
| `norm_date` | Parse for grounding: ISO, `DD/MM/YYYY`, `DD-MM-YYYY`, `D Mon YYYY`. When both day and month are ≤ 12 and the format is numeric, the India locale reads `DD/MM`; the result is flagged `ambiguous` | `"05/03/2026"` → 2026-03-05, ambiguous |
| `norm_weight` | Convert to kg: tonnes ×1000, lb ×0.45359237, kg ×1 | `"12.4 MT"` → 12400.0 |

**Legal-form words** removed by `norm_company`: `ltd`, `limited`, `pvt`, `private`, `llp`, `llc`, `inc`, `incorporated`, `corp`, `corporation`, `co`, `company`, `gmbh`, `ag`, `sa`, `srl`, `bv`, `nv`, `pte`, `pty`, `fze`, `fzco`, `plc`. The list lives in `normalize.py` and is extended there only.

**Ports.** The alias table maps port names, common abbreviations, and former names to UN/LOCODE (for example Nhava Sheva → INNSA, Jebel Ali → AEJEA). It is built from the UNECE UN/LOCODE list plus a small hand-maintained alias file (`JNPT`, `Jawaharlal Nehru Port`, and similar). Do not type LOCODEs from memory: load them from the list. If the list cannot be downloaded in the build environment, stop and ask.

---

## 3. Rule specifications

Format: **Inputs** → **Algorithm** → **Outcomes**. "Skip" always means a `skipped` result with a reason from §1.1. Test vectors are in §6.

### 3.1 Cross-document rules

**`incoterm`**
Inputs: BoL `incoterm`, Invoice `incoterm`. Skip if either is null.
Algorithm: `norm_incoterm` both; compare.
Outcomes: equal → `match`; different → `critical_mismatch`.

**`shipper_seller`, `consignee_buyer`** (semantic)
Inputs: BoL shipper ↔ Invoice seller; BoL consignee ↔ Invoice buyer. Skip if either is null.
Algorithm: if `norm_company` of both are equal → `match`, **no model call**. Otherwise call `validate_field_semantic` with the two name strings only (no surrounding document text).
Outcomes: the model returns `match`, `minor_mismatch` (same entity, different wording or abbreviation), or `critical_mismatch` (different entity), with a one-sentence reason. Rubric in Prompt Templates.

**`total_quantity`**
Inputs: Invoice and Packing List `line_items[].quantity`. Skip if either has no lines, if any line on either side has a null quantity (`incomplete_lines`), or if `unit_of_measure` is present on both sides for an aligned line and differs (`unit_mismatch`).
Algorithm: sum each side; compare as integers.
Outcomes: equal → `match`; otherwise `critical_mismatch`.

**`total_weight`**
Inputs: BoL `gross_weight`, Packing List `total_weight`. Skip if either is null.
Algorithm: `d = |a − b|`, `m = max(a, b)`. `match` if `d ≤ max(0.5, 0.001·m)`; `minor_mismatch` if `d ≤ 0.01·m`; else `critical_mismatch`.
Reason includes `d` and `d/m` as a percentage.

**`container_numbers`**
Inputs: BoL and Packing List `container_numbers`. Skip if either list is empty.
Algorithm: `norm_container` each element; compare as sets.
Outcomes: equal → `match`; else `critical_mismatch`, reason lists the numbers present on one side only.

**`description_of_goods`** (semantic)
Inputs: BoL `description_of_goods`; Invoice line descriptions (first 10). Skip if either is empty.
Algorithm: `validate_field_semantic` asks whether the BoL's general description is consistent with the invoiced goods. A BoL description is normally broader than line descriptions; "consistent" is the bar, not equality.
Outcomes: `match`, `minor_mismatch`, `critical_mismatch` from the model.

**`package_count`**
Inputs: BoL `total_packages`, Packing List `total_packages`. Skip if either is null.
Outcomes: equal → `match`; else `critical_mismatch`.

**`invoice_reference`**
Inputs: Packing List `invoice_number`, Invoice `invoice_number`. Skip if either is null.
Algorithm: `norm_identifier` both.
Outcomes: equal → `match`; else `critical_mismatch`.

**`purchase_order_number`**
Inputs: `purchase_order_number` from BoL, Invoice, Packing List. Skip if fewer than two are non-null.
Algorithm: `norm_identifier` each; all must be equal.
Outcomes: all equal → `match`; else `critical_mismatch`, evidence is the first differing pair.

**`date_order`**
Inputs: Invoice `invoice_date`, BoL `shipped_on_board_date`. Skip if either is null or unparseable.
Algorithm: `match` unless the shipped-on-board date is more than 30 days earlier than the invoice date. (An invoice issued before shipment, or shortly after, is normal; goods shipped long before being invoiced is unusual.)
Outcomes: otherwise `critical_mismatch`. The 30-day figure is an initial value in `tolerances.py`.

**`invoice_total_vs_line_items`**
Inputs: Invoice `total_value`, lines with both `quantity` and `unit_price`. Skip if `total_value` is null, no line is usable, or any line lacks `quantity` or `unit_price` (`incomplete_lines`).
Algorithm: `s = Σ quantity × unit_price`; `n` = line count; band from Data Models §6 (arithmetic).
Outcomes: per band.

**`line_total_arithmetic`**
Inputs: each line with `quantity`, `unit_price`, and `line_total`. Skip if no line has all three.
Algorithm: per line, `quantity × unit_price` against `line_total` with `n = 1`. Aggregate into one result: the worst status over lines.
Outcomes: per band; reason names the worst line (1-indexed) and the count of offending lines.

**`net_gross_weight`**
Inputs: Packing List `total_net_weight`, `total_weight`, line `net_weight`. Skip if `total_net_weight` or `total_weight` is null.
Algorithm: `critical_mismatch` if `total_net_weight > total_weight + 0.5`. Else, if every line has `net_weight` and the weight band (§6, weight row) is exceeded between `Σ net_weight` and `total_net_weight` → `critical_mismatch`. Else `match`.

**`incoterm_port_plausibility`**
Inputs: Invoice `incoterm` and `incoterm_place`; BoL `port_of_loading`, `port_of_discharge`. Skip if incoterm or place is null, or the place cannot be resolved (`place_unresolved`).
Algorithm: group the code (after `norm_incoterm`):

| Group | Codes | Expected place |
|---|---|---|
| Origin port | `FAS`, `FOB` | The port of loading |
| Destination port | `CFR`, `CIF` | The port of discharge |
| Origin place | `EXW`, `FCA` | Any place in the country of the port of loading |
| Destination place | `CPT`, `CIP`, `DAP`, `DPU`, `DDP` | Any place in the country of the port of discharge |

Resolve the place and ports with `norm_port`; compare resolved codes, falling back to country when only a country resolves.

- Origin or destination **port** terms: place equals the expected port → `match`. Place equals the *other* port → `critical_mismatch` (a term naming the wrong end of the journey). Different port in the expected port's country → `minor_mismatch`. Different country → `critical_mismatch`.
- Origin or destination **place** terms: place in the expected country → `match`; place equals the *other* port → `critical_mismatch`; place in a different country → `critical_mismatch`.

**`incoterm_freight_terms`**
Inputs: BoL `freight_terms`; Invoice incoterm (else BoL incoterm). Skip if either is null.
Algorithm: expected freight terms are `prepaid` for `CFR`, `CIF`, `CPT`, `CIP`, `DAP`, `DPU`, `DDP`, and `collect` for `EXW`, `FCA`, `FAS`, `FOB`.
Outcomes: equal → `match`; else `critical_mismatch` (severity table: warning, because forwarders often prepay freight and bill it on; this is a heuristic).

**`container_number_format`**
Inputs: all container numbers (BoL and Packing List).
Algorithm: `norm_container`. Valid shape: `^[A-Z]{3}[UJZ]\d{7}$`. Check digit (ISO 6346): map letters to values 10, 12, 13, … (starting at 10 for A, skipping multiples of 11: A=10, B=12, C=13, D=14, E=15, F=16, G=17, H=18, I=19, J=20, K=21, L=23, M=24, N=25, O=26, P=27, Q=28, R=29, S=30, T=31, U=32, V=34, W=35, X=36, Y=37, Z=38); digits keep their value; multiply the *i*-th character (i from 0) by 2^i for the first ten characters; sum; take `sum mod 11`; then `mod 10`. The result must equal the eleventh character.
Outcomes: every number valid → `match`; any malformed or wrong check digit → `critical_mismatch` (one result per bad number).

**`currency_seller_plausibility`** (semantic)
Inputs: Invoice `currency`, `seller`. Skip if either is null.
Algorithm: `validate_field_semantic` asks whether the currency is plausible for a seller of that name. Heuristic.
Outcomes: `match` or `critical_mismatch` (severity table: info). The model's `minor_mismatch` is treated as `match`.

**`hs_code_format`**
Inputs: every line `hs_code` on Invoice and Packing List that is non-null. Skip if none.
Algorithm: `norm_hs`; valid if length is 6, 8, or 10 and the first two digits form a chapter in 01–97 excluding 77.
Outcomes: all valid → `match`; any invalid → `critical_mismatch`.

**`hs_code_consistency`**
Inputs: matched Invoice and Packing List lines (§4) where both have a code. Skip if there are no such pairs.
Algorithm: compare the first six digits after `norm_hs`.
Outcomes: equal → `match`; different → `critical_mismatch`.

**`gstin_checksum`** (India locale pack)
Inputs: Invoice `seller_gstin`, `buyer_gstin`. One result per non-null value; skip if both are null.
Algorithm: `norm_gstin`; the shape `^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$`; state code not `00`; then the check character: use the 36-character alphabet `0-9A-Z`; for the first 14 characters at index *i* (from 0) multiply the alphabet index by 1 for even *i* and 2 for odd *i*; add `value ÷ 36` (integer) and `value mod 36` to a running sum; the check character is the alphabet entry at `(36 − sum mod 36) mod 36`.
Outcomes: shape and check character valid → `match`; else `critical_mismatch`.

### 3.2 Reference Order rules

All skip with `no_reference_order` when no Reference Order is present. "Order side" and "invoice side" follow the direction mapping in Data Models §1.4.

**`ref_parties`** (semantic)
Algorithm: two comparisons — invoice seller against the order's party on the seller side, invoice buyer against the party on the buyer side. Equal `norm_company` → `match` without a model call; otherwise `validate_against_reference` calls the semantic validator on the two strings. The result is the worse of the two.

**`ref_currency`**: `norm_code` equal → `match`; else `critical_mismatch`.

**`ref_incoterm`**: skip if either side is null; `norm_incoterm` equal → `match`; else `critical_mismatch`.

**`ref_line_item_set`**
Algorithm: align invoice lines to order lines (§4). Invoiced lines with no order line → one result, `critical_mismatch`, listing them. Order lines with no invoice line → one result, `minor_mismatch`, listing them ("ordered but not invoiced; possible partial shipment"). No unmatched lines → one `match`.

**`ref_quantity`**
Algorithm: per matched pair: invoiced = ordered → `match`; invoiced < ordered → `minor_mismatch`; invoiced > ordered → `critical_mismatch`. Aggregate to one result (worst status), naming the worst line.
Limit: only the ordered quantity is known, not what earlier shipments already covered. An under-shipment is therefore a warning, never a conclusion.

**`ref_unit_price`**
Algorithm: per matched pair, banded per Data Models §6 (unit price against the order). Aggregate to the worst status. Currency is assumed equal; if `ref_currency` is `critical_mismatch`, skip this check with `currency_differs`.

**`ref_total_value`**
Algorithm: `expected = Σ (invoiced quantity × order unit price)` over matched pairs; compare `total_value` to `expected` using the banded rule. Skip if `total_value` is null, there are no matched pairs, or currencies differ.

**`ref_hs_code`**: per matched pair where both have a code, compare the first six digits; any difference → `critical_mismatch`.

### 3.3 System rules

| `check_id` | When it fires | Evidence |
|---|---|---|
| `missing_required_document` | After splitting, one of the three types has no non-ignored Document | `doc_a` is the missing type; `val_a` is `null` |
| `document_type_mismatch` | A file labelled by the caller (UI slot) has a detected type that differs | `val_a` label, `val_b` detected |
| `duplicate_document_type` | More than one Document of a type: the first by page order is audited, later ones get `ignored = true` | `val_a` page ranges |
| `document_type_uncertain` | Classification confidence below 0.8 | `val_a` confidence |
| `field_missing` | A `REQUIRED_PRESENCE` field is null in a Document that is present. One Exception per field, at most 8 per Document, then a final one naming the remainder | `doc_a` the document, `val_a` the field name |
| `reference_order_not_found` | A connector is configured and returned nothing for the order number found in the documents, or no order number was found | `val_a` the number searched, or `null` |
| `planner_flag` | `flag_exception` | As supplied, `origin = planner`, severity capped at `warning` |

---

## 4. Line-item alignment (`matching.py`)

Used by `total_quantity` (unit check), `hs_code_consistency`, and every `ref_*` line rule.

1. Build candidate pairs between list A (invoice lines) and list B (packing-list or order lines).
2. Score each pair: `1.0` if both have an `item_code` and `norm_identifier` of them is equal; otherwise the Jaccard similarity of `norm_text` token sets (with a small stop-word list removed), plus `0.1` if both have an `hs_code` and the first six digits agree, capped at 1.0.
3. Pairs scoring ≥ 0.6 are matches. Pairs from 0.3 up to 0.6 are ambiguous: ask the semantic validator whether the two descriptions are the same item, at most 6 such calls per audit. Below 0.3 is no match.
4. Assign one-to-one, greedily by descending score; ties go to the lower line index.
5. Output matched pairs, unmatched A lines, unmatched B lines.

The algorithm is deterministic for a given set of semantic answers; the answers are recorded in the trajectory.

---

## 5. Exception construction

`execute_tool` converts each `ValidationResult` that is not `match` or `skipped` into an `ExceptionRecord`:

1. `severity` = lookup(`check_id`, `status`).
2. `origin` = `rule`, or `semantic` for the semantic checks; system checks use `system`; `flag_exception` uses `planner`.
3. `description` = the check's description template (same family as the reason templates), addressed to the Operator.
4. `evidence` = the compared values and their source references; `reference_id` is set when a side is `"reference"`.
5. Duplicate suppression: a second result with the same `check_id`, `field`, and evidence values does not create a second Exception.

A `minor_mismatch` whose table entry is `—` cannot occur; a test asserts no rule returns one.

---

## 6. Test vectors

Every rule has unit tests that include at least the vectors below, plus property tests for the checksums. Semantic checks are tested with the model mocked to a fixed answer.

**`total_weight`**

| BoL | Packing List | Result |
|---|---|---|
| 12400 | 12403 | `match` (Δ 3 ≤ 12.4) |
| 12400 | 12450 | `minor_mismatch` (Δ 50; 12.4 < 50 ≤ 124.5) |
| 12400 | 13200 | `critical_mismatch` (Δ 800 > 132) |
| 100.0 | 100.4 | `match` (Δ 0.4 ≤ 0.5) |
| 100.0 | 100.6 | `minor_mismatch` |
| 12400 | null | `skipped` |

**Arithmetic** (invoice total against Σ quantity × unit price, 3 lines)

| Stated total | Computed sum | Result |
|---|---|---|
| 1000.00 | 1000.01 | `match` (Δ 0.01 ≤ 0.025) |
| 1000.00 | 1000.50 | `minor_mismatch` |
| 1000.00 | 1002.00 | `critical_mismatch` |

**`ref_unit_price`**

| Order | Invoice | Result |
|---|---|---|
| 10.00 | 10.01 | `match` |
| 10.00 | 10.04 | `minor_mismatch` (0.4%) |
| 10.00 | 10.06 | `critical_mismatch` (0.6%) |

**`ref_quantity`**: ordered 1000 → invoiced 1000 `match`; 950 `minor_mismatch`; 1050 `critical_mismatch`.

**`container_number_format`**

| Input | Result |
|---|---|
| `MSCU1234566`, `CSQU3054383`, `TCLU9876543` | all `match` |
| `MSCU1234565` | `critical_mismatch` (check digit should be 6) |
| `MSCU 123456-6` | `match` after `norm_container` |
| `MSC1234566` | `critical_mismatch` (shape) |
| `MSCA1234566` | `critical_mismatch` (fourth letter must be U, J, or Z) |

**`container_numbers`**: `["MSCU 1234566"]` against `["MSCU1234566"]` → `match`; `["MSCU1234566","CSQU3054383"]` against `["MSCU1234566"]` → `critical_mismatch`.

**`gstin_checksum`**: `27AAPFU0939F1ZV` and `29AABCT1332L1ZA` → `match`; `27AAPFU0939F1Z5` → `critical_mismatch`; `27AAPFU0939F1` → `critical_mismatch` (shape).

**`hs_code_format`**: `6204.62` → valid; `620462`, `62046210`, `6204621000` → valid; `62046` → invalid (length); `7701.00` → invalid (chapter 77); `9999.00` → invalid (chapter 99).

**`invoice_reference` and PO**: `INV-2026-0042` against `INV/2026/0042` → `match`; against `INV-2026-0024` → `critical_mismatch`.

**`norm_company` pre-filter**: `Acme Exports Ltd.` against `ACME EXPORTS LIMITED` → `match` with **zero** model calls (asserted).

**`date_order`** (invoice 2026-03-01): shipped on board 2026-02-10 → `match`; 2026-01-20 → `critical_mismatch`; 2026-03-15 → `match`.

**`incoterm_port_plausibility`** (BoL: loading Nhava Sheva, India; discharge Jebel Ali, UAE)

| Term and place | Result |
|---|---|
| `FOB` Nhava Sheva | `match` |
| `CIF` Jebel Ali | `match` |
| `CIF` Nhava Sheva | `critical_mismatch` (destination term names the loading port) |
| `FOB` Jebel Ali | `critical_mismatch` |
| `EXW` Jebel Ali | `critical_mismatch` |
| `EXW` a place in India | `match` |
| `CIF` a different port in the UAE | `minor_mismatch` |
| `DAP` a place in India | `critical_mismatch` |

**`incoterm_freight_terms`**: `CIF`+`prepaid` `match`; `CIF`+`collect` `critical_mismatch`; `FOB`+`collect` `match`; `FOB`+`prepaid` `critical_mismatch`.

**`ref_line_item_set`**: invoice has an item the order lacks → `critical_mismatch`; order has an item not invoiced → `minor_mismatch`; both lists align → `match`.

**Matching**: identical `item_code` → matched regardless of description; `"Cotton Fabric"` and `"100% Cotton Woven Fabric"` score above 0.3 and below 0.6 → ambiguous, resolved by the semantic validator; `"Cotton Fabric"` and `"Polyester Yarn"` → no match.

---

## 7. Adding or changing a rule

1. Add the `check_id` and its row to Data Models §5.1 and §5.2 first.
2. Specify the rule in §3 of this document with inputs, algorithm, outcomes, and test vectors.
3. Implement it in the right `rules/` module as a pure function; register its tool in `TOOL_REGISTRY` if it is planner-callable.
4. Add unit tests with the vectors, and a Mutation in the Synthetic Data Spec that exercises it.
5. Run the severity-table coverage test. It must pass before the change is reviewed.

---

## 8. Open items for domain review

These values are defensible defaults, not facts about customs practice. They live in `tolerances.py` and should be confirmed with a freight practitioner before real-document use:

- Weight bands (0.1% / 1%) and the 0.5 kg floor.
- The 30-day window in `date_order`.
- Whether `incoterm_freight_terms` should be a warning or silent for forwarder-prepaid freight.
- The severity assigned to an invalid GSTIN (warning here; some filers may treat it as blocking).
- The `ref_quantity` under-shipment rule, which cannot see earlier partial shipments against the same order.
