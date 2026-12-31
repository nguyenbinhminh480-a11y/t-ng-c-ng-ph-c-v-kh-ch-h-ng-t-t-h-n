"""Phân tích, đối chiếu và chạy cổng benchmark (rust-build.mjs --bench, cargo bench, Criterion)."""
from __future__ import annotations

import datetime as dt
import re
import shlex
import tempfile
from typing import TYPE_CHECKING, Any

from gate.common import (
    emit,
    git_root_and_dir,
    load_state,
    resolve_scratch_root,
    run,
    save_state,
)

if TYPE_CHECKING:
    import argparse

BENCH_RUST_BUILD_RE = re.compile(
    r"^(?P<label>.+?)\s+C=(?P<c_val>\d+(?:\.\d+)?)ms\s+\|\s+Rust=(?P<rs_val>\d+(?:\.\d+)?)ms\s+\|\s+delta=(?P<delta>[+-]?\d+(?:\.\d+)?)%$",
)
BENCH_SIZE_RE = re.compile(r"^Kích thước:\s+C=(?P<c_bytes>\d+)B\s+vs\s+Rust=(?P<rs_bytes>\d+)B$")
BENCH_CARGO_RE = re.compile(r"^test\s+(?P<name>\S+)\s+\.\.\.\s+bench:\s+(?P<val>[\d,]+)\s+ns/iter")
BENCH_CRITERION_RE = re.compile(
    r"^(?P<name>[^\n]+?)\s+time:\s+\[[^\]]*?\s+(?P<val>\d+(?:\.\d+)?)\s+(?P<unit>ps|ns|µs|us|ms|s)\s+[^\]]*\]",
)
UNIT_TO_MS = {"ps": 1e-9, "ns": 1e-6, "µs": 1e-3, "us": 1e-3, "ms": 1.0, "s": 1000.0}


def parse_bench_metrics(stdout: str) -> dict[str, dict[str, Any]]:
    """Trích xuất chỉ số benchmark có cấu trúc từ `rust-build.mjs --bench`, `cargo bench` hoặc Criterion."""
    metrics: dict[str, dict[str, Any]] = {}
    for raw_line in stdout.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        m_rb = BENCH_RUST_BUILD_RE.match(line)
        if m_rb:
            label = m_rb.group("label").strip()
            metrics[label] = {
                "value": float(m_rb.group("rs_val")),
                "unit": "ms",
                "c_ref_ms": float(m_rb.group("c_val")),
                "vs_c_delta_pct": float(m_rb.group("delta")),
            }
            continue
        m_sz = BENCH_SIZE_RE.match(line)
        if m_sz:
            metrics["wasm_size_bytes"] = {
                "value": float(m_sz.group("rs_bytes")),
                "unit": "B",
                "c_ref_bytes": float(m_sz.group("c_bytes")),
            }
            continue
        m_cb = BENCH_CARGO_RE.match(line)
        if m_cb:
            name = m_cb.group("name").strip()
            ns_val = float(m_cb.group("val").replace(",", ""))
            metrics[name] = {"value": ns_val / 1e6, "unit": "ms", "raw_ns": ns_val}
            continue
        m_cr = BENCH_CRITERION_RE.match(line)
        if m_cr:
            name = m_cr.group("name").strip()
            val = float(m_cr.group("val"))
            unit = m_cr.group("unit")
            metrics[name] = {"value": val * UNIT_TO_MS[unit], "unit": "ms", "raw": f"{val} {unit}"}
    return metrics


def compare_bench_metrics(
    baseline: dict[str, dict[str, Any]],
    patched: dict[str, dict[str, Any]],
    max_regression_pct: float,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """So từng chỉ số benchmark giữa `baseline` và `patched` (giá trị nhỏ hơn là tốt hơn)."""
    rows: list[dict[str, Any]] = []
    regressions: list[dict[str, Any]] = []
    for name in sorted(set(baseline) & set(patched)):
        b_val = float(baseline[name]["value"])
        p_val = float(patched[name]["value"])
        unit = str(patched[name].get("unit", baseline[name].get("unit", "ms")))
        delta_pct = ((p_val - b_val) / b_val * 100.0) if b_val > 0 else 0.0
        row = {
            "metric": name,
            "unit": unit,
            "baseline": round(b_val, 4),
            "patched": round(p_val, 4),
            "delta_pct": round(delta_pct, 2),
        }
        rows.append(row)
        if delta_pct > max_regression_pct:
            regressions.append(row)
    return rows, regressions


def cmd_bench(args: argparse.Namespace) -> None:
    """Chạy benchmark có kiểm soát timeout, lưu Baseline/Patched vào state và so sánh độ lệch chuẩn hoá."""
    root, gdir = git_root_and_dir()
    state_file = gdir / "agent-gate-state.json"
    state = load_state(state_file)
    manifest = root / state["manifest_rel"]
    pkg: str = state["pkg"]
    feat_flags: list[str] = state["feature_flags"]

    bench_state: dict[str, Any] = state.get("bench", {})
    mode: str = args.mode
    if mode == "auto":
        mode = "compare" if "baseline" in bench_state else "baseline"

    scratch_root = resolve_scratch_root()
    with tempfile.TemporaryDirectory(prefix="rust-gate-bench-", dir=scratch_root) as tmp_target:
        if args.cmd:
            bench_cmd = shlex.split(args.cmd)
        else:
            bench_filter = shlex.split(args.bench_filter) if args.bench_filter else []
            bench_cmd = [
                "cargo",
                "bench",
                "--manifest-path",
                str(manifest),
                "--target-dir",
                tmp_target,
                "-p",
                pkg,
                *feat_flags,
                *(["--", *bench_filter] if bench_filter else []),
            ]
        rc, out, err = run(bench_cmd, args.timeout, root)
        if rc != 0:
            emit(
                {
                    "status": "FAIL",
                    "phase": "bench",
                    "mode": mode,
                    "rc": rc,
                    "cmd": " ".join(bench_cmd),
                    "stderr_tail": (err or out).strip()[-800:],
                },
                124 if rc == 124 else 1,
            )

    metrics = parse_bench_metrics(f"{out}\n{err}")
    if not metrics:
        emit(
            {
                "status": "FAIL",
                "phase": "bench",
                "mode": mode,
                "reason": "No benchmark metrics parsed from stdout",
                "stdout_tail": out.strip()[-800:],
            },
            1,
        )

    snapshot = {
        "captured_at_utc": dt.datetime.now(dt.UTC).isoformat(),
        "cmd": " ".join(bench_cmd),
        "metrics": metrics,
    }
    if mode == "baseline":
        bench_state["baseline"] = snapshot
        bench_state.pop("patched", None)
        state["bench"] = bench_state
        save_state(state_file, state)
        emit({"status": "PASS", "phase": "bench", "mode": "baseline", **snapshot}, 0)

    if "baseline" not in bench_state:
        emit({"status": "FAIL", "phase": "bench", "reason": "Missing baseline snapshot; run bench --mode baseline first"}, 2)

    bench_state["patched"] = snapshot
    state["bench"] = bench_state
    save_state(state_file, state)

    rows, regressions = compare_bench_metrics(
        bench_state["baseline"]["metrics"],
        metrics,
        args.max_regression_pct,
    )
    status = "FAIL" if not rows or (args.fail_on_regression and regressions) else "PASS"
    emit(
        {
            "status": status,
            "phase": "bench",
            "mode": mode,
            "cmd": snapshot["cmd"],
            "max_regression_pct": args.max_regression_pct,
            "comparison": rows,
            "regressions": regressions,
        },
        1 if status == "FAIL" else 0,
    )
