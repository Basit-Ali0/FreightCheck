"""Cost cap guard tests (Evaluation Spec 3.1)."""

from __future__ import annotations

import pytest
from eval.budget import CostBudget, EvalCostCapExceeded
from eval.pricing import USD_PER_MILLION_TOKENS


def test_budget_tracks_tokens_and_cost() -> None:
    budget = CostBudget(1.0)
    budget.record(1_000_000)
    assert budget.total_tokens == 1_000_000
    assert budget.cost_usd == USD_PER_MILLION_TOKENS


def test_budget_raises_when_cap_reached() -> None:
    budget = CostBudget(0.0)
    with pytest.raises(EvalCostCapExceeded):
        budget.check()
    budget = CostBudget(0.0001)
    with pytest.raises(EvalCostCapExceeded):
        budget.record(1_000_000)


def test_budget_without_cap_never_raises() -> None:
    budget = CostBudget(None)
    budget.record(999_999_999)
    budget.check()


def test_budget_rejects_negative_cap() -> None:
    with pytest.raises(ValueError, match="non-negative"):
        CostBudget(-1.0)
