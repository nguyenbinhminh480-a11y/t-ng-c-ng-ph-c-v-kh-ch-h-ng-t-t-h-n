"""Phase 1 (chỉ đọc): kiểm độ mới toolchain Rust, dirty worktree, công cụ tùy chọn và baseline Clippy."""
from __future__ import annotations

import datetime as dt
import json
import shlex
import tempfile
from pathlib import Path
from typing import TYPE_CHECKING

from gate.common import (
    RUSTC_VER_RE,
    detect_newer_stable,
    emit,
    git_porcelain,
    git_root_and_dir,
    parse_clippy_json,
    resolve_manifest_path,
    resolve_scratch_root,
    run,
    save_state,
)

if TYPE_CHECKING:
    import argparse


def cmd_phase1(args: argparse.Namespace) -> None:
    """Phase 1 (Chỉ đọc): kiểm độ mới toolchain, dirty gate, công cụ tùy chọn và baseline Clippy 2 tầng."""
    root, gdir = git_root_and_dir()
    state_file = gdir / "agent-gate-state.json"
    manifest = resolve_manifest_path(root, args.manifest_path)
    if manifest is None:
        emit({"status": "HALT", "halt_code": "ESCALATION_REQUIRED", "reason": "Cargo.toml not found"}, 12)
    manifest_dir = manifest.parent
    manifest_rel = manifest.relative_to(root).as_posix()
    feat_flags = shlex.split(args.feature_flags) if args.feature_flags else []
    locked_flag = ["--locked"] if (manifest_dir / "Cargo.lock").is_file() else []

    rc_r, rustc_out, err_r = run(["rustc", "--version"], args.std_timeout, root)
    if rc_r != 0:
        emit({"status": "HALT", "halt_code": "OUTDATED_TOOLCHAIN", "reason": err_r}, 10)
    rustc_ver = rustc_out.strip()
    m = RUSTC_VER_RE.search(rustc_ver)
    if not m:
        emit({"status": "HALT", "halt_code": "OUTDATED_TOOLCHAIN", "reason": f"Unparseable rustc: {rustc_ver}"}, 10)
    rustc_date = dt.date.fromisoformat(m.group(3))
    today_utc = dt.datetime.now(dt.UTC).date()
    age_days = (today_utc - rustc_date).days

    _, orig_ref, _ = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], args.std_timeout, root)
    _, head_sha, _ = run(["git", "rev-parse", "--short", "HEAD"], args.std_timeout, root)
    dirty_before = git_porcelain(root)
    dirty_paths = [p for _, p in dirty_before]

    meta_cmd = [
        "cargo",
        "metadata",
        "--manifest-path",
        str(manifest),
        *locked_flag,
        "--no-deps",
        "--format-version",
        "1",
    ]
    rc_m, meta_out, meta_err = run(meta_cmd, args.std_timeout, root)
    if rc_m != 0:
        emit({"status": "HALT", "halt_code": "BASELINE_BROKEN", "reason": meta_err.strip()}, 11)
    meta = json.loads(meta_out)
    pkg = next((p for p in meta.get("packages", []) if p.get("name") == args.pkg), None)
    if not pkg:
        emit({"status": "HALT", "halt_code": "ESCALATION_REQUIRED", "reason": f"Package '{args.pkg}' not found"}, 12)

    edition = str(pkg.get("edition", ""))
    msrv = pkg.get("rust_version") or "none"
    publish_disabled = pkg.get("publish") == []
    pkg_manifest_dir = Path(pkg["manifest_path"]).resolve().parent
    pkg_rel_dir = pkg_manifest_dir.relative_to(root).as_posix() if pkg_manifest_dir != root else ""
    target_kinds = sorted({k for t in pkg.get("targets", []) for k in t.get("kind", [])})
    has_lib = any(k in ("lib", "rlib", "cdylib", "dylib", "proc-macro") for k in target_kinds)

    has_pin = (
        (root / "rust-toolchain").exists()
        or (root / "rust-toolchain.toml").exists()
        or (manifest_dir / "rust-toolchain").exists()
        or (manifest_dir / "rust-toolchain.toml").exists()
    )
    freshness = ""
    if not edition.isdigit() or int(edition) < int(args.min_edition):
        emit({"status": "HALT", "halt_code": "OUTDATED_TOOLCHAIN", "reason": f"edition {edition} < {args.min_edition}"}, 10)
    elif args.toolchain_policy == "respect-pin" and has_pin:
        freshness = "pinned-verified"
    elif age_days > args.max_release_age_days:
        emit({"status": "HALT", "halt_code": "OUTDATED_TOOLCHAIN", "reason": f"rustc age {age_days}d > {args.max_release_age_days}d"}, 10)
    else:
        rc_u, u_out, _ = run(["rustup", "check"], args.std_timeout, root)
        if rc_u not in (0, 100):
            if args.offline_freshness == "halt":
                emit({"status": "HALT", "halt_code": "OUTDATED_TOOLCHAIN", "reason": "rustup check unavailable (offline policy=halt)"}, 10)
            freshness = "offline-age-only"
        else:
            newer, latest_info = detect_newer_stable(rustc_ver, u_out)
            if newer:
                if args.toolchain_policy == "latest-only":
                    emit({"status": "HALT", "halt_code": "OUTDATED_TOOLCHAIN", "reason": f"Newer stable available: {latest_info}"}, 10)
                freshness = "within-window-warn"
            else:
                freshness = "latest-verified"

    norm_target = args.target_file.strip().lstrip("./")
    if norm_target and any(p == norm_target or p.endswith("/" + norm_target) for p in dirty_paths):
        emit({"status": "HALT", "halt_code": "DIRTY_WORKTREE", "reason": f"Target file is dirty: {norm_target}"}, 13)
    dirty_in_pkg = [
        p
        for p in dirty_paths
        if not pkg_rel_dir or p == pkg_rel_dir or p.startswith(pkg_rel_dir + "/")
    ]

    tools: dict[str, bool] = {}
    for name, probe_cmd in [
        ("nextest", ["cargo", "nextest", "--version"]),
        ("semver_checks", ["cargo", "semver-checks", "--version"]),
        ("miri", ["cargo", "+nightly", "miri", "--version"]),
    ]:
        rc_t, _, _ = run(probe_cmd, 30, root)
        tools[name] = rc_t == 0

    scratch_root = resolve_scratch_root()
    with tempfile.TemporaryDirectory(prefix="rust-gate-p1-", dir=scratch_root) as tmp_target:
        target_scope = ["--all-targets"]
        clippy_cmd = [
            "cargo",
            "clippy",
            "--manifest-path",
            str(manifest),
            "--target-dir",
            tmp_target,
            *locked_flag,
            "-p",
            args.pkg,
            *target_scope,
            "--no-deps",
            *feat_flags,
            "--message-format=json",
        ]
        rc_c, c_out, _ = run(clippy_cmd, args.std_timeout, root)
        errors, warnings = parse_clippy_json(c_out, pkg_manifest_dir, root)

        if (rc_c != 0 or errors) and "--no-default-features" in feat_flags:
            fallback_cmd = [
                "cargo",
                "clippy",
                "--manifest-path",
                str(manifest),
                "--target-dir",
                tmp_target,
                *locked_flag,
                "-p",
                args.pkg,
                "--lib",
                "--bins",
                "--no-deps",
                *feat_flags,
                "--message-format=json",
            ]
            rc_f, f_out, _ = run(fallback_cmd, args.std_timeout, root)
            f_err, f_warn = parse_clippy_json(f_out, pkg_manifest_dir, root)
            if rc_f == 0 and not f_err:
                target_scope = ["--lib", "--bins"]
                rc_c, errors, warnings = rc_f, f_err, f_warn

        if rc_c != 0 or errors:
            emit({"status": "HALT", "halt_code": "BASELINE_BROKEN", "errors": errors[:10]}, 11)

        target_warnings = [
            w for w in warnings if norm_target and (w["file"] == norm_target or w["file"].endswith("/" + norm_target))
        ]
        if target_warnings:
            emit({"status": "HALT", "halt_code": "BASELINE_BROKEN", "target_warnings": target_warnings}, 11)

        default_feat_baseline = "n/a"
        if feat_flags:
            rc_df, _, _ = run(
                [
                    "cargo",
                    "check",
                    "--manifest-path",
                    str(manifest),
                    "--target-dir",
                    tmp_target,
                    *locked_flag,
                    "-p",
                    args.pkg,
                    "--lib",
                    "--bins",
                ],
                args.std_timeout,
                root,
            )
            default_feat_baseline = "pass" if rc_df == 0 else "pre-existing-fail"

    dirty_after = git_porcelain(root)
    if dirty_after != dirty_before:
        emit({"status": "HALT", "halt_code": "BASELINE_BROKEN", "reason": "Phase 1 mutated worktree (likely Cargo.lock)"}, 11)

    state = {
        "pkg": args.pkg,
        "manifest_rel": manifest_rel,
        "pkg_rel_dir": pkg_rel_dir,
        "edition": edition,
        "msrv": msrv,
        "publish_disabled": publish_disabled,
        "has_lib": has_lib,
        "target_kinds": target_kinds,
        "feature_flags": feat_flags,
        "target_file": norm_target,
        "target_scope": target_scope,
        "rustc_ver": rustc_ver,
        "rustc_age_days": age_days,
        "freshness": freshness,
        "orig_ref": orig_ref.strip(),
        "head_sha": head_sha.strip(),
        "pre_existing_dirty": dirty_paths,
        "dirty_in_pkg": dirty_in_pkg,
        "tools": tools,
        "baseline_warnings": warnings,
        "default_feat_baseline": default_feat_baseline,
    }
    save_state(state_file, state)

    emit(
        {
            "status": "PASS",
            "phase": 1,
            "pkg": args.pkg,
            "manifest": manifest_rel,
            "edition": edition,
            "msrv": msrv,
            "rustc_ver": rustc_ver,
            "rustc_age_days": age_days,
            "freshness": freshness,
            "target_scope": " ".join(target_scope),
            "baseline_warnings": len(warnings),
            "default_feat_baseline": default_feat_baseline,
            "dirty_in_pkg": len(dirty_in_pkg),
            "pre_existing_dirty": dirty_paths,
            "tools": tools,
        },
        0,
    )
