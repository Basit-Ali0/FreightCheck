# 0005 — Evaluate on labelled synthetic data with held-out templates; report data tiers separately

**Status**: Accepted
**Date**: 2026-12-16

## Context

No public set of Bill of Lading + Commercial Invoice + Packing List triplets with labelled discrepancies exists, and real trade documents are confidential. Real documents will be added late. Free-tier model providers limit daily volume and may train on submitted data.

## Decision

1. Generate each synthetic shipment from a ground-truth shipment object, render the three Documents from it, and inject labelled Mutations. Extraction labels and discrepancy labels come from the same source.
2. Mix: about 35% clean shipments and about 25% hard negatives. Without them precision cannot be measured.
3. The test split uses held-out templates, so results measure generalisation to unseen layouts.
4. Three data tiers (real, real-format, synthetic) are always reported separately and never blended into one number. Counts per tier appear in the README.
5. The model that generates synthetic free text must be a different family from the models being evaluated.
6. The cross-model comparison runs on a fixed 30-shipment subset (free-tier volume limits). The primary model runs the full split.
7. Initial targets are set in the PRD and revised once, after the first baseline run.

## Consequences

- Recall is trustworthy for injected error types only; the README must say real-world recall is not claimed.
- Template and Mutation catalogues are maintained artifacts (see Synthetic Data spec).
- The real tier, when it arrives, requires hand-labelled discrepancies and is reported as its own row.
