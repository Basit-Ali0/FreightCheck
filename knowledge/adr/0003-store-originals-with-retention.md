# 0003 — Store original documents, with retention and authenticated access

**Status**: Accepted (owner confirmed 2026-12-16)
**Date**: 2026-12-16

## Context

v1 never stored PDFs: they were held in memory during parsing and discarded. This was a deliberate privacy and scope choice, and it is written into the v1 Agent Briefing, PRD, and Implementation Rules as a non-negotiable.

v2 needs the original files for three things the product now promises: a viewer that highlights the exact source span of each exception, re-running an audit after correction, and replaying history sessions. Without originals, a past session can show extracted values and text spans but not the page they came from.

Options considered:
- **A. Never store.** The viewer works only during the session that uploaded the files. History shows text only.
- **B. Store with a time limit.** Originals live in object storage for a configurable period, then are deleted. Extracted data and reports persist independently.
- **C. Store permanently.** Simplest, worst for privacy, and a poor fit for real trade documents.

## Decision

Option B.

- Originals are stored through an object-store interface (local filesystem in development, a cloud bucket in production), encrypted at rest by the storage provider.
- Retention is configurable. Default 30 days; sessions with data class `real` default to 7 days; 0 means originals exist only while the audit runs (the job needs them to resume) and are deleted as soon as it reaches a terminal status.
- Originals are served only through the authenticated API. There are no public or long-lived signed URLs.
- An admin-scope API call deletes a session's originals immediately.
- Extracted fields, exceptions, resolutions, and reports are not affected by deletion. The viewer shows "original expired" and falls back to text spans.
- The hosted demo contains only synthetic documents.

## Consequences

- This reverses the v1 rule "never store PDFs". The v2 PRD, System Design, Implementation Rules, and Agent Briefing are updated accordingly; no v2 document may still say PDFs are never stored.
- Adds an object store, a retention job, and a deletion path to the system.
- The README must state exactly what is stored and for how long.
- If the owner rejects this decision, fall back to Option A: the viewer is session-only and history sessions show text spans.
