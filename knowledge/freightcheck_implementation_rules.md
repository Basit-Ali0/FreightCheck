# FreightCheck — Implementation Rules

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)

---

## Purpose

Folder structure, naming conventions, coding patterns, approved dependencies, logging, and the rules a coding agent must follow so that every file looks like it came from one hand. Inconsistency between files makes the codebase harder to navigate and review.

### What changed from v1

| Area | Change |
|---|---|
| Layout | New backend modules (LLM layer, object store, jobs, review, connectors, MCP, validation), a `client/` package, a larger `eval/` tree, `scripts/` |
| Dependencies | Approved list extended; two v1 bans reversed deliberately (TanStack Query) or narrowed (vector databases); LangSmith replaced by Langfuse (§6) |
| Storage | "Do not write PDFs to disk; the upload cache is memory-only" replaced by "PDFs exist only in the object store" (ADR 0003) |
| Settings | `get_settings()` with test overrides instead of a bare singleton; environment variable names in Environment Setup |
| Logging | Real-class redaction; new required events |
| Frontend | shadcn/ui on Radix, TanStack Query, PDF.js, Recharts; one font family |
| Commits | Milestone tags are `V2-M<n>` |

---

## 1. Repository Layout

```
FreightCheck/
├── AGENTS.md                           # one screen: "read knowledge/freightcheck_agent_briefing.md"
├── knowledge/                          # all specs (this folder)
│   ├── freightcheck_*.md
│   ├── CONTEXT.md
│   └── adr/
├── notes/                              # agent working notes: questions.md, eval_log.md, manual_steps.md, m5_verification.md
├── backend/
│   ├── pyproject.toml   uv.lock   .env.example
│   ├── Dockerfile   Dockerfile.eval
│   ├── src/freightcheck/
│   │   ├── main.py                     # FastAPI app, middleware, router mounting, startup
│   │   ├── settings.py                 # pydantic-settings; get_settings()
│   │   ├── logging_config.py
│   │   ├── errors.py                   # exception hierarchy (Error Handling §1)
│   │   ├── runner.py                   # run_job, LeaseKeeper, build_state
│   │   ├── api/
│   │   │   ├── deps.py                 # auth, the single scope dependency, rate limiting, request id
│   │   │   ├── health.py  auth.py  upload.py  audit.py  sessions.py  events.py  files.py
│   │   │   ├── review.py  erp.py  integrations.py  metrics.py  demo.py  study.py  internal.py
│   │   │   └── mcp_mount.py            # mounts the MCP server at /mcp
│   │   ├── schemas/                    # Data Models §1, one module per group
│   │   │   ├── enums.py  documents.py  reference.py  audit.py  agent.py  ops.py  api.py
│   │   ├── services/
│   │   │   ├── mongo.py                # client, ensure_indexes, one repository per collection
│   │   │   ├── pdf.py                  # PyMuPDF: text layer, page slicing, page images
│   │   │   ├── intake.py               # limits, hashing, idempotency, packet creation
│   │   │   ├── jobs.py                 # enqueue, atomic claim, lease, drain, stuck-session sweep
│   │   │   ├── retention.py
│   │   │   ├── review.py               # dispositions, approvals, resolved rule, preview hash
│   │   │   ├── audit_log.py            # append-only; exposes append() and read functions only
│   │   │   ├── auth.py                 # admin tokens, API keys, scopes
│   │   │   ├── webhooks.py             # subscriptions, signing, delivery, SSRF checks
│   │   │   ├── email_intake.py
│   │   │   ├── embeddings.py
│   │   │   ├── metrics.py
│   │   │   ├── demo.py
│   │   │   ├── llm/
│   │   │   │   ├── client.py           # LlmClient.call: policy, modes, retries, usage
│   │   │   │   ├── policy.py           # data-class policy, role separation
│   │   │   │   ├── cassettes.py        # record / replay
│   │   │   │   ├── pricing.py          # versioned price table
│   │   │   │   ├── tracing.py          # Langfuse exporter
│   │   │   │   └── providers/          # gemini.py  openai_compat.py
│   │   │   ├── object_store/           # base.py  local.py  gcs.py
│   │   │   ├── case_index/             # base.py  memory.py  atlas.py
│   │   │   └── erp/                    # base.py  mock.py  erpnext.py  mapping_erpnext.py  factory.py
│   │   ├── validation/                 # Validation Rules Spec §1.2
│   │   │   ├── normalize.py  tolerances.py  severity.py  matching.py
│   │   │   ├── rules/                  # crossdoc.py arithmetic.py incoterms.py containers.py hs.py dates.py reference.py system.py
│   │   │   └── locale/                 # in_.py  ports.py
│   │   ├── mcp/
│   │   │   ├── server.py               # tool registration, schemas, scope checks
│   │   │   └── tools.py                # thin wrappers over the service layer
│   │   └── agent/
│   │       ├── graph.py  state.py  edges.py
│   │       ├── prompts.py              # every prompt string (Prompt Templates)
│   │       ├── tools.py  dispatcher.py # registry and dispatch (Flow §4–§5)
│   │       ├── classify_rules.py  grounding.py  calibration.py  floor.py
│   │       └── nodes/                  # classify_and_split.py extract_all.py fetch_reference.py plan_validations.py
│   │                                   #   execute_tool.py reflect.py recommend_resolutions.py compile_report.py
│   ├── tests/                          # Testing Spec §2
│   ├── eval/
│   │   ├── run.py                      # CLI (Evaluation Spec §3)
│   │   ├── suites/                     # one module per suite
│   │   ├── synthetic/                  # Synthetic Data Spec §3.1
│   │   ├── data/                       # generated; gitignored except manifest and subset lists
│   │   ├── published/                  # latest published run summaries (committed)
│   │   ├── study/                      # analyze.py, study_set.json
│   │   ├── review_export.py
│   │   └── reports/  cache/            # gitignored
│   └── demo/seed/                      # seeded demo sessions and samples
├── client/                             # the distributable client and CLI
│   ├── pyproject.toml
│   └── src/freightcheck_client/        # client.py async_client.py models.py cli.py mcp_proxy.py
├── frontend/                           # Frontend Spec §10
├── scripts/                            # hash_password.py  erpnext_setup.py  erpnext_seed.py  seed_study.py
│                                       #   review_metrics.py  check_types.py
├── docker-compose.erpnext.yml
├── .github/workflows/                  # ci.yml  eval.yml  deploy.yml
├── .gitignore   README.md
```

**Rules**: a module goes in the folder that matches its responsibility; no module imports "upward" (for example `validation/` never imports from `agent/`, and `agent/` imports services only through their public interfaces). `schemas/` imports nothing from the rest of the package.

---

## 2. Backend — Python Conventions

### 2.1 Version and tooling

Python 3.11+. Dependency manager `uv` (lockfile committed). Formatter `ruff format`; linter `ruff check` with rules `E, F, I, N, UP, B, A, C4, PT, SIM, RET, ARG, PL, RUF, S` (S adds security checks; test files may ignore the assert rule); line length 100; `mypy --strict` must pass on `backend/src` and `client/src`.

### 2.2 Naming

| Thing | Convention | Example |
|---|---|---|
| Modules | `snake_case.py` | `audit_log.py` |
| Classes | `PascalCase` | `LeaseKeeper` |
| Functions, methods | `snake_case` | `run_floor()` |
| Constants | `UPPER_SNAKE` | `TOOL_REGISTRY` |
| Env vars | `UPPER_SNAKE`, exactly as in Environment Setup | `AGENT_TOKEN_BUDGET` |
| Pydantic fields, enums, check ids | exactly as in Data Models | `bill_of_lading_number` |
| LangGraph node names, tool names | `snake_case` strings equal to the function name | `"recommend_resolutions"` |
| Tests | `test_<behaviour>` in `test_<thing>.py` | `test_total_weight_within_band_is_match` |

### 2.3 Style

- Every public function and class is fully typed and has a one-line docstring. Tool functions carry docstrings copied verbatim from System Design §5.5 (the model reads them).
- Absolute imports only; one import per line.
- f-strings, except prompts (`.format()`, so placeholders are explicit).
- No `print()` (lint-enforced). No bare `except:`. No mutable default arguments. No wildcard imports.
- Time: never call `datetime.now()` in logic; take a clock (`Clock` protocol, `utcnow()` helper in one module) so tests can fake it.
- Randomness and ids: ids come from one helper (`new_id()`); never `random` in production logic.

### 2.4 Settings

All configuration lives in `settings.py` via `pydantic-settings`. Variable names, types, and defaults are defined in **Environment Setup §3**; do not invent any.

```python
@lru_cache
def get_settings() -> Settings: ...
```

- `get_settings()` is the only way to read settings; FastAPI routes receive it as a dependency, other code receives it as an argument or calls the function.
- Tests override it through a fixture (`settings_override(**kwargs)`) that clears the cache.
- Never read `os.environ` outside `settings.py`. Never hard-code a model id, URL, budget, tolerance, limit, or threshold that has a setting. Tolerances live only in `validation/tolerances.py`, severities only in `validation/severity.py`.
- A missing required variable fails at startup with a message naming it.

### 2.5 Async

- Endpoints, nodes, and services are `async def`. Mongo through Motor only.
- CPU-bound or blocking work (PDF text extraction and page rendering, hashing large files, image operations) runs with `asyncio.to_thread`.
- Concurrency inside a node uses `asyncio.gather` (or `TaskGroup`) with a semaphore where Error Handling or the Flow Spec gives a limit (resolutions: 4 at once).
- Every outbound HTTP call (providers, ERP, URL fetches, webhooks) has an explicit timeout from settings.

### 2.6 Errors

Raise the specific class from `errors.py`; catch specific classes; broad `except` only at the five boundaries named in Error Handling §1. Library exceptions are wrapped at the boundary. Inside agent tools, errors are returned as a failed `ToolCall`, not raised.

### 2.7 Models and data

- Pydantic v2 models are the contract. API handlers take and return the models from `schemas/`; do not return ad hoc dicts.
- State carried through the graph is plain dicts (serialised models), per Data Models §2.
- Documents derived from a session are never logged or cached outside the places the specs name.

### 2.8 Security rules (code level)

- Compare secrets and signatures with `hmac.compare_digest`.
- API keys: only a hash (with the pepper) and a prefix are ever stored.
- Webhook signing secrets: encrypted with `SECRET_BOX_KEY` at rest.
- Outbound URLs (webhooks, MCP `url` inputs) go through one `safe_fetch` helper that enforces the rules in Integrations Spec §2.4 and MCP Server Spec §5.1. No other code opens a connection to a user-supplied URL.
- File type is decided by content (signature), never by filename or `Content-Type`.
- No `eval`, `exec`, `pickle` on untrusted input, `shell=True`, or `yaml.load` without a safe loader.
- Every route declares its scope through the single `require_scope(...)` dependency; a route without one fails a test (Testing Spec §8).

---

## 3. Logging and Observability

### 3.1 Setup

`structlog`, JSON in production and console locally (`LOG_FORMAT`). `session_id`, `job_id`, and `request_id` are bound as context variables at the start of a request, a job, and a node.

### 3.2 Required events

The full list is in Error Handling §12 (v1's agent, Gemini-call (now `llm.call`), Mongo, and API events, plus job, intake, policy, connector, push, webhook, retention, auth, review, and auto-clear events). A milestone is not done if an event required for its features is missing.

Per-call fields on `llm.call`: `session_id`, `role`, `provider`, `model`, `prompt_name`, `prompt_version`, `mode`, `input_tokens`, `output_tokens`, `latency_ms`, `cost_usd`, `retry_count`.

### 3.3 Redaction

A structlog processor enforces Error Handling §12 mechanically: for any event bound to a session whose `data_class` is `real`, string values for keys named `value`, `values`, `text`, `text_span`, `message`, `prompt`, `response`, `party`, and `description` are replaced by `"[redacted]"` before rendering. The processor is tested. Secrets are redacted by key name (`*key*`, `*secret*`, `*password*`, `*token*`, `authorization`) for every session.

### 3.4 Tracing

Langfuse, through `services/llm/tracing.py`, behind `LANGFUSE_*` (absent keys disable it silently). One trace per audit; spans for nodes, tool calls, and model calls. For `real` sessions the exporter sends identifiers, timings, token counts, and cost only.

### 3.5 No print statements

`print()` is not allowed in committed code, including scripts under `scripts/` (use the logger or a CLI output helper).

---

## 4. Frontend — TypeScript Conventions

The pages, components, and behaviour are in the Frontend Spec. This section is the rules.

### 4.1 Stack

| Thing | Choice |
|---|---|
| Language | TypeScript 5.6+, `strict: true` |
| Framework | React 18 |
| Build | Vite 5+ |
| Styling | Tailwind CSS 3+ with design tokens (Frontend Spec §3) |
| Components | shadcn/ui (copied into `src/components/ui/`, built on Radix primitives) and `lucide-react` icons |
| Server state | **TanStack Query v5** |
| UI state | Zustand (upload staging, viewer state, auth) |
| Routing | React Router 6+ |
| HTTP | Native `fetch` wrapped in `api/client.ts`; SSE through `api/sse.ts` (fetch-based) |
| PDF | `pdfjs-dist` (rendering and text layer) |
| Charts | Recharts (metrics page only) |
| Notifications | `sonner` |
| Search palette | `cmdk` |
| Font | `@fontsource-variable/inter`, self-hosted (no external font requests) |
| Testing | Vitest, React Testing Library, `msw` for API mocking, Playwright with `@axe-core/playwright` |
| Lint and format | ESLint (`@typescript-eslint`, `react`, `react-hooks`, `jsx-a11y`), Prettier |

### 4.2 Naming

| Thing | Convention | Example |
|---|---|---|
| Component files and names | `PascalCase.tsx` | `ExceptionDetail.tsx` |
| Hook files and names | `useCamelCase.ts` | `useSessionStream.ts` |
| Other files | `camelCase.ts` | `client.ts` |
| Props interfaces | `{Component}Props` | `ExceptionDetailProps` |
| Shared types | exactly the Data Models names | `ExceptionRecord` |
| Handlers | `on{Event}` in props, `handle{Event}` in implementation | `onApprove`, `handleApprove` |

### 4.3 File rules

- One component per file; filename equals the default export; components use default exports, everything else uses named exports.
- **All shared types come from `src/types/index.ts`** (mirrors Data Models §4; a script checks parity). Never redefine one; use `Pick`/`Omit` for subsets.
- No `any`. `unknown` is acceptable.
- No inline styles; Tailwind utilities and tokens only. No `@apply` in component code.
- **Document-derived text is rendered as plain text** through the `DocText` component. Never `dangerouslySetInnerHTML`, never markdown, never auto-linking, for any string under `untrusted_paths`.
- Components never call `fetch`; they use hooks from `src/hooks/`, which use `src/api/`.
- The admin token lives in `sessionStorage` through the auth store only; never `localStorage`, never in a URL.

### 4.4 Component shape

```tsx
// src/components/shipment/ExceptionDetail.tsx — one exception with evidence, source viewer, and resolution.
import type { ExceptionRecord } from "@/types"

interface ExceptionDetailProps {
  exception: ExceptionRecord
}

export default function ExceptionDetail({ exception }: ExceptionDetailProps) {
  // ...
}
```

Props destructured in the signature; no class components; no `React.FC`.

### 4.5 Environment

Only `VITE_API_URL`. No secrets in the frontend.

---

## 5. MongoDB Conventions

- Collections and shapes: Data Models §3. Motor only.
- **All reads and writes go through repository functions in `services/mongo.py`**, never directly on a collection from a node, endpoint, or service.
- Indexes are created by `ensure_indexes()` at startup and are idempotent.
- **No raw PDFs in Mongo, and no PDF bytes anywhere except the object store.** There is no field for them.
- No `$jsonSchema` validators; Pydantic at the application layer is the single source of truth.
- `audit_log` has **no** update or delete function. Its module exposes `append()` and read functions only.
- Multi-document updates that must be atomic (job claim, approval plus implied Disposition) use a single atomic operation or a transaction where Atlas supports it; the claim uses `find_one_and_update`.
- Embeddings are only written to `resolved_cases`, and only through the case-index interface.

---

## 6. Dependencies

Adding a dependency requires updating this section first (and the lockfile in the same change). The approved lists below are the only allowed third-party packages. Versions are minimums; use the latest compatible release and pin through the lockfile. *Confirm availability and versions at implementation time.*

### 6.1 Backend runtime

`fastapi`, `uvicorn[standard]`, `pydantic`, `pydantic-settings`, `pymongo`, `motor`, `pymupdf`, `google-genai`, `openai` (the OpenAI-compatible adapter for the comparison and generator providers), `langgraph`, `langchain-core`, `structlog`, `python-multipart`, `httpx`, `mcp` (the official MCP Python SDK), `langfuse`, `PyJWT` (admin tokens), `argon2-cffi` (admin password), `cryptography` (Fernet for webhook secrets). Optional extra `gcs`: `google-cloud-storage`.

### 6.2 Backend `eval` group (not in the production image)

`jinja2`, `weasyprint`, `pillow`, `numpy`, `pyyaml`.

### 6.3 Backend dev

`pytest`, `pytest-asyncio`, `pytest-cov`, `ruff`, `mypy`, `respx`, `hypothesis`, `types-PyYAML`.

### 6.4 Client package (`client/`)

`httpx`, `pydantic`, `typer`. Optional extra `mcp`: `mcp`. A code generator for models from OpenAPI is a **dev** dependency, chosen and recorded here at V2-M8.

### 6.5 Frontend runtime

`react`, `react-dom`, `react-router-dom`, `@tanstack/react-query`, `zustand`, `tailwindcss` (with `postcss` and `autoprefixer`), `tailwindcss-animate`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, the `@radix-ui/*` packages that the shadcn components in use require, `sonner`, `cmdk`, `recharts`, `pdfjs-dist`, `@fontsource-variable/inter`.

### 6.6 Frontend dev

`vite`, `@vitejs/plugin-react`, `typescript`, `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `msw`, `@playwright/test`, `@axe-core/playwright`, `eslint` with the plugins above, `prettier`.

### 6.7 Explicitly disallowed

- Any ORM or ODM for Mongo.
- `axios`.
- Redux, MobX, Recoil, Jotai (Zustand and TanStack Query cover the need).
- **A separate vector database or hosted vector service** (Chroma, Weaviate, Pinecone, and the like). Atlas Vector Search inside MongoDB is allowed (ADR 0004).
- The full `langchain` package (only `langchain-core`).
- Other UI kits (MUI, Chakra, Ant Design, Bootstrap), icon sets other than `lucide-react`, CSS-in-JS libraries.
- `react-pdf` (use `pdfjs-dist` directly), markdown or HTML renderers for document text.
- `moment`, `lodash` (the platform covers date formatting through `Intl`; write small helpers).
- `scikit-learn`, `pandas`, or `numpy` in the production backend (calibration is a small pool-adjacent-violators routine written in plain Python; `numpy` is allowed in the `eval` group only).
- Analytics, tracking, or session-replay libraries.
- LangSmith (replaced by Langfuse).
- Any dependency that phones home by default.

**v1 reversals, deliberately**: TanStack Query is now approved (v1 banned it as over-engineered for two polling endpoints; v2 has many endpoints, mutations, invalidation, and a stream). Charting is allowed on the metrics page only. A PDF viewer is now in scope.

### 6.8 Version pinning

Lockfiles (`uv.lock`, `client/uv.lock`, `package-lock.json`) are committed. CI installs from lockfiles. A dependency with a known security advisory is a stop-and-ask condition.

---

## 7. File Header Template

Every source file starts with a one-line identifier comment and, for Python, a one-line module docstring:

```python
# backend/src/freightcheck/agent/nodes/recommend_resolutions.py
"""Resolution node: runs the floor, then drafts a Resolution per warning and critical exception."""
```

```tsx
// src/components/shipment/ExceptionDetail.tsx — one exception with evidence, source viewer, and resolution.
```

No copyright blocks, author tags, or change logs in source files. Git history is the change log.

---

## 8. Commits and Branches

### 8.1 Branching

Trunk-based. After the baseline is merged (V2-M0), work on short-lived branches `feat/v2-m<n>-<short-name>` (under about two days). PR titles carry the milestone tag in brackets: `[V2-M3] Add native-PDF extraction with grounding`. Squash-merge to `main`; the atomic commits stay visible in the PR.

### 8.2 Commit granularity

Small, atomic, reviewable: one passing test plus the code it covers, one focused refactor, or one coherent set of related files. Commit as soon as a unit is complete and locally green (lint, types, and the tests for that unit). Do not batch a milestone into one commit and do not split one change across several. If you want to write "and also", split it.

### 8.3 Messages

Imperative mood, subject at most 72 characters, no trailing period, no emoji; a body only to explain a non-obvious *why*.

- Good: `Add severity table with coverage test`
- Bad: `updates`, `WIP`, `misc fixes`

### 8.4 Forbidden

- `WIP`, `temp`, or `misc` commits.
- Commits that fail `ruff check`, `ruff format --check`, `mypy --strict`, `npm run typecheck`, or `npm run lint`.
- Commits that break tests passing in the previous commit.
- Commits mixing unrelated changes.
- Padding history by splitting one logical change across commits.
- Committing `.env`, real documents, cassettes recorded from real documents, consent files, or generated datasets.
- Editing a generated dataset or cassette by hand.

### 8.5 Pre-commit

`ruff`, `ruff format`, `mypy`, ESLint, Prettier, and `npm run typecheck` run on pre-commit. Test suites do not (they run in CI), which keeps commits atomic and cheap.

---

## 9. CI

Two workflows plus a deploy workflow. Contents are specified where the behaviour is defined, not repeated here:

- **`ci.yml`** on every push and pull request: Testing Spec §10 (lint, types, tests with coverage floors, type-parity and OpenAPI checks, dataset integrity, replay smoke evaluation, frontend checks, E2E with accessibility).
- **`eval.yml`** by manual dispatch or the `run-evals` label only: Evaluation Spec §4 (cost cap, regression policy).
- **`deploy.yml`** on merge to `main` after `ci.yml` is green: build and deploy per Environment Setup §5.

`ci.yml` must pass before merge; no overrides. Branch protection on `main` requires it.

---

## 10. Things Not To Do

If you are tempted to do any of these, re-read the relevant spec instead.

**Specs and contracts**
- Do not add a field, enum value, check id, error code, route, or prompt that no spec defines. Update the spec first (Data Models first for anything schema-related).
- Do not compose prompts inline. All prompts come from `agent/prompts.py`.
- Do not redefine a type that exists in `src/types/index.ts` or `schemas/`.
- Do not add a tool without: Data Models §5, System Design §5.5, Flow §4, the Validation Rules Spec, unit tests, and registration in `TOOL_REGISTRY`.

**Safety**
- Do not call a model outside `services/llm/`, or a model SDK from anywhere else.
- Do not choose a severity with a model, or outside `validation/severity.py`.
- Do not write to an ERP outside the connector's `push_outcome`, or add any method to the connector interface that writes.
- Do not approve, send, or push anything without an Operator action.
- Do not send a `real` session to a provider declared `TRAINS_ON_DATA=true`, and do not weaken or bypass the policy check.
- Do not write PDFs to disk or to Mongo; they exist only in the object store.
- Do not put document text, extracted values, or Operator notes into the audit log, a webhook payload, a log line for a real session, or an error message.
- Do not open a connection to a user-supplied URL except through `safe_fetch`.
- Do not return document-derived text without its `untrusted_paths` marking; do not render it as HTML or markdown.
- Do not add a route without a scope dependency.
- Do not commit secrets or real documents.

**Code**
- Do not pass raw `AgentState` into tools; they receive a typed `ToolContext`.
- Do not catch `Exception` broadly outside the five permitted boundaries.
- Do not use `print()`, `datetime.now()` in logic, or `random` in production logic.
- Do not hard-code model names, URLs, budgets, tolerances, or limits.
- Do not read `os.environ` outside `settings.py`.
- Do not use `any` in TypeScript or `localStorage` for tokens.
- Do not call a live model, the real ERP, or the network in a default test.
- Do not lower a threshold, tolerance, or severity expectation to make a test or evaluation pass.
- Do not add a dependency that is not in §6.
