#!/usr/bin/env python3
"""Cổng thực thi tất định v4 (Phase 1 / Phase 3 / Bench / Miri / Clean-Abort) cho Rust Edition 2024+."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from gate.bench import (
    BENCH_CARGO_RE,
    BENCH_CRITERION_RE,
    BENCH_RUST_BUILD_RE,
    BENCH_SIZE_RE,
    UNIT_TO_MS,
    cmd_bench,
    compare_bench_metrics,
    parse_bench_metrics,
)
from gate.commands import cmd_abort, cmd_miri
from gate.common import (
    ALLOWED_BINS,
    RUSTC_VER_RE,
    SEMVER_RE,
    compact_agent_payload,
    detect_newer_stable,
    emit,
    git_porcelain,
    git_root_and_dir,
    load_state,
    normalize_clippy_file,
    parse_clippy_json,
    parse_semver_tuple,
    parse_test_counts,
    resolve_manifest_path,
    resolve_scratch_root,
    run,
    save_state,
    set_agent_mode,
)
from gate.phase1 import cmd_phase1
from gate.phase3 import cmd_phase3
from gate.rust_audit import (
    BANNED_NON_TEST_PATTERNS,
    CFG_TEST_ATTR_RE,
    UNSAFE_KEYWORD_RE,
    check_non_test_escape_hatches,
    detect_unsafe_modified_files,
    find_cfg_test_line_ranges,
    has_non_test_unsafe,
    line_in_ranges,
)

__all__ = [
    "ALLOWED_BINS", "BANNED_NON_TEST_PATTERNS", "BENCH_CARGO_RE", "BENCH_CRITERION_RE", "BENCH_RUST_BUILD_RE",
    "BENCH_SIZE_RE", "CFG_TEST_ATTR_RE", "RUSTC_VER_RE", "SEMVER_RE", "UNIT_TO_MS", "UNSAFE_KEYWORD_RE",
    "build_parser", "check_non_test_escape_hatches", "cmd_abort", "cmd_bench", "cmd_miri", "cmd_phase1", "cmd_phase3",
    "compact_agent_payload", "compare_bench_metrics", "detect_newer_stable", "detect_unsafe_modified_files", "emit",
    "find_cfg_test_line_ranges", "git_porcelain", "git_root_and_dir", "has_non_test_unsafe", "line_in_ranges",
    "load_state", "main", "normalize_clippy_file", "parse_bench_metrics", "parse_clippy_json", "parse_semver_tuple",
    "parse_test_counts", "resolve_manifest_path", "resolve_scratch_root", "run", "save_state", "set_agent_mode",
]


def build_parser() -> argparse.ArgumentParser:
    """Dựng bộ phân tích tham số CLI cho 5 lệnh con: `phase1`, `phase3`, `bench`, `miri`, `abort`."""
    parser = argparse.ArgumentParser(description="Deterministic Rust AI Agent Gate (v4)")
    shared = argparse.ArgumentParser(add_help=False)
    shared.add_argument("--agent", action="store_true", help="Xuất JSON 1 dòng gọn chuẩn --agent")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p1 = sub.add_parser("phase1", parents=[shared])
    p1.add_argument("--pkg", required=True)
    p1.add_argument("--manifest-path", default="")
    p1.add_argument("--target-file", default="")
    p1.add_argument("--feature-flags", default="")
    p1.add_argument("--min-edition", default="2024")
    p1.add_argument("--toolchain-policy", default="respect-pin", choices=["respect-pin", "latest-only"])
    p1.add_argument("--max-release-age-days", type=int, default=45)
    p1.add_argument("--offline-freshness", default="halt", choices=["halt", "warn"])
    p1.add_argument("--std-timeout", type=int, default=180)
    p1.set_defaults(func=cmd_phase1)

    p3 = sub.add_parser("phase3", parents=[shared])
    p3.add_argument("--test-filter", default="")
    p3.add_argument("--require-nonzero-tests", action="store_true")
    p3.add_argument("--skip-doctests", action="store_true")
    p3.add_argument("--wasm-simd", action="store_true")
    p3.add_argument("--std-timeout", type=int, default=180)
    p3.add_argument("--heavy-timeout", type=int, default=420)
    p3.set_defaults(func=cmd_phase3)

    pb = sub.add_parser("bench", parents=[shared])
    pb.add_argument("--mode", default="auto", choices=["auto", "baseline", "patched", "compare"])
    pb.add_argument("--cmd", default="")
    pb.add_argument("--bench-filter", default="")
    pb.add_argument("--max-regression-pct", type=float, default=5.0)
    pb.add_argument("--fail-on-regression", action="store_true")
    pb.add_argument("--timeout", type=int, default=420)
    pb.set_defaults(func=cmd_bench)

    pm = sub.add_parser("miri", parents=[shared])
    pm.add_argument("--test-filter", default="")
    pm.add_argument("--require-nonzero-tests", action="store_true")
    pm.add_argument("--skip-doctests", action="store_true")
    pm.add_argument("--timeout", type=int, default=420)
    pm.set_defaults(func=cmd_miri)

    pa = sub.add_parser("abort", parents=[shared])
    pa.add_argument("--task-branch", default="")
    pa.set_defaults(func=cmd_abort)

    return parser


def main() -> None:
    """Điểm vào CLI của cổng kiểm định tất định Rust Edition 2024+."""
    parser = build_parser()
    args = parser.parse_args()
    set_agent_mode(bool(getattr(args, "agent", False)), cmd=f"rust-{args.cmd}")
    args.func(args)


if __name__ == "__main__":
    main()
