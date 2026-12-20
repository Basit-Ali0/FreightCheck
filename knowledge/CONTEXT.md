# FreightCheck — Context (Ubiquitous Language)

**Version**: 2.0
**Status**: Active
**Author**: Basit Ali
**Last Updated**: 2026-12-16

This file is a glossary and nothing else. It defines what words mean in FreightCheck. It contains no schemas, field names, endpoints, or implementation decisions. Those live in the other specs (Data Models is the authority for names and types).

Use these terms exactly, in code comments, UI copy, commit messages, and prompts. If you need a new concept, add it here first. If a term below conflicts with how you were about to name something, use the term below.

---

## People

**Operator**
The person who reviews an audit and decides what to do about each exception. In the primary use case: a documentation or operations executive at a freight forwarder or customs house agent. _Avoid_: user, analyst, reviewer (reviewing is something an Operator does).

**Integrator**
A developer who connects FreightCheck to another system through one of its surfaces. _Avoid_: client, customer.

**Evaluator**
Someone assessing FreightCheck as engineering work (recruiter, interviewer). A secondary audience for the product, not a role inside it.

---

## Shipments and documents

**Shipment**
The physical consignment the documents describe. On screen, every audit session appears as one shipment.

**Packet**
Everything submitted together for one shipment: one or more files, possibly a single file that contains several documents. A packet is what arrives by upload, email, or API.

**Document**
One typed unit found inside a packet, covering one or more pages. FreightCheck audits three kinds. Anything else found in a packet is recorded as "other" and ignored.

**Bill of Lading (BoL)**
The carrier's receipt and contract of carriage for ocean cargo. Names the shipper, consignee, vessel, ports, and containers. FreightCheck covers ocean bills only. _Avoid_: B/L, BL in prose.

**Commercial Invoice**
The seller's bill to the buyer: goods, quantities, prices, currency, and trade term. _Avoid_: invoice, when the Reference Order's own invoice could be meant.

**Packing List**
The itemised description of how the goods are packed: packages, weights, containers.

**Reference Order**
The ERP's own record of the order the shipment fulfils (a purchase order for inbound shipments, a sales order for outbound). It is not uploaded; it is fetched from the ERP. It is the source of truth that documents are measured against. _Avoid_: PO (ambiguous with the ERP's own purchase-order record type).

**Incoterm**
The trade term (EXW, FOB, CIF, and so on) that allocates cost and risk between seller and buyer.

**Customs house agent (CHA)**
In India, the licensed intermediary who files customs declarations on behalf of importers and exporters.

**Locale pack**
Country-specific formats and rules layered on top of the country-agnostic core. The first locale pack is India.

---

## Extraction and trust

**Field**
One named piece of information read from a document (a weight, a container number, a party name).

**Extraction**
Reading Fields out of a Document.

**Confidence**
A number between 0 and 1 attached to each extracted Field, expressing how likely the value is correct.

**Calibration**
The property that Confidence means what it says: of the Fields reported at 0.9, about 90% are actually right. Calibration is measured, not assumed.

**Grounding**
The requirement that every extracted value traces to text actually present in the Document. A value that cannot be traced is ungrounded and loses Confidence. Missing information is reported as missing, never guessed.

**Source reference**
The pointer from a value (or an Exception) back to where it appears: which Document, which page, which span of text.

**Scanned page**
A page with no machine-readable text, only an image. Values read from scanned pages cannot be fully grounded and are treated with less trust.

---

## Checking

**Validation**
One check of one property of the shipment: two Documents agreeing on a Field, a Document agreeing with the Reference Order, a number passing its check digit.

**Validation result**
The outcome of one Validation: match, minor mismatch, or critical mismatch.

**Deterministic rule**
A Validation decided by code alone, with no model involved: arithmetic, check digits, set equality, tolerance comparison, comparison against the Reference Order.

**Tolerance**
The size of difference two numbers may have and still count as matching.

**Three-way match**
Agreement between the Reference Order, the Commercial Invoice, and the physical-shipment Documents (Bill of Lading and Packing List). FreightCheck checks all three corners, not only document against document.

**Discrepancy**
A real-world disagreement between things that should agree. Discrepancies exist whether or not FreightCheck notices them.

**Exception**
FreightCheck's record of a Discrepancy or doubt: what disagrees, where each value came from, how serious it is, and why it was raised. _Avoid_: finding, issue, error, alert.

**Severity**
How serious an Exception is. _Info_: no action needed. _Warning_: should be looked at, probably minor. _Critical_: must be fixed before customs filing.

**Planner**
The model-driven step that chooses which Tools to run next, based on what was extracted and how confident it is. It decides what to check; it does not decide what is a Discrepancy.

**Tool**
One capability the Planner may invoke: a Validation, a re-extraction, a flag, an escalation. Each Tool is independently testable.

**Deterministic floor**
The full set of Deterministic rules that always runs at the end if the Planner stopped early or misbehaved, so a usable report always exists.

**Trajectory**
The ordered record of everything the agent did in one audit: each Planner decision and each Tool call with its inputs, outputs, and timing. Always inspectable.

---

## Review and resolution

**Audit session**
One run of the agent over one packet, and everything it produced. A re-run after corrected documents is a new Audit session that points back to the earlier one.

**Awaiting review**
The state of an Audit session that finished but contains something the system does not trust enough to stand alone (low Confidence, an unsure document type, a budget that ran out, an explicit escalation).

**Disposition**
The Operator's decision on one Exception: accepted as raised, corrected, or rejected as a false alarm. Dispositions are the feedback signal for evaluation.

**Resolution**
FreightCheck's recommended way to fix an Exception, with a Resolution action, a Drafted message, and the evidence behind it. A recommendation until approved.

**Resolution action**
The kind of fix recommended: ask the right party for an amended document, accept within tolerance, hold the shipment, or escalate.

**Drafted message**
Ready-to-send text, addressed to the right party, that asks for the fix. FreightCheck drafts it; it never sends it.

**Approval**
The Operator's explicit decision to adopt a Resolution. Nothing is ever approved automatically.

**Push**
Writing an approved outcome back to the ERP. A Push can only add a note and set FreightCheck's own status; it can never change quantities, prices, parties, or totals.

**Auto-clear**
Marking a shipment as clean without an Operator, allowed only when there are no Exceptions, every critical Field clears a calibrated Confidence bar, and the feature is switched on. Always logged and reversible.

**Similar case**
A past, Operator-approved Exception and Resolution that resembles the current one. Used as evidence for drafting a Resolution, never to decide whether something is an Exception.

---

## Integration

**Surface**
A way for another system or person to reach FreightCheck: the API, webhooks, the MCP server, the SDK and command line, email intake.

**Connector**
The adapter that lets FreightCheck read from and write to one ERP. The first real Connector is ERPNext.

**Mock ERP**
A stand-in Connector with the same behaviour as a real one, used for demos, tests, and the hosted demo where running a real ERP is impractical.

**Scope**
The level of access a credential grants: read, write, or admin.

**Data class**
Whether a session holds synthetic data or real documents. Real documents may only be sent to providers that do not train on submitted data.

---

## Evaluation

**Ground truth**
The known-correct shipment from which synthetic Documents are generated, together with the list of deliberate errors injected into them.

**Mutation**
One deliberate, labelled error injected into a synthetic shipment (a changed quantity, a swapped container number).

**Clean shipment**
A synthetic shipment with no Mutations. The right answer is "no Exceptions".

**Hard negative**
A synthetic shipment that differs in a way that is _not_ an error (a company name written "Ltd" versus "Limited", a weight inside Tolerance). The right answer is still "no Exception". Hard negatives are what make precision measurable.

**Template**
One visual layout used to render a Document type. Variety of Templates is what tests generalisation.

**Held-out template**
A Template used only in the test split, never during development, so test results reflect layouts the system has not seen.

**Data tier**
Where an evaluation shipment came from: _real_ (documents from actual trade, redacted), _real-format_ (public sample forms filled in by hand), or _synthetic_ (generated). Results are always reported per tier.

**Baseline**
A deliberately simpler system used for comparison: rules only, model only, or the hybrid that FreightCheck actually ships.

**Eval run**
One execution of the evaluation harness over a dataset split, producing the metrics that appear in reports and on the metrics page.

---

## Flagged ambiguities

- **"Session" vs "Shipment"**: an Audit session is a run; a Shipment is the thing audited. The UI says Shipment; the data says Audit session. They are one-to-one.
- **"Exception" vs "Discrepancy"**: a Discrepancy is a fact about the world; an Exception is FreightCheck's record about it. A missed Discrepancy is a false negative; an Exception about nothing is a false positive.
- **"Review" vs "Approval"**: review is looking at the audit; Approval is adopting a Resolution. An Operator can review without approving anything.
- **"Resolved"**: a Disposition resolves one Exception; the session is resolved only when every Exception that needs one has a Disposition.
- **"Reference Order" vs "purchase order"**: the Reference Order is FreightCheck's concept; the ERP's purchase order is one thing a Reference Order can come from.
