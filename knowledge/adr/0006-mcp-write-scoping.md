# 0006 — MCP: read and write tools are separated, and writes need explicit confirmation

**Status**: Accepted
**Date**: 2026-12-16

## Context

The MCP server lets another AI agent drive FreightCheck. That agent may be steered by untrusted text, including text that originated in a shipping document and reached it through FreightCheck's own output. A write tool that acts on a single call is an injection target.

## Decision

- One MCP server, mounted inside the API application, with a local stdio entry point for desktop clients.
- Credentials carry a scope: read, write, or admin. Read tools require read. Two tools write and both require write: `audit_shipment` (creates an audit session; it changes no decision and touches no external system, so it needs no confirmation) and `approve_resolution` (adopts a Resolution).
- `approve_resolution` takes a `confirm` argument. Without `confirm=true` it changes nothing and returns a preview of what would happen, with a `preview_hash` that fingerprints the previewed content. Only a second call with `confirm=true` and that `preview_hash` acts; if the content changed in between, the hash no longer matches and nothing happens.
- Approving a Resolution through MCP triggers the same guarded Push as approving it in the UI (ADR 0002).
- Any text in a tool result that came from a document is returned in a field marked as untrusted document text, never merged into instructions or status messages.
- Every MCP write is recorded in the append-only audit log with the credential that made it.

## Consequences

- An agent with a read-only token cannot change anything, whatever it is told.
- Approval through MCP takes two calls. That friction is intended.
- A third-party ERP MCP server may be used alongside this one in demos. It is never a dependency and is pinned and reviewed before use.
