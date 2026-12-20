# backend/src/freightcheck/api/sessions.py
"""Session query endpoints per API Contract.

- GET /sessions                      — list all sessions sorted by created_at desc
- GET /sessions/:id                  — full session detail (primary polling endpoint)
- GET /sessions/:id/trajectory       — lightweight trajectory-only response
- GET /sessions/:id/stream           — SSE stream of trajectory updates
- POST /sessions/:id/resolve-review  — transition awaiting_review → complete
"""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime
from typing import Any

import structlog
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from freightcheck.errors import FreightCheckError, SessionNotFoundError
from freightcheck.schemas.agent import AuditSession
from freightcheck.schemas.api import SessionListResponse, SessionSummary, TrajectoryResponse
from freightcheck.schemas.audit import SessionStatus
from freightcheck.services.session_store import get_mongo_session_store

log = structlog.get_logger()

_TERMINAL_STATUSES = {
    SessionStatus.COMPLETE.value,
    SessionStatus.AWAITING_REVIEW.value,
    SessionStatus.FAILED.value,
}

router = APIRouter(tags=["sessions"])


def _to_session_summary(doc: dict[str, Any]) -> SessionSummary:
    """Project a raw Mongo document to the ``SessionSummary`` list-item shape."""
    status = doc.get("status", SessionStatus.PROCESSING.value)
    report = doc.get("report")
    is_terminal = status in {
        SessionStatus.COMPLETE.value,
        SessionStatus.AWAITING_REVIEW.value,
    }
    return SessionSummary(
        session_id=doc["session_id"],
        status=SessionStatus(status),
        created_at=doc["created_at"],
        completed_at=doc.get("completed_at"),
        critical_count=report["critical_count"] if is_terminal and report else None,
        warning_count=report["warning_count"] if is_terminal and report else None,
        info_count=report["info_count"] if is_terminal and report else None,
        needs_human_review=doc.get("needs_human_review", False),
        iteration_count=doc.get("iteration_count", 0),
    )


@router.get("/sessions", response_model=SessionListResponse)
async def list_sessions() -> SessionListResponse:
    """Return all audit sessions ordered by ``created_at`` descending."""
    store = get_mongo_session_store()
    docs = await store.list_sessions()
    summaries = [_to_session_summary(d) for d in docs]
    return SessionListResponse(sessions=summaries, total=len(summaries))


@router.get("/sessions/{session_id}", response_model=AuditSession)
async def get_session(session_id: str, request: Request) -> AuditSession:
    """Return the full detail of a single audit session."""
    request.state.session_id = session_id
    store = get_mongo_session_store()
    doc = await store.get_session(session_id)
    if doc is None:
        raise SessionNotFoundError(
            f"No session found with id '{session_id}'",
            session_id=session_id,
        )
    # Strip non-contract fields before validating the wire shape.
    doc.pop("_id", None)
    doc.pop("updated_at", None)
    return AuditSession.model_validate(doc)


@router.get("/sessions/{session_id}/trajectory", response_model=TrajectoryResponse)
async def get_trajectory(session_id: str, request: Request) -> TrajectoryResponse:
    """Return the agent trajectory without the heavier extracted-fields payload."""
    request.state.session_id = session_id
    store = get_mongo_session_store()
    doc = await store.get_session(session_id)
    if doc is None:
        raise SessionNotFoundError(
            f"No session found with id '{session_id}'",
            session_id=session_id,
        )
    return TrajectoryResponse(
        session_id=doc["session_id"],
        status=SessionStatus(doc.get("status", SessionStatus.PROCESSING.value)),
        iteration_count=doc.get("iteration_count", 0),
        planner_decisions=doc.get("planner_decisions", []),
        tool_calls=doc.get("tool_calls", []),
        tokens_used=doc.get("tokens_used", 0),
        elapsed_ms=doc.get("elapsed_ms", 0),
    )


@router.get("/sessions/{session_id}/stream")
async def stream_trajectory(session_id: str, request: Request) -> StreamingResponse:
    """SSE stream that pushes `TrajectoryResponse` updates while the agent processes."""
    request.state.session_id = session_id
    store = get_mongo_session_store()

    # Validate session exists before starting the stream.
    doc = await store.get_session(session_id)
    if doc is None:
        raise SessionNotFoundError(
            f"No session found with id '{session_id}'",
            session_id=session_id,
        )

    poll_interval = 0.5

    async def event_generator() -> Any:
        last_status: str | None = None
        last_iteration: int | None = None

        while True:
            current = await store.get_session(session_id)
            if current is None:
                break

            status = current.get("status", SessionStatus.PROCESSING.value)
            iteration = int(current.get("iteration_count", 0))
            changed = status != last_status or iteration != last_iteration

            if changed:
                last_status = status
                last_iteration = iteration
                payload = {
                    "session_id": session_id,
                    "status": status,
                    "iteration_count": iteration,
                    "planner_decisions": current.get("planner_decisions", []),
                    "tool_calls": current.get("tool_calls", []),
                    "tokens_used": current.get("tokens_used", 0),
                    "elapsed_ms": current.get("elapsed_ms", 0),
                }
                yield f"data: {json.dumps(payload, default=str)}\n\n"

            if status in _TERMINAL_STATUSES:
                break

            try:
                await asyncio.sleep(poll_interval)
            except asyncio.CancelledError:
                break

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/sessions/{session_id}/resolve-review", status_code=200)
async def resolve_review(session_id: str, request: Request) -> dict[str, str]:
    """Transition an ``awaiting_review`` session to ``complete``."""
    request.state.session_id = session_id
    store = get_mongo_session_store()

    doc = await store.get_session(session_id)
    if doc is None:
        raise SessionNotFoundError(
            f"No session found with id '{session_id}'",
            session_id=session_id,
        )

    current_status = doc.get("status")
    if current_status != SessionStatus.AWAITING_REVIEW.value:
        raise FreightCheckError(
            f"Cannot resolve review: session is in status '{current_status}', "
            f"expected '{SessionStatus.AWAITING_REVIEW.value}'.",
        )

    await store.update_session_status(
        session_id,
        {
            "status": SessionStatus.COMPLETE.value,
            "needs_human_review": False,
            "completed_at": datetime.now(UTC).isoformat(),
        },
    )

    return {
        "status": "ok",
        "message": f"Session '{session_id}' resolved and transitioned to complete.",
    }
