# 0001 — Deterministic rules decide; the model reads, matches, and explains

**Status**: Accepted
**Date**: 2026-12-16

## Context

v1 introduced a thin planner over deterministic tools, with a deterministic floor behind it. v2 adds many more checks (reference-order comparison, arithmetic, locale checks) and a resolution step. The temptation is to let the model judge severity or equality "because it can". That makes results unreproducible, hard to evaluate, and easy to manipulate through document text.

## Decision

1. Anything code can decide is decided by code: arithmetic, check digits, set equality, tolerance comparison, comparison against the Reference Order.
2. Severity is assigned by a fixed table keyed on (check, outcome). A model never chooses a severity.
3. The model is used for exactly four things: extracting fields, comparing strings that differ in wording (names, goods descriptions), choosing which tools to run next, and drafting explanations and messages.
4. Exceptions raised freely by the planner (`flag_exception`) are capped at `warning` and labelled as planner-raised. Only rules and semantic validators can produce `critical`.
5. The deterministic floor always runs at the end of an audit.

## Consequences

- Results for rule-based checks are reproducible and unit-testable without a model.
- The evaluation compares three baselines (rules only, model only, hybrid) to show what each layer adds.
- Less flexibility: a new kind of check needs a rule and a table entry, not just a prompt change.
- The severity table becomes a maintained artifact (see Validation Rules spec).
