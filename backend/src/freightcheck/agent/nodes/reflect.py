# backend/src/freightcheck/agent/nodes/reflect.py
"""`reflect` node (LangGraph Flow Spec §2.4)."""

from __future__ import annotations

from typing import Any

import structlog

from freightcheck.agent.edges import budget_exhaustion_reason
from freightcheck.agent.state import AgentState

log = structlog.get_logger()


async def reflect(state: AgentState) -> dict[str, Any]:
    """Capture graceful budget-exhaustion metadata before routing."""
    reason = budget_exhaustion_reason(state)
    if reason is None:
        return {}

    detail = (
        "Planner iteration cap reached before explicit termination."
        if reason == "iterations"
        else "Token budget exhausted before planner termination."
        if reason == "tokens"
        else "Time budget exhausted before planner termination."
    )
    log.warning(
        "agent.budget_exhausted",
        session_id=state["session_id"],
        reason=reason,
        iteration_count=int(state.get("iteration_count", 0)),
        tokens_used=int(state.get("tokens_used", 0)),
        elapsed_ms=int(state.get("elapsed_ms", 0)),
    )
    return {
        "budget_exhausted_reason": reason,
        "needs_human_review": True,
        "review_reasons": [detail],
    }
