# FreightCheck — Roadmap

**Version**: 2.0
**Status**: Active
**Author**: Basit Ali
**Last Updated**: 2026-12-16

The build plan for v2. Milestones are numbered `V2-M0` to `V2-M11`; the v1 milestones `M0`–`M8` are history. The Agent Briefing points here for the order of work. Terms are in `CONTEXT.md`; requirements are in the PRD; design is in the System Design.

---

## Rules of the road

1. **One milestone at a time, in order.** Do not start a milestone until its predecessor's definition of done is fully checked. A milestone with a failing test, lint error, or type error is not done.
2. **Specs before code.** If a milestone needs a schema, field, tool, prompt, or endpoint that no spec defines, update the spec first (Data Models first for anything schema-related), then write code. Never invent a field name, prompt, or route.
3. **Evidence, not assertion.** "Done" means each checklist item was observed to be true by running something. Record headline numbers in `notes/eval_log.md` with the date, dataset manifest hash, git commit, and prompt versions.
4. **No metric regressions.** A change that lowers a headline metric below its target, or below the previous recorded value by more than the noise noted in the Evaluation Spec, fails the milestone. Do not lower a threshold to pass; write the concern in `notes/questions.md` and stop.
5. **Models only where needed.** Unit tests, CI, UI end-to-end tests, and demo mode run in `replay` mode. Live model calls happen only in eval runs and the explicit live smoke test.
6. **No real documents in the repository.** Fixtures and cassettes are synthetic. Real documents never enter the repo, logs, cassettes, or free-tier providers.
7. **Human tasks are not yours.** Each milestone lists the steps only the owner can do. If one blocks you, say so and stop; do not work around it.
8. **Stop and ask** under every condition in the Agent Briefing, plus: a gate below is not met; a spec contradicts the ADRs; a free-tier limit blocks an eval and no cached result exists.

---

## V2-M0 — Stabilise the baseline

**Why first**: the working tree contains a large uncommitted round of work, the published GitHub version is older, the evaluation harness is failing in CI, and live end-to-end verification was never completed. Everything later is measured by that harness.

**Read**: Agent Briefing, Implementation Rules §8–§10, Environment Setup, `notes/m5_verification.md`, `notes/manual_steps.md`.

**Build**:
- Create branch `v2-overhaul` from the current local working tree. Do not read, print, or commit `.env` files.
- Remove scratch files, logs, and the placeholder screenshot from tracking (add to `.gitignore` as appropriate). Commit the remaining work in logical groups: backend schemas/agent/API; streaming and the review-resolution endpoint; frontend redesign; CI and deployment config; environment docs; end-to-end test setup. Push the branch and open a pull request; do not merge it yet.
- Find why the evaluation harness fails (inspect the failed workflow run's logs), fix the cause, and note it in `notes/eval_log.md`.
- Complete the M5 live verification with a real model key against the local stack: upload, audit, fetch session, trajectory. Record evidence in `notes/m5_verification.md`.
- Make `ci.yml` run on every pull request and report status. Change `eval.yml` to run on manual dispatch and on a pull-request label, with a per-run cost cap.
- Bring `notes/manual_steps.md` in line with reality.

**Done when**:
- [ ] `git status` is clean; `git ls-files` shows no `.env`, logs, or scratch directories.
- [ ] The pull request shows green CI checks (lint, types, unit tests, frontend build and tests).
- [ ] The evaluation smoke subset passes and `notes/eval_log.md` has a first dated entry.
- [ ] `notes/m5_verification.md` contains a real session id, its final status, and its trajectory length.
- [ ] `eval.yml` triggers only by manual dispatch or label.

**Human tasks**: add model and database secrets to GitHub; re-enable the Eval workflow in GitHub (it was disabled for inactivity); enable branch protection on `main` requiring the CI checks; merge the PR after review.

---

## V2-M1 — Data foundation

**Read**: Data Models, Evaluation Spec, Synthetic Data Spec, `CONTEXT.md`, ADR 0005.

**Build**:
- Data Models additions for v2 first (documents, source references, Reference Order, Resolution, Disposition, usage), then Pydantic models.
- Ground-truth shipment object with a matching Reference Order, rendered into the three Documents from templates.
- Mutation catalogue: every v1 scenario mapped, plus Reference Order deviations, arithmetic errors, date errors, tax-ID errors, and hard negatives.
- At least 8 templates per document type; at least 2 per type reserved as held-out for the test split.
- Degradation pipeline (rotation, skew, blur, compression, stamps, scan and photo looks, combined-PDF packaging).
- India locale pack data: valid and invalid tax IDs, Indian ports and inland depots, INR amounts, local date formats.
- Dataset builder (seeded, reproducible), manifest with checksums, dev/test split, and a loader for hand-made real-format sets with at least 3 worked examples.
- A text generator for free-text fields that uses the `generator` model role.

**Done when**:
- [ ] Building the dataset twice with the same seed produces an identical manifest hash.
- [ ] The manifest shows 300 synthetic shipments (200 dev, 100 test), at least 35% clean and at least 25% hard negatives.
- [ ] No test-split template appears in the dev split.
- [ ] Running the rule checks on ground-truth fields flags every rule-detectable Mutation and nothing on clean shipments or hard negatives (no model involved).
- [ ] The real-format loader loads the 3 worked examples; a malformed set fails with a specific error.
- [ ] A review checklist for hand-checking 10% of generated shipments exists.

**Human tasks**: hand-check 10% of generated shipments against the checklist; assemble the 30 real-format sets from public sample forms (the loader and examples show the format).

---

## V2-M2 — LLM layer

**Read**: System Design §6, Error Handling §2, Testing Spec §3 and §4.3, ADR 0001, ADR 0005.

**Build**: provider interface with Gemini and OpenAI-compatible implementations; roles (primary, comparison, generator, embedding); `live`/`record`/`replay` modes and the cassette store; the data-class policy guard; role-separation check; usage accounting with a versioned price table; Langfuse tracing behind configuration; migration of all existing model calls to the layer.

**Done when**:
- [ ] The full unit suite runs with no network access.
- [ ] A `real`-class session routed to a training provider raises `DataPolicyError`; a test proves it.
- [ ] Using one model as both `generator` and an evaluated role in one run is refused; a test proves it.
- [ ] Recording a sample audit and replaying it yields identical output.
- [ ] No module outside the LLM layer imports a model SDK (enforced by a test or lint rule).
- [ ] Usage records appear in the session document and, when configured, in Langfuse.

**Human tasks**: create comparison and generator provider accounts and keys; confirm each provider's data-training terms against the provider declaration in config.

---

## V2-M3 — Intake, classification, native extraction, grounding

**Gate**: ADR 0003 must be `Accepted` (it is, as of 2026-12-16). If its status ever reverts to `Proposed`, stop and ask.

**Read**: System Design §4–§5.2, §5.8, §7.3, PRD S1–S2 and S4, Prompt Templates, ADR 0003.

**Build**: object-store interface (local and cloud) with retention and deletion; packet intake with limits, content hashing and idempotency; `classify_and_split`; native-PDF extraction with source references; the grounding check and confidence adjustment; the calibration function and reliability table; original-file streaming endpoint; checkpointing for the new state.

**Done when**:
- [ ] A combined PDF of all three documents is split into three typed Documents in a test.
- [ ] Page-typing accuracy on the dev split is reported (target ≥ 98%).
- [ ] Critical-field extraction accuracy is reported per template and per tier (target ≥ 95% on held-out templates).
- [ ] Every extracted non-null field has a page and text span; every null has a rationale.
- [ ] A scanned-page fixture is capped at the specified confidence; an ungrounded value is capped and flagged.
- [ ] A packet over any limit is rejected with a message naming the limit; one bad file does not discard the others.
- [ ] The reliability table is produced and stored with the prompt version.

**Human tasks**: create the cloud bucket and credentials for later milestones; change the retention defaults only by amending the ADR.

---

## V2-M4 — Reconciliation and baselines

**Read**: Data Models §5–§6, Validation Rules Spec, System Design §5.3–§5.6, ADR 0001, Evaluation Spec.

**Build**: the validation catalogue and severity table; the new tools (`validate_against_reference`, `check_arithmetic`, `check_date_consistency`, `check_hs_code`, `check_gstin_checksum`); the `ErpConnector` interface with a read-only `MockConnector` fed from the dataset's Reference Orders; `fetch_reference`; the `flag_exception` cap; the expanded planner prompt; the three-baseline evaluation (rules only, model only, hybrid); the comparison-model run on the fixed 30-shipment subset.

**Done when**:
- [ ] Every (check, outcome) pair has a severity in the table, and a test fails if one is missing.
- [ ] A test proves a planner-raised Exception is never `critical`.
- [ ] The eval report prints, per data tier: discrepancy recall and precision, critical-severity miss rate, false-positive count on hard negatives, for all three baselines.
- [ ] Cost and latency per shipment are reported for the primary and comparison models.
- [ ] The measured baseline is written into PRD §1 beside each target, and revised targets are proposed in `notes/questions.md` for the owner.

**Human tasks**: review the baseline and approve the revised targets (the PRD table is then updated once and the date recorded).

---

## V2-M5 — Resolutions and similar cases

**Read**: PRD S6, System Design §5.2, Prompt Templates (resolution prompt), ADR 0004.

**Build**: Resolution models (six actions, addressee rules); the resolution prompt; `recommend_resolutions`; the case-index interface with an in-process implementation and an Atlas Vector Search implementation; embeddings through the LLM layer; seeding `resolved_cases` from labelled synthetic fixtures, tagged; resolution-quality and retrieval suites.

**Done when**:
- [ ] Every critical and warning Exception in the dev split has a Resolution or a recorded failure reason; info Exceptions have none.
- [ ] Action accuracy and addressee correctness are reported.
- [ ] Similar-case hit rate in the top 3 is reported.
- [ ] A parity test shows both case-index implementations return the same top results on a fixed set.
- [ ] A Resolution failure never fails the audit.

---

## V2-M6 — Review workflow

**Read**: HITL Review Spec, PRD S7, System Design §4 Step 3, §5.7, ADR 0002.

**Build**: Disposition model and endpoints; approval; the append-only audit log; the `resolved` transition; the review queue endpoint; the export from Dispositions and corrections to evaluation fixtures (keeping the originating tier); the auto-clear policy with its calibrated bar and a "would have auto-cleared" metric; review-time instrumentation and the analysis script for the review-time study.

**Done when**:
- [ ] Every Operator action produces an audit-log entry; a test proves entries cannot be changed or deleted through the API.
- [ ] A session becomes `resolved` exactly when every Exception that needs a Disposition has one.
- [ ] Exported corrections load in the evaluation harness.
- [ ] With auto-clear off, no session is auto-cleared; with it on, only sessions meeting all conditions are, and each records its reasons.
- [ ] Review timing events are recorded in an end-to-end test.

---

## V2-M7 — ERP connector

**Read**: Integrations Spec, System Design §8.4, ADR 0002.

**Build**: complete the connector interface (`push_outcome`, search, link); `MockConnector` push; `ErpNextConnector`; the setup script that creates FreightCheck's status field; Docker Compose for ERPNext with a seed script that loads the dataset's Reference Orders; the idempotent push flow and `erp_sync` state; connector contract tests; least-privilege credential instructions.

**Done when**:
- [ ] The contract suite passes identically against both connectors.
- [ ] A test records every request a connector makes during a push and asserts it contains only a note and the status field, never a business field.
- [ ] With ERPNext running locally, approving a Resolution adds a note and sets the status on the matching order, verified by reading it back.
- [ ] Pushing twice produces one note.
- [ ] With the ERP unreachable, the audit still completes and the report carries the info Exception.

**Human tasks**: start ERPNext locally; create the limited API user per the instructions.

---

## V2-M8 — Integration surfaces

**Read**: API Contract, Integrations Spec, MCP Server Spec, System Design §8, ADR 0006.

**Build**: API keys (hashed, prefixed, scoped) and the single scope-check dependency; signed webhooks with retries and a delivery log; the MCP server (six tools, streamable HTTP plus stdio, scope and `confirm` handling, untrusted-text marking); Python client and CLI; email intake over IMAP with an allow-list and idempotency; `Idempotency-Key` support.

**Done when**:
- [ ] A read-scope key is refused on every write route and on both MCP write tools (`audit_shipment`, `approve_resolution`).
- [ ] `approve_resolution` without `confirm=true` changes nothing and returns a preview; with it, the Push runs.
- [ ] An MCP test using the official MCP client exercises all six tools over HTTP.
- [ ] A webhook receiver test verifies the signature, rejects a stale timestamp, and sees retries on failure.
- [ ] The CLI audits a folder in replay mode and prints text and JSON.
- [ ] Email intake turns a test message with a PDF into a session once, not twice.
- [ ] Document-derived text in API and MCP responses is always in the marked untrusted field.

**Human tasks**: create the intake mailbox; later, publish the client package.

---

## V2-M9 — Product UI

**Read**: Frontend Spec (v2), PRD S1–S13, the four reference screenshots in the Frontend Spec.

**Build**: design tokens and components matching the reference style; the five screens (inbox, shipment with source viewer, exception and resolution review, metrics, integrations); streaming progress with a polling fallback; review queue interactions; demo mode; Playwright end-to-end tests in replay mode; an accessibility pass.

**Done when**:
- [ ] The end-to-end suite passes in CI against a backend in replay mode, covering upload, audit, review, approval, and a mock-ERP push.
- [ ] Accessibility checks report no serious or critical violations on the five screens.
- [ ] Demo mode runs a full sample audit with no keys and no cost, labelled as a replay.
- [ ] Selecting an Exception opens the original at the right page with the span highlighted; an expired original shows the fallback.
- [ ] The metrics page renders from a committed Eval run.

**Human tasks**: visual review against the reference screenshots.

---

## V2-M10 — Deploy and publish

**Read**: Environment Setup (v2), System Design §9.

**Build**: production container; Cloud Run deployment with the setting that allocates CPU outside requests; cloud bucket and secret store; Scheduler jobs (drain, mailbox poll, retention sweep); removal of the old hosting config; demo seeding; the updated post-deploy checklist; the README (with tier counts and a plain statement of what is stored and for how long); the architecture diagram; the case-study outline.

**Done when**:
- [ ] The post-deploy checklist passes against the live URLs.
- [ ] Expiring a job's lease by hand and calling the drain endpoint resumes it from its checkpoint.
- [ ] The retention sweep deletes an expired original and marks it.
- [ ] Demo mode works on the live site.
- [ ] The README states the tier counts, what is stored, and that recall is measured on injected errors.
- [ ] CI is green on `main`.

**Human tasks**: record the demo video; run the review-time study (at least 3 people, 10 shipments each) and add the results to the metrics page; add real documents last and report them as a separate tier; publish the client package; write the case study.

---

## V2-M11 — Fine-tuning experiment (optional)

**Gate**: V2-M10 is done and the owner opts in. A separate spec is written first. The comparison is against the recorded baseline on accuracy, cost, and latency; an honest "the API wins here, and here is the number" is an acceptable outcome.

---

## Human task summary

| When | Task |
|---|---|
| M0 | Secrets in GitHub, re-enable Eval workflow, branch protection, merge PR |
| M1 | Hand-check 10% of generated shipments; assemble 30 real-format sets |
| M2 | Comparison and generator provider keys; confirm training terms |
| M3 | Cloud bucket and credentials |
| M4 | Approve revised targets |
| M7 | Run ERPNext locally; create the limited API user |
| M8 | Create the intake mailbox |
| M9 | Visual review against references |
| M10 | Demo video; review-time study; real documents (last); publish client package; case study |
