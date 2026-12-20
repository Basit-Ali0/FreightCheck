# 0004 — One datastore: MongoDB, with Atlas Vector Search for similar cases

**Status**: Accepted
**Date**: 2026-12-16

## Context

v1 rejected vector databases ("no semantic search or retrieval"). v2 adds retrieval: when drafting a Resolution, FreightCheck shows how similar past Exceptions were resolved. That needs similarity search over past cases.

## Decision

- Stay on MongoDB Atlas. Do not add a separate vector database.
- Use Atlas Vector Search over a dedicated collection of approved cases.
- Access goes through a small case-index interface. A brute-force in-process cosine search implements the same interface for local development, tests, and any tier where vector search is unavailable. Verify free-tier support before relying on it.
- Retrieval informs Resolution drafts and the evidence panel only. It never decides whether something is an Exception or what its severity is (ADR 0001).
- The embedding model is configuration. Changing it requires re-embedding and re-indexing, because the index dimension is fixed.

## Consequences

- One system to deploy, back up, and secure.
- The v1 hard rule "no vector DB" is narrowed to "no separate vector database".
- Free-tier limits on search indexes apply.
- Early on the case collection is small; it is seeded from labelled synthetic fixtures (tagged as such) and grows with Operator-approved Resolutions.
