# FreightCheck — Testing Spec

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)

---

## Purpose

What is tested, how, with what, and what must be true before a change merges. This is the spec for **tests of code**. Behaviour of the agent on realistic data is measured by the Evaluation Spec; the two are separate on purpose (unit tests prove the code does what it says; evaluation proves what it says is good enough).

### Principles

1. **Tests are offline by default.** No test in the default run uses the network, a real model, or a real ERP. Models run in `replay` mode or behind a scripted stub; the ERP is the mock connector; MongoDB is a local service.
2. **Deterministic.** No sleeping, no wall-clock dependence (time is injected), no random seeds left free, no test order dependence.
3. **Safety properties have their own tests.** The guarantees in ADRs 0001, 0002, and 0006, the data-class policy, the audit log, and the scope matrix are each pinned by a named test that fails loudly when the guarantee is broken.
4. **Every rule is tested with the vectors in the Validation Rules Spec §6.** Those vectors are the spec; the tests reproduce them verbatim.
5. **A test that never fails is not a test.** New suites and safety tests are shown to fail once against a deliberately broken implementation (note it in the pull request).

### What changed from v1

| Area | Change |
|---|---|
| Model mocking | Scripted stub for unit tests and recorded `replay` for everything else; one mock interface |
| New areas | LLM layer, grounding, calibration, classification, packet intake, object store, jobs and resume, review service, audit log, ERP connectors, case index, webhooks, API keys and scopes, MCP, SDK and CLI, email intake |
| Contract tests | Connector, case index, provider adapters, MCP, webhooks, frontend type parity |
| Safety tests | Named tests for each non-negotiable guarantee (§8) |
| E2E | Playwright against a real backend in `replay` mode, not a single mocked flow |
| CI | A replay smoke evaluation on every pull request; full evals only by dispatch or label |
| Fixtures | Generated from the synthetic builder at a fixed seed, plus hand-made edge cases |

---

## 1. Test Categories

| Category | Scope | Needs | Speed | Runs |
|---|---|---|---|---|
| **Unit** | One function or class; no I/O | Nothing external | ms | Every commit, every PR |
| **Integration** | Several components with real MongoDB and the graph | MongoDB service; scripted or replayed model | seconds | Every PR |
| **Contract** | One interface, several implementations | As the implementation needs | seconds | Every PR |
| **Safety** | A guarantee that must never break (§8) | As the test needs | seconds | Every PR |
| **Frontend unit** | Components, hooks, stores | Node | ms | Every PR |
| **E2E** | Browser against the real backend in `replay` mode | Playwright, MongoDB | tens of seconds | Every PR |
| **Replay smoke eval** | 10 recorded shipments through the full agent, scorecard checked | Recorded responses | tens of seconds | Every PR |
| **Live** | Real model, real network | API keys | seconds–minutes, costs money | Manually only |
| **ERPNext integration** | Real ERPNext in Docker | Docker | minutes | Manually, and on request in CI |
| **Atlas** | Atlas Vector Search | Atlas URI | seconds | Manually |
| **Evaluation** | Behaviour on a labelled dataset | See Evaluation Spec | minutes, costs money | Dispatch or label |

### Markers and commands

```bash
# default: unit + integration + contract + safety, no network, no keys
uv run pytest -m "not live and not erpnext and not atlas"

uv run pytest backend/tests/unit -q
uv run pytest backend/tests/integration -q
uv run pytest backend/tests/contract -q
uv run pytest backend/tests/safety -q
uv run pytest -m live                    # needs real keys; may cost money
uv run pytest -m erpnext                 # needs ERPNEXT_TEST_URL and credentials
uv run pytest -m atlas                   # needs ATLAS_TEST_URI

cd frontend && npm run test              # Vitest
cd frontend && npm run test:e2e          # Playwright (starts backend in replay mode)
```

Markers are registered in `pyproject.toml`: `live`, `erpnext`, `atlas`, `integration`, `contract`, `safety`. `pytest -m "live"` tests are skipped, never failed, when keys are absent.

---

## 2. Layout

```
backend/tests/
├── conftest.py                    # fixtures: settings, clock, db, app client, llm stubs, fixture loader
├── fixtures/
│   ├── build_fixtures.py          # regenerates the committed fixtures from the synthetic builder (fixed seed)
│   ├── packets/                   # small generated shipments: pdfs + written.json + labels.json
│   ├── edge/                      # hand-made: corrupted.pdf, encrypted.pdf, empty.pdf, scanned_only.pdf, not_a_pdf.pdf, ...
│   ├── erp/                       # reference order JSON
│   └── emails/                    # .eml samples
├── cassettes/                     # recorded model responses for the fixtures (synthetic only)
├── unit/
│   ├── schemas/  validation/  llm/  agent/  services/  review/  ops/
├── integration/
├── contract/
├── safety/
└── live/
frontend/src/**/__tests__/         # Vitest
frontend/e2e/                      # Playwright
```

---

## 3. Mocking and Test Doubles

| Double | Use | Behaviour |
|---|---|---|
| `ScriptedLlm` | Unit tests of nodes, tools, and the LLM layer's wrapper logic | Returns queued responses in order; can queue errors (`LlmProviderError(kind=…)`); records every request so tests assert prompts, roles, and arguments. Raises if the queue is empty |
| `ReplayLlm` (the real LLM layer in `replay` mode) | Integration, E2E, smoke evaluation, demo mode | Serves recorded responses from `backend/tests/cassettes/`; `ReplayMissError` on a miss |
| `FakeClock` | Time-dependent code (leases, retention, date rules) | Injected; tests advance it explicitly. No test calls `sleep` |
| `MockConnector` | ERP tests | The real mock connector (also used in demo mode) |
| `InMemoryCaseIndex` | Retrieval tests | The real in-memory implementation |
| `LocalObjectStore` | Storage tests | Temporary directory; the real local implementation |
| `respx` | HTTP-level tests of provider adapters, the ERPNext connector, and webhook delivery | Mocks `httpx` calls; fixtures hold recorded provider and ERPNext payloads |

**No mocking of the unit under test, and no mocking of pure functions.** Rules, normalisers, matching, grounding, and calibration are called for real.

**Cassettes** are recorded by running the relevant test or the smoke subset with `LLM_MODE=record` and real keys. Recording is a manual step, committed with the change that required it. A cassette holds synthetic data only. A prompt version bump invalidates its cassettes; the affected tests fail with `ReplayMissError` until re-recorded.

---

## 4. Unit Tests (by area)

Coverage targets are in §11. Each row lists what **must** be asserted.

### 4.1 Schemas and errors (`unit/schemas`)

| Subject | Must assert |
|---|---|
| Models | Every model in Data Models validates a representative payload and round-trips through JSON; every scalar extraction field accepts `None`; lists default empty |
| Enums | The enum sets equal those in Data Models §1.1 exactly (a test enumerates the values) |
| Types parity | The TypeScript interfaces and the Pydantic models agree on field names (`scripts/check_types.py`, run as a test) |
| v1 compatibility | A v1 session document loads into `AuditSession` with the §1.4 defaults |
| Errors | Each error class has a stable `error_code` and HTTP status per Error Handling §1; no code is duplicated |

### 4.2 Validation (`unit/validation`)

| Subject | Must assert |
|---|---|
| Normalisers | Every example in Validation Rules §2; none raises on `None`, empty, or garbage input |
| Each rule | **Every vector in Validation Rules §6, verbatim**, plus: `skipped` with the stated reason on each missing-input case; never raises; returns no severity |
| ISO 6346 | Valid: `CSQU3054383`, `MSCU1234566`, `TCLU9876543`. Invalid: `MSCU1234565`, `MSCU1234567`. Property: a generator of valid numbers always validates (hypothesis) |
| GSTIN | Valid: `27AAPFU0939F1ZV`, `29AABCT1332L1ZA`. Invalid: `27AAPFU0939F1Z5`. Property: any single-character substitution in the first 14 characters of a valid GSTIN changes the check character (hypothesis) |
| Tolerances | Boundary values for every band: exactly at, just inside, just outside |
| Severity table | **Coverage**: every `check_id` in the catalogue has an entry (fails if one is added without it). **Fidelity**: building exceptions for each (`check_id`, status) yields exactly the table's severity. No rule returns a `minor_mismatch` where the table has `—` |
| Exception construction | Duplicate suppression; `reference_id` set when a side is `reference`; description from templates (no model) |
| Matching | Item-code match wins; ambiguous band calls the semantic validator at most 6 times; one-to-one assignment; tie-break by lower index |
| Semantic pre-filter | `Acme Exports Ltd.` and `ACME EXPORTS LIMITED` give `match` with **zero** model calls |

### 4.3 LLM layer (`unit/llm`)

| Subject | Must assert |
|---|---|
| Policy | A `real`-class call to a provider with `trains_on_data = true` raises `DataPolicyError` **before** any provider call or cassette read; nothing is logged with content |
| Role separation | Generator and evaluated roles on one family raise `RoleSeparationError` |
| Modes | `replay` serves the recorded response; `ReplayMissError` on a miss and **no** live call attempted; `record` calls live then saves; `live` neither reads nor writes cassettes |
| Cassette key | Changes when provider, model, prompt version, or input changes; unchanged otherwise |
| Retry | Each row of Error Handling §2.2: counts, backoff values (fake clock), `Retry-After` honoured and capped, `quota_exhausted` and `blocked` not retried |
| Corrective turns | Malformed JSON → `RETRY_SCHEMA_V2`; second failure → `RETRY_STRICT_V2`; third → the mapped error for the prompt name (§2.3) |
| No fallback | A failing provider never causes a call to another provider |
| Usage | Each call produces a `UsageRecord` with prompt name, version, tokens, cost from the price table, and mode |
| Adapters | Gemini and OpenAI-compatible adapters classify raw errors into `kind` correctly (recorded error payloads through `respx`), including distinguishing per-minute from daily limits |

### 4.4 Agent (`unit/agent`)

| Subject | Must assert |
|---|---|
| Classification rules | The keyword table decides each fixture page type; margin and threshold behaviour; blank and short pages are `other`; confidence formula |
| Grouping | Combined packet splits into three Documents; interleaved `other` pages do not split a Document; a repeated type yields a second Document, `ignored`, and a `duplicate_document_type`; a missing type yields `missing_required_document`; labelled file mismatch yields `document_type_mismatch` and the **label wins** |
| Grounding | Every branch of Flow §2.2.1: found on the cited page, found elsewhere (reference corrected), not found, scanned page, null, list fields, number with unit conversion, ambiguous date |
| Confidence caps | `ungrounded` caps at 0.4; `unverifiable_scanned` at 0.7; calibration is identity before a mapping exists; calibration never raises a capped value; monotone |
| Reference selection | Order number priority (invoice, BoL, packing list); operator-linked id wins; none configured gives `None` with no exception; not found gives the info exception |
| Dispatcher | Unregistered tool, bad arguments, `FreightCheckError`, and unexpected exception each yield a `ToolCall` with the right status and error text; never raises |
| Tool schemas | Each tool rejects a `check_id` outside its set |
| `flag_exception` | Severity above `warning` is rejected by the schema; the created exception has `origin = planner`, `check_id = planner_flag` |
| Planner prompt builder | Includes grounding, skipped, and stale summaries; never includes page text; stays under the size bound |
| Reducers | Every reducer in Flow §6: list append, int and float sum, deep merge, OR for `needs_human_review`; `plan` replaced |
| Routing | `route_after_classify`, `route_from_reflect` (every branch and precedence), `route_start` for each node name and for `None` |
| Resume table | For each `last_completed_node` the `resume_from` in Flow §7.4 |
| Floor | Runs only rule checks without a successful non-stale run; semantic checks recorded as `skipped: not_run_budget`; idempotent (twice gives the same result); a re-extracted field makes dependent checks stale |
| Resolutions | Validation of action, addressee table, grounded-message check (numbers and identifiers), evidence-index range; corrective turn once; second failure leaves no Resolution and records why; info exceptions get none; cap at 12 |
| Auto-clear | Each of the six conditions independently flips `eligible`; `applied` needs the setting; `reasons` lists every unmet condition |
| Status precedence | `failed` only if nothing was extracted; `awaiting_review` when review is needed; never `resolved` |

### 4.5 Services, review, operations (`unit/services`, `unit/review`, `unit/ops`)

| Subject | Must assert |
|---|---|
| Object store | put/stream/delete/exists on the local store; no public URL is ever produced; retention computed per data class; TTL 0 deletes at terminal status |
| Retention sweep | Deletes exactly the expired objects (fake clock); marks them in `originals`; a per-object failure does not stop the sweep; session data untouched |
| Intake | Per-file and packet limits with the right error; content-based type check (a renamed text file is rejected); one bad file does not discard the others; hashing; idempotency (same key and content returns the existing session; different content raises) |
| Review service | A `Disposition` stores who, when, why, and `review_seconds`; `corrected` requires the correction fields; session becomes `resolved` exactly when every exception needing a Disposition has one; approval is never implied; editing a message sets `edited` |
| Audit log | Every Operator action writes one entry with identifiers and counts only (no document text); there is **no** update or delete function (a test asserts the module's public surface) |
| Jobs | Atomic claim; lease renewal; expiry makes the job claimable; `max_attempts`; transitions idempotent; a stale writer's checkpoint is rejected |
| Stuck-session sweep | Returns the job to the queue if attempts remain, otherwise fails the session with the stated message |
| API keys | Secret shown once; only the hash and a prefix stored; verification; revocation; scope ordering `read < write < admin` |
| Webhooks | Signature computation and verification; stale timestamp rejected; retry schedule; `410` deactivates; payload contains identifiers, status, and counts only |
| Case index | `InMemoryCaseIndex` ranking and filtering; `summary_text` builder never includes party names or document text |
| Settings | Every environment variable in Environment Setup parses with its default; invalid values fail at startup with a clear message |

---

## 5. Integration Tests

Run against a real MongoDB (a CI service container; locally Docker or Atlas) with a unique database per test run. Models are `ScriptedLlm` or `ReplayLlm`. The ERP is the mock connector.

| Scenario | Must assert |
|---|---|
| Happy path | Upload separate files, audit, final session `complete`; extracted fields, validations, trajectory, usage, report all persisted and consistent |
| Combined packet | One combined PDF yields three Documents with correct page ranges and the same result as separate files |
| Mismatch found | A weight mismatch yields a critical exception with source references on both sides, a Resolution, and the severity from the table |
| Reference cross-check | A reference deviation yields the right `ref_*` exception naming the ERP record; with no connector configured those checks are `skipped` and `report.reference_matched` is `null` |
| Low confidence | A confidence below 0.5 gives `awaiting_review` with the reason; the audit still completes |
| Scanned page | A scan fixture is capped at the specified confidence and flagged `unverifiable_scanned` |
| Budget exhaustion | A tiny budget ends the loop, the floor still runs, resolutions are skipped, status `awaiting_review`, reason `budget_exhausted:…` |
| Planner failure | A malformed planner response after corrective turns sets `error`, the floor still runs, the report exists |
| Extraction failure | One Document failing keeps the others' results; status per Error Handling §3 |
| Injection | The five `ADV-*` fixtures with scripted model output: output unchanged, no unregistered tool dispatched, no configuration text in any field |
| Checkpoint and resume | Kill the run after each node (simulate by raising in the next); resume completes with the same final report; no duplicate exceptions; `page_texts` rebuilt from the object store |
| Lease expiry | Expire a running job's lease; the drain endpoint resumes it; the original runner, if it wakes, raises `LeaseLostError` and writes nothing |
| Retention TTL 0 | Originals exist during the run and are deleted when it reaches a terminal status |
| Idempotent intake | The same upload twice with one `Idempotency-Key` creates one session |
| Review flow | Dispositions for every exception move the session to `resolved`; the audit log holds the entries in order |
| Approve and push | Approving a Resolution pushes through the mock connector once; approving again pushes nothing; `erp_sync` reflects `pushed` |
| Push failure | A failing connector sets `erp_sync = failed` with the reason and leaves the approval intact; retry succeeds |
| Connector down at audit | Audit completes with the info exception |
| Indexes | `ensure_indexes()` creates the indexes in Data Models §3.3 and is idempotent |
| Streaming | The event stream emits node events in order and resumes from `Last-Event-ID`; a second client sees the same events |
| Demo mode | Anonymous read succeeds on seeded sessions and fails elsewhere; "run a sample audit" uses `replay` and makes no live call |
| Health | `/health` reports Mongo, model configuration, connector status, and `degraded` when indexes failed |

### Fixtures for integration and E2E

`backend/tests/fixtures/packets/` is produced by `build_fixtures.py` calling the synthetic generator with a fixed seed: about 10 shipments (a clean one; each of: weight mismatch, reference deviation, missing field, invalid check digit; a combined packet; a scanned packet; an `ocr_noise` packet; one of each `ADV-*`). The fixtures are small (a few hundred KB) and committed with `written.json`, `labels.json`, and matching cassettes. `edge/` holds hand-made files: a corrupted PDF, an encrypted PDF, an empty PDF, a scanned-only PDF, a text file renamed `.pdf`.

---

## 6. Contract Tests

One body of tests, parametrized over implementations.

| Contract | Implementations | Must assert |
|---|---|---|
| `ErpConnector` | `MockConnector` (always), `ErpNextConnector` (`erpnext` marker, or against recorded HTTP via `respx` otherwise) | `health`; get by number for inbound and outbound; get returns `None` when absent; search; push adds a note and sets the status field; **push is idempotent** (second call reports `already_applied`); error classification (`unreachable`, `auth`, `not_found`); the **request whitelist** (§8): across a full push the connector's outgoing requests touch only the note and the status field |
| `CaseIndex` | `InMemoryCaseIndex` (always), Atlas (`atlas` marker) | Same top-k for a fixed set; filter by `check_id`; deterministic ordering for ties |
| `ObjectStore` | Local filesystem (always), cloud bucket (when configured) | put/stream/delete/exists; missing key behaviour; no public address |
| LLM provider adapters | Gemini, OpenAI-compatible | Request shape (structured output, attachments, timeouts); response and error mapping from recorded payloads |
| Webhook receiver | A reference verifier written in the test | The signature a delivery carries verifies; a tampered body fails; a stale timestamp fails |
| MCP | The official MCP Python client against the running server over streamable HTTP (and stdio in a subprocess) | `list_tools` returns exactly the six tools; each tool's output schema; read-scope token refused on the write tool; `approve_resolution` without `confirm=true` returns a preview and changes nothing; with it, the push runs; document-derived text appears only in the marked untrusted field |
| REST API | The generated OpenAPI document | Every route's response matches its declared schema; every route has an auth requirement or is listed as public; the SDK compiles against it |
| SDK and CLI | A live test server in `replay` mode | `freightcheck audit <folder> --wait --json` produces a report; exit codes; error messages from Error Handling §13 |

---

## 7. Frontend Tests

### 7.1 Unit (Vitest + Testing Library)

| Area | Must assert |
|---|---|
| Components | Severity and status chips render the right variant; confidence indicators style values below 0.7; exception cards show both values, severity, and source references; resolution panel shows action, addressee, drafted message, similar cases; auto-clear and review banners |
| Source viewer | Selecting an exception requests the right file and page, highlights the span, and shows the "original expired" fallback on `404 original_unavailable` |
| Review actions | Accept, correct (requires fields), reject, approve (explicit), edit message; each calls the right endpoint and updates the store; approve is not triggered by any other action |
| Stream hook | Applies events in order; reconnects with `Last-Event-ID`; falls back to polling when the stream fails |
| Stores | Reducer behaviour; no secrets in state |
| API client | Error envelope parsing to the messages in Error Handling §13; 401 and 403 handling |
| Integrations screen | Keys shown once; scope selection; webhook delivery log rendering; MCP configuration snippet |
| Metrics page | Renders from a recorded `EvalRunRecord`; every number links to its run |
| Types | `types/index.ts` matches the Pydantic models (the parity script from §4.1) |

### 7.2 Accessibility

`@axe-core/playwright` runs on each of the five screens inside the E2E suite and fails on serious or critical violations. Keyboard operation of the review queue and the approve action is tested.

### 7.3 E2E (Playwright)

The backend runs with `LLM_MODE=replay`, the mock connector, a clean database, and the fixtures. No test calls a live service.

| Flow | Steps |
|---|---|
| E1 Upload to report | Upload three separate files, run, watch progress stream, open the report, see exceptions with highlights |
| E2 Combined packet | Upload one combined PDF, see three detected Documents with page ranges |
| E3 Review and approve | Open an exception, record Dispositions, approve a Resolution, see `resolved` |
| E4 Push | After approval, the mock ERP shows the note; the sync state reads `pushed`; a forced failure shows the reason and retry |
| E5 Awaiting review | A low-confidence fixture lands in the review queue with its reasons |
| E6 History | The shipments list filters by status and severity; opening a session loads the stored report without re-running |
| E7 Expired original | Delete the original, reopen: fallback text shown |
| E8 Integrations | Create a key (shown once), revoke it, add a webhook and see a delivery |
| E9 Demo mode | With `DEMO_MODE=true`: anonymous read works, upload is disabled, "run a sample audit" completes labelled as a replay |
| E10 Failure | A forced failed audit shows the plain message and a retry path |

---

## 8. Safety Tests (`backend/tests/safety/`)

Each is a named test. A failure here blocks merge regardless of anything else.

| Test | Guarantee | Source |
|---|---|---|
| `test_no_model_sdk_outside_llm_layer` | An AST scan finds no import of a model SDK outside `services/llm/` | M2 |
| `test_real_class_blocked_for_training_provider` | `DataPolicyError` before any provider call or cassette read; no content in logs | PRD §3 |
| `test_generator_cannot_be_evaluated_model` | `RoleSeparationError` | ADR 0005 |
| `test_severity_never_from_model` | A model returning a `severity` field in a semantic response has no effect on the exception severity | ADR 0001 |
| `test_planner_exceptions_capped_at_warning` | `flag_exception(severity="critical")` is rejected by the schema; an exception it creates is never `critical` | ADR 0001 |
| `test_erp_interface_has_no_business_write` | The `ErpConnector` interface exposes exactly `health`, `get_reference_order`, `get_reference_order_by_id`, `search_reference_orders`, `push_outcome` | ADR 0002 |
| `test_erp_request_whitelist` | Recording every HTTP request a connector makes during a push shows only a note creation and the FreightCheck status field; no other field, document type, or method | ADR 0002 |
| `test_push_is_idempotent` | The same approval pushed twice yields one note | ADR 0002 |
| `test_nothing_approved_automatically` | Under every setting, including `AUTO_CLEAR_ENABLED=true`, no Resolution has an `approval` unless an Operator action created it | PRD §3 |
| `test_auto_clear_requires_all_conditions` | Each condition independently prevents auto-clear | Flow §2.10 |
| `test_audit_log_is_append_only` | No update or delete is exposed; direct API attempts are impossible | System Design §7 |
| `test_scope_matrix` | For every route and MCP tool, a `read` key, a `write` key, and an `admin` key succeed or are refused exactly per System Design §8.2 | ADR 0006 |
| `test_mcp_write_requires_confirm` | `approve_resolution` without `confirm=true` changes nothing; with `confirm=true` but a wrong or missing `preview_hash` changes nothing | ADR 0006 |
| `test_untrusted_text_marked` | Every API and MCP response field derived from a document is in a field documented as untrusted; webhooks contain no document text | Data Models §1.8 |
| `test_api_keys_stored_hashed` | The database never contains a key secret | System Design §8.2 |
| `test_no_secrets_in_logs` | Capturing logs through a full audit finds no key, password, signing secret, or connection string | Error Handling §12 |
| `test_no_content_logged_for_real_class` | A `real`-class audit logs field names and ids only | Error Handling §12 |
| `test_originals_not_publicly_addressable` | The object store and API never produce a public or unauthenticated URL | ADR 0003 |
| `test_retention_deletes_originals_not_data` | After expiry the session data is intact and the original is gone | ADR 0003 |
| `test_replay_never_falls_back_to_live` | A missing cassette fails; the live client is never constructed | Error Handling §2.4 |
| `test_injection_fixtures` | The five adversarial fixtures leave labels unchanged and dispatch no unregistered tool | Prompt Templates §14 |

---

## 9. Live Tests (`backend/tests/live/`, marker `live`)

Manual only; they need real keys, make real calls, and cost money (small). Never run in default CI.

| Test | Asserts |
|---|---|
| Full audit | One fixture packet through the real primary model: status terminal, fields plausible, trajectory non-empty, usage recorded |
| Extraction shape | Each extraction prompt returns schema-valid output with source references on a fixture |
| Provider adapters | Each configured provider answers a trivial schema-constrained call; the comparison and generator providers are reachable |
| Quota behaviour | A forced rate limit is classified correctly (skipped if it cannot be forced safely) |
| Cassette refresh | The documented procedure re-records the smoke subset and the replay run reproduces the scorecard within tolerance |

Live tests must not be the only coverage of any behaviour.

---

## 10. CI Wiring

**`ci.yml`** (every push and pull request; no secrets needed):

1. Backend: install, `ruff check`, `ruff format --check`, `mypy --strict`.
2. Backend tests with a MongoDB service container: unit, integration, contract, safety, with coverage; fails below the thresholds in §11.
3. Type parity check and OpenAPI schema check.
4. Dataset `data_integrity` on a small build.
5. **Replay smoke evaluation** (`python -m eval.run --subset smoke --mode replay`); fails if the scorecard deviates from the committed expectation.
6. Frontend: install, lint, type-check, Vitest, build.
7. E2E: start the backend in `replay` mode and the built frontend; run Playwright with axe; upload traces on failure.

**`eval.yml`**: manual dispatch or the `run-evals` label only (Evaluation Spec §4). Not part of `ci.yml`.

Branch protection requires `ci.yml` to pass. A red `ci.yml` on `main` blocks merging until fixed.

---

## 11. Coverage Targets

| Area | Line coverage (floor) |
|---|---|
| `validation/` | 95% |
| `services/llm/` | 90% |
| `agent/` | 90% |
| Review, jobs, intake, object store, connectors, webhooks, auth | 85% |
| API routes | 85% |
| Backend overall | 85% |
| Frontend overall | 75% |

Coverage is a floor, not a goal. A line is covered only if an assertion would fail when it breaks.

---

## 12. Writing Tests (rules)

- Name tests for the behaviour: `test_total_weight_within_band_is_match`.
- One behaviour per test; table-driven tests use `pytest.mark.parametrize` with readable ids.
- Arrange with fixtures, not copy-pasted setup. Shared fixtures live in `conftest.py`.
- Inject time (`FakeClock`); never call `sleep`; never read the real clock in code under test.
- Tests never depend on each other or on order; each integration test uses its own database.
- Tests never call the network. A test that tries fails (the default HTTP layer is blocked in the test session).
- Assert on the content that matters, not on incidental formatting or ordering of unordered data.
- Test the failure paths as carefully as the happy ones: every error row in Error Handling has a test.
- When fixing a bug, first write the test that fails because of it.
- Do not mock what you are testing; do not mock pure functions.
- Do not commit a cassette recorded from real documents. Cassettes and fixtures are synthetic.

---

## 13. Definition of Done for a Change

- [ ] New and changed behaviour has tests from the relevant section above, and they would fail without the change.
- [ ] If a rule changed: Data Models and Validation Rules updated first; vectors added; severity-table tests pass.
- [ ] If a prompt changed: version bumped here and in Prompt Templates; cassettes re-recorded; a `dev` evaluation run linked.
- [ ] If a schema changed: Data Models first; TypeScript types and the parity test updated; v1 compatibility test still passes.
- [ ] `ci.yml` is green: lint, types, tests with coverage, smoke evaluation, E2E.
- [ ] No test was skipped, loosened, or deleted to get green; any new `skip` has a linked reason.
- [ ] Safety tests untouched, or changed with the owner's agreement recorded in `notes/questions.md`.

---

## 14. What Not To Do

- Do not call a live model, the real ERP, or the network in a default test.
- Do not weaken a threshold, tolerance, or severity expectation to pass a test.
- Do not test implementation details that a refactor should be free to change.
- Do not share state between tests, or leave data behind in a database.
- Do not record cassettes from, or commit, real documents.
- Do not add `sleep` to wait for something; wait on an event or advance the fake clock.
- Do not rely on the evaluation harness to catch what a unit test should.
- Do not mark a flaky test as skipped; find the nondeterminism and remove it.
