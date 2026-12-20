"""Per-run cost guard for the evaluation harness (Evaluation Spec 3.1)."""

from __future__ import annotations

from eval.pricing import estimate_cost_usd


class EvalCostCapExceeded(BaseException):
    """Stop a run cleanly when estimated spend reaches ``--max-cost-usd``."""


class CostBudget:
    """Cumulative token/cost tracker used by the CLI call wrapper."""

    def __init__(self, max_cost_usd: float | None) -> None:
        if max_cost_usd is not None and max_cost_usd < 0:
            raise ValueError("max_cost_usd must be non-negative")
        self.max_cost_usd = max_cost_usd
        self.total_tokens = 0

    @property
    def cost_usd(self) -> float:
        return estimate_cost_usd(self.total_tokens)

    def check(self) -> None:
        if self.max_cost_usd is not None and self.cost_usd >= self.max_cost_usd:
            raise EvalCostCapExceeded(
                f"Estimated cost ${self.cost_usd:.6f} reached cap ${self.max_cost_usd:.2f}",
            )

    def record(self, tokens: int) -> None:
        self.total_tokens += max(0, int(tokens))
        self.check()
