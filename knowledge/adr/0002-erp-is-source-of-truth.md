# 0002 — The ERP is the source of truth; FreightCheck never edits financial data

**Status**: Accepted
**Date**: 2026-12-16

## Context

v2 connects to an ERP so documents can be checked against the ERP's own order record, and approved outcomes can be written back. A tool that can edit an ERP record can corrupt it, and an AI system that can do so unattended is a liability for any real deployment.

## Decision

- The Connector interface has read operations and exactly one write operation: post a note on the Reference Order and set FreightCheck's own status field. There is no generic update method.
- FreightCheck never writes quantities, prices, totals, parties, dates, or any other business field.
- When documents disagree with the ERP, the Exception says so. The Operator corrects whichever side is wrong, in their own system.
- Pushes are idempotent (the same approval pushed twice produces one note) and logged.
- The ERP credentials FreightCheck uses are granted only the permissions it needs: read, create notes, update its one status field.

## Consequences

- Safe to run against a real ERP, including in demos.
- Lower automation: FreightCheck cannot "fix" the ERP. That is intentional.
- The limit is enforced three ways: the shape of the interface, contract tests run against every Connector, and ERP-side permissions.
