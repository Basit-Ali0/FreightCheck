"""Eval report writer layout."""

from __future__ import annotations

import json
from pathlib import Path

from eval.reporting import write_suite_reports, write_summary
from eval.suites.base import ScenarioResult, SuiteResult


def test_write_summary_and_suite_files(tmp_path: Path) -> None:
    sr = SuiteResult(
        suite="extraction_accuracy",
        metrics={"field_accuracy": 0.99},
        thresholds={"field_accuracy": 0.95},
        per_scenario=[ScenarioResult(scenario_id="extraction_accuracy_0000")],
        passed=True,
        prompt_versions={"planner": "v1"},
        started_at="2026-01-01T00:00:00Z",
        completed_at="2026-01-01T00:01:00Z",
        key_metric="field_accuracy",
        key_threshold=0.95,
        key_observed=0.99,
    )
    write_suite_reports(tmp_path, sr)
    write_summary(
        tmp_path,
        git_sha="abc",
        prompt_versions={"planner": "v1"},
        suite_results=[sr],
        baseline_dir=None,
    )
    assert (tmp_path / "summary.json").is_file()
    assert (tmp_path / "summary.md").is_file()
    assert (tmp_path / "extraction_accuracy.json").is_file()
    body = json.loads((tmp_path / "summary.json").read_text(encoding="utf-8"))
    assert body["overall_passed"] is True
    assert body["incomplete"] is False
    assert "extraction_accuracy" in body["suites"]


def test_write_summary_marks_incomplete_run_as_failed(tmp_path: Path) -> None:
    sr = SuiteResult(
        suite="extraction_accuracy",
        metrics={"field_accuracy": 0.99},
        thresholds={"field_accuracy": 0.95},
        per_scenario=[],
        passed=True,
        prompt_versions={"planner": "v1"},
        started_at="2026-01-01T00:00:00Z",
        completed_at="2026-01-01T00:01:00Z",
        key_metric="field_accuracy",
        key_threshold=0.95,
        key_observed=0.99,
    )
    write_summary(
        tmp_path,
        git_sha="abc",
        prompt_versions={"planner": "v1"},
        suite_results=[sr],
        baseline_dir=None,
        incomplete=True,
        cost_usd_total=2.0,
        max_cost_usd=2.0,
        failure_reason="Estimated cost $2.000000 reached cap $2.00",
    )
    body = json.loads((tmp_path / "summary.json").read_text(encoding="utf-8"))
    assert body["incomplete"] is True
    assert body["overall_passed"] is False
    assert body["cost_usd_total"] == 2.0
    assert body["max_cost_usd"] == 2.0
    md = (tmp_path / "summary.md").read_text(encoding="utf-8")
    assert "FAIL (incomplete)" in md
    assert "Run stopped" in md


def test_write_summary_reports_regression_against_baseline(tmp_path: Path) -> None:
    baseline = tmp_path / "baseline"
    baseline.mkdir()
    (baseline / "summary.json").write_text(
        json.dumps(
            {
                "suites": {
                    "extraction_accuracy": {"key_observed": 0.99},
                },
            },
        ),
        encoding="utf-8",
    )
    out = tmp_path / "out"
    sr = SuiteResult(
        suite="extraction_accuracy",
        metrics={"field_accuracy": 0.95},
        thresholds={"field_accuracy": 0.95},
        per_scenario=[],
        passed=True,
        prompt_versions={"planner": "v1"},
        started_at="2026-01-01T00:00:00Z",
        completed_at="2026-01-01T00:01:00Z",
        key_metric="field_accuracy",
        key_threshold=0.95,
        key_observed=0.95,
    )
    regression = write_summary(
        out,
        git_sha="abc",
        prompt_versions={"planner": "v1"},
        suite_results=[sr],
        baseline_dir=str(baseline),
    )
    assert regression is True
    md = (out / "summary.md").read_text(encoding="utf-8")
    assert "extraction_accuracy" in md
    assert "-0.0400" in md
