"""Phase 3: rustfmt, Clippy delta (+ wasm32 SIMD128), kiểm thử != 0, doctest, SemVer và quét diff."""
from __future__ import annotations

import shlex
import tempfile
from collections import Counter
from typing import TYPE_CHECKING, Any

from gate.common import (
    emit,
    git_porcelain,
    git_root_and_dir,
    load_state,
    parse_clippy_json,
    parse_test_counts,
    resolve_scratch_root,
    run,
)
from gate.rust_audit import check_non_test_escape_hatches, detect_unsafe_modified_files

if TYPE_CHECKING:
    import argparse


def cmd_phase3(args: argparse.Namespace) -> None:
    """Phase 3: rustfmt, Clippy delta (+ wasm32 SIMD128 nếu có cdylib), kiểm thử != 0, doctest, SemVer và quét diff."""
    root, gdir = git_root_and_dir()
    state_file = gdir / "agent-gate-state.json"
    state = load_state(state_file)

    pkg: str = state["pkg"]
    edition: str = state["edition"]
    manifest = root / state["manifest_rel"]
    manifest_dir = manifest.parent
    feat_flags: list[str] = state["feature_flags"]
    target_scope: list[str] = state["target_scope"]
    pre_dirty = set(state["pre_existing_dirty"])
    tools: dict[str, bool] = state["tools"]

    current_dirty = git_porcelain(root)
    agent_modified = sorted(p for _, p in current_dirty if p not in pre_dirty)
    untracked_set = {p for xy, p in current_dirty if xy == "??" and p not in pre_dirty}
    modified_rs = [p for p in agent_modified if p.endswith(".rs")]
    failures: list[dict[str, Any]] = []
    report: dict[str, Any] = {"agent_modified": agent_modified}

    # 1. Định dạng mã (Format)
    if modified_rs:
        rc_fmt, _, _ = run(["cargo", "fmt", "--manifest-path", str(manifest), "-p", pkg, "--", "--check"], args.std_timeout, root)
        if rc_fmt != 0:
            rc_rf, rf_out, rf_err = run(["rustfmt", "--edition", edition, "--check", *modified_rs], args.std_timeout, root)
            if rc_rf != 0:
                failures.append({"gate": "format", "detail": (rf_out or rf_err).strip()[:500]})
            report["format"] = "pass-scoped-rustfmt" if rc_rf == 0 else "fail"
        else:
            report["format"] = "pass-cargo-fmt"
    else:
        report["format"] = "n/a-no-rs-modified"

    scratch_root = resolve_scratch_root()
    with tempfile.TemporaryDirectory(prefix="rust-gate-p3-", dir=scratch_root) as tmp_target:
        # 2. Clippy Delta & Feature Cross-Check
        base_warns: list[dict[str, Any]] = state["baseline_warnings"]
        if len(base_warns) == 0:
            rc_c, c_out, c_err = run(
                [
                    "cargo",
                    "clippy",
                    "--manifest-path",
                    str(manifest),
                    "--target-dir",
                    tmp_target,
                    "-p",
                    pkg,
                    *target_scope,
                    "--no-deps",
                    *feat_flags,
                    "--",
                    "-D",
                    "warnings",
                ],
                args.std_timeout,
                root,
            )
            if rc_c != 0:
                failures.append({"gate": "clippy", "detail": (c_err or c_out).strip()[-1000:]})
            report["clippy"] = "pass-deny-warnings" if rc_c == 0 else "fail"
        else:
            rc_c, c_out, _ = run(
                [
                    "cargo",
                    "clippy",
                    "--manifest-path",
                    str(manifest),
                    "--target-dir",
                    tmp_target,
                    "-p",
                    pkg,
                    *target_scope,
                    "--no-deps",
                    *feat_flags,
                    "--message-format=json",
                ],
                args.std_timeout,
                root,
            )
            errs, warns = parse_clippy_json(c_out, manifest_dir, root)
            mod_set = set(agent_modified)
            warns_in_mod = [w for w in warns if w["file"] in mod_set]
            base_sig = Counter((w["file"], w["code"], w["message"]) for w in base_warns)
            curr_sig = Counter((w["file"], w["code"], w["message"]) for w in warns)
            net_new = list((curr_sig - base_sig).elements())
            if rc_c != 0 or errs or warns_in_mod or net_new:
                failures.append(
                    {
                        "gate": "clippy-delta",
                        "errors": errs[:5],
                        "warnings_in_modified": warns_in_mod[:5],
                        "net_new_warnings": net_new[:5],
                    },
                )
                report["clippy"] = "fail"
            else:
                report["clippy"] = f"pass-delta (baseline={len(base_warns)}, net_new=0)"

        if args.wasm_simd or "cdylib" in state.get("target_kinds", []):
            rc_w, w_out, w_err = run(
                [
                    "cargo",
                    "clippy",
                    "--manifest-path",
                    str(manifest),
                    "--target-dir",
                    tmp_target,
                    "--target",
                    "wasm32-unknown-unknown",
                    "-p",
                    pkg,
                    *target_scope,
                    "--no-deps",
                    *feat_flags,
                    "--",
                    "-D",
                    "warnings",
                ],
                args.std_timeout,
                root,
                extra_env={"RUSTFLAGS": "-C target-feature=+simd128"},
            )
            if rc_w != 0:
                failures.append({"gate": "clippy-wasm32", "detail": (w_err or w_out).strip()[-1000:]})
            report["clippy_wasm32"] = "pass-deny-warnings" if rc_w == 0 else "fail"

        if feat_flags and state["default_feat_baseline"] == "pass":
            rc_df, _, df_err = run(
                [
                    "cargo",
                    "check",
                    "--manifest-path",
                    str(manifest),
                    "--target-dir",
                    tmp_target,
                    "-p",
                    pkg,
                    "--lib",
                    "--bins",
                ],
                args.std_timeout,
                root,
            )
            if rc_df != 0:
                failures.append({"gate": "default-feature-crosscheck", "detail": df_err.strip()[-600:]})
            report["default_feature_crosscheck"] = "pass" if rc_df == 0 else "fail"

        # 3. Kiểm thử tín hiệu cao
        use_nextest = tools.get("nextest", False)
        test_filter = shlex.split(args.test_filter) if args.test_filter else []
        t_cmd = (
            [
                "cargo",
                "nextest",
                "run",
                "--manifest-path",
                str(manifest),
                "--target-dir",
                tmp_target,
                "-p",
                pkg,
                *feat_flags,
                *test_filter,
            ]
            if use_nextest
            else [
                "cargo",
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
        )
        rc_t, t_out, t_err = run(t_cmd, args.std_timeout, root)
        passed, failed = parse_test_counts(t_out, t_err, use_nextest)
        if rc_t != 0 or failed > 0 or (args.require_nonzero_tests and passed < 1):
            failures.append(
                {
                    "gate": "tests",
                    "cmd": " ".join(t_cmd),
                    "rc": rc_t,
                    "passed": passed,
                    "failed": failed,
                    "tail": (t_out + "\n" + t_err).strip()[-800:],
                },
            )
        report["tests"] = {"runner": "nextest" if use_nextest else "cargo-test", "passed": passed, "failed": failed}

        if state["has_lib"] and not args.skip_doctests:
            rc_d, d_out, d_err = run(
                [
                    "cargo",
                    "test",
                    "--manifest-path",
                    str(manifest),
                    "--target-dir",
                    tmp_target,
                    "-p",
                    pkg,
                    *feat_flags,
                    "--doc",
                ],
                args.std_timeout,
                root,
            )
            d_passed, d_failed = parse_test_counts(d_out, d_err, False)
            if rc_d != 0 or d_failed > 0:
                failures.append({"gate": "doctests", "detail": (d_out + "\n" + d_err).strip()[-600:]})
            report["doctests"] = {"passed": d_passed, "failed": d_failed}

        # 4. SemVer
        if state["has_lib"] and not state["publish_disabled"] and tools.get("semver_checks") and not state["dirty_in_pkg"]:
            rc_sv, sv_out, sv_err = run(
                [
                    "cargo",
                    "semver-checks",
                    "--manifest-path",
                    str(manifest),
                    "--package",
                    pkg,
                    *feat_flags,
                    "--baseline-rev",
                    "HEAD",
                ],
                args.heavy_timeout,
                root,
            )
            if rc_sv != 0:
                failures.append({"gate": "semver", "detail": (sv_out + "\n" + sv_err).strip()[-800:]})
            report["semver"] = "pass-semver-checks" if rc_sv == 0 else "fail"
        else:
            report["semver"] = "fallback-diff-audit"

    # 5. Diff & Cargo.lock Audit
    lock_rel = (manifest_dir / "Cargo.lock").relative_to(root).as_posix()
    lock_modified = lock_rel in agent_modified or "Cargo.lock" in agent_modified
    if lock_modified:
        failures.append({"gate": "cargo-lock", "detail": f"{lock_rel} was modified by agent"})
    escape_hits = check_non_test_escape_hatches(root, modified_rs, untracked_set)
    if escape_hits:
        failures.append({"gate": "escape-hatches", "hits": escape_hits})
    unsafe_files = detect_unsafe_modified_files(root, modified_rs)
    report["escape_hatch_hits"] = len(escape_hits)
    report["cargo_lock_clean"] = not lock_modified
    report["miri_required"] = bool(unsafe_files)
    report["unsafe_modified_files"] = unsafe_files

    if failures:
        emit({"status": "FAIL", "phase": 3, "report": report, "failures": failures}, 1)
    emit({"status": "PASS", "phase": 3, "report": report}, 0)
