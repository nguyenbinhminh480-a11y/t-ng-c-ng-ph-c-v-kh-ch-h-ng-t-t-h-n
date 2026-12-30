"""Lệnh kiểm định Miri (bắt UB) và Clean-Abort (hoàn tác sạch chỉ các tệp do agent sửa)."""
from __future__ import annotations

import json
import shlex
import tempfile
from typing import TYPE_CHECKING

from gate.common import (
    emit,
    git_porcelain,
    git_root_and_dir,
    load_state,
    parse_test_counts,
    resolve_scratch_root,
    run,
    save_state,
)

if TYPE_CHECKING:
    import argparse


def cmd_miri(args: argparse.Namespace) -> None:
    """Chạy `cargo +nightly miri test` có quản lý timeout, bắt UB và phân tách `unsupported operation`."""
    root, gdir = git_root_and_dir()
    state_file = gdir / "agent-gate-state.json"
    state = load_state(state_file)
    manifest = root / state["manifest_rel"]
    pkg: str = state["pkg"]
    feat_flags: list[str] = state["feature_flags"]
    test_filter = shlex.split(args.test_filter) if args.test_filter else []

    rc_probe, miri_ver, miri_err = run(["cargo", "+nightly", "miri", "--version"], 30, root)
    if rc_probe != 0:
        emit({"status": "SKIPPED_UNAVAILABLE", "phase": "miri", "reason": miri_err.strip()}, 2)

    scratch_root = resolve_scratch_root()
    with tempfile.TemporaryDirectory(prefix="rust-gate-miri-", dir=scratch_root) as tmp_target:
        cmd = [
            "cargo",
            "+nightly",
            "miri",
            "test",
            "--manifest-path",
            str(manifest),
            "--target-dir",
            tmp_target,
            "-p",
            pkg,
            *feat_flags,
            *test_filter,
        ]
        if args.skip_doctests:
            cmd.append("--lib")
        rc, out, err = run(cmd, args.timeout, root)

    combined = f"{out}\n{err}"
    passed, failed = parse_test_counts(out, err, False)
    ub_lines = [ln.strip() for ln in combined.splitlines() if "Undefined Behavior" in ln]
    unsupported_ops = [ln.strip() for ln in combined.splitlines() if "unsupported operation:" in ln.lower()]

    if ub_lines:
        status = "FAIL_UB"
        code = 1
    elif rc == 124:
        status = "FAIL_TIMEOUT"
        code = 124
    elif unsupported_ops and failed > 0:
        status = "UNSUPPORTED_OP_AUDIT_REQUIRED"
        code = 3
    elif rc != 0 or failed > 0 or (args.require_nonzero_tests and passed < 1):
        status = "FAIL"
        code = 1
    else:
        status = "PASS"
        code = 0

    result = {
        "status": status,
        "phase": "miri",
        "miri_ver": miri_ver.strip(),
        "passed": passed,
        "failed": failed,
        "ub_detected": bool(ub_lines),
        "ub_lines": ub_lines[:10],
        "unsupported_ops": unsupported_ops[:10],
    }
    state["miri"] = result
    save_state(state_file, state)
    emit(result, code)


def cmd_abort(args: argparse.Namespace) -> None:
    """Clean Abort: chỉ hoàn tác đúng tệp do agent sửa, bảo toàn 100% tệp dirty ban đầu của người dùng."""
    root, gdir = git_root_and_dir()
    state_file = gdir / "agent-gate-state.json"
    if not state_file.is_file():
        emit({"status": "NOOP", "reason": "No Phase 1 state found"}, 0)
    state = json.loads(state_file.read_text(encoding="utf-8"))
    pre_dirty = set(state["pre_existing_dirty"])
    current = git_porcelain(root)

    restored: list[str] = []
    deleted_untracked: list[str] = []
    for xy, rel_path in current:
        if rel_path in pre_dirty:
            continue
        if xy == "??":
            target = root / rel_path
            if target.is_file():
                target.unlink()
                deleted_untracked.append(rel_path)
        else:
            rc, _, _ = run(["git", "restore", "--worktree", "--", rel_path], 60, root)
            if rc == 0:
                restored.append(rel_path)

    branch_cleaned = False
    if args.task_branch:
        _, cur_branch, _ = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], 30, root)
        if cur_branch.strip() == args.task_branch:
            _, cnt, _ = run(["git", "rev-list", "--count", f"{state['head_sha']}..HEAD"], 30, root)
            if cnt.strip() == "0":
                run(["git", "switch", state["orig_ref"]], 30, root)
                rc_d, _, _ = run(["git", "branch", "-d", args.task_branch], 30, root)
                branch_cleaned = rc_d == 0

    emit(
        {
            "status": "ABORTED_CLEAN",
            "restored": restored,
            "deleted_untracked": deleted_untracked,
            "branch_cleaned": branch_cleaned,
            "preserved_user_dirty": sorted(pre_dirty),
        },
        0,
    )
