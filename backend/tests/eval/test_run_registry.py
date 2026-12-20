"""CLI suite registry."""

from __future__ import annotations

import sys

import pytest
from eval.run import SUITE_REGISTRY, _parse_args


def test_suite_registry_is_explicit() -> None:
    names = [r[0] for r in SUITE_REGISTRY]
    assert names == [
        "extraction_accuracy",
        "confidence_calibration",
        "grounding",
        "mismatch_detection",
        "false_positive",
        "trajectory_correctness",
        "latency",
        "cost",
        "injection_defence",
    ]


def test_parse_args_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        sys,
        "argv",
        ["eval.run", "--suite", "latency", "--limit", "3", "--output", "outdir"],
    )
    ns = _parse_args()
    assert ns.suite == "latency"
    assert ns.limit == 3
    assert ns.output == "outdir"


def test_parse_args_max_cost_usd(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        sys,
        "argv",
        ["eval.run", "--all", "--max-cost-usd", "2.00"],
    )
    ns = _parse_args()
    assert ns.all is True
    assert ns.max_cost_usd == 2.0
