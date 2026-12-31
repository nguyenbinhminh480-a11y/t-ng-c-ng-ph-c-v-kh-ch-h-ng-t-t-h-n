"""Tiện ích nền dùng chung cho cổng Rust Agent Gate: chạy lệnh an toàn, Git, Clippy JSON và lưu trạng thái."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, NoReturn

ALLOWED_BINS = frozenset({"git", "rustc", "cargo", "rustup", "rustfmt", "node"})
SEMVER_RE = re.compile(r"(\d+)\.(\d+)\.(\d+)")
RUSTC_VER_RE = re.compile(r"rustc\s+(\S+)\s+\((\S+)\s+(\d{4}-\d{2}-\d{2})\)")


def resolve_scratch_root() -> Path:
    """Trả về thư mục scratch ngoài kho (ưu tiên MINHNO1_SCRATCH, cấm /tmp)."""
    custom = os.environ.get("MINHNO1_SCRATCH", "").strip()
    base = Path(custom) if custom else Path.home() / ".cache" / "minhno1-scratch"
    resolved = base.resolve()
    if any(resolved == p or str(resolved).startswith(f"{p}/") for p in (Path("/tmp"), Path("/var/tmp"))):
        raise ValueError(f"Cấm dùng /tmp làm thư mục scratch ({resolved})")
    resolved.mkdir(parents=True, exist_ok=True)
    return resolved


def run(
    cmd: list[str],
    timeout: int = 180,
    cwd: Path | None = None,
    extra_env: dict[str, str] | None = None,
) -> tuple[int, str, str]:
    """Chạy lệnh con an toàn qua danh sách tham số (không shell=True) với danh sách trắng nhị phân."""
    if not cmd:
        return 2, "", "empty command"
    exe_name = Path(cmd[0]).name
    if exe_name not in ALLOWED_BINS:
        return 126, "", f"disallowed executable: {cmd[0]}"
    resolved_exe = shutil.which(cmd[0])
    if resolved_exe is None:
        return 127, "", f"command not found: {cmd[0]}"
    env = {**os.environ, **(extra_env or {})}
    try:
        proc = subprocess.run(
            [resolved_exe, *cmd[1:]],
            cwd=cwd,
            text=True,
            capture_output=True,
            timeout=timeout,
            check=False,
            env=env,
        )
    except FileNotFoundError:
        return 127, "", f"command not found: {cmd[0]}"
    except subprocess.TimeoutExpired:
        return 124, "", f"timeout after {timeout}s: {' '.join(cmd)}"
    return proc.returncode, proc.stdout, proc.stderr


_AGENT_MODE = {"enabled": False, "cmd": "rust-gate"}


def set_agent_mode(enabled: bool, cmd: str = "rust-gate") -> None:
    """Bật/tắt chế độ đầu ra --agent JSON 1 dòng gọn."""
    _AGENT_MODE["enabled"] = enabled
    _AGENT_MODE["cmd"] = cmd


def compact_agent_payload(payload: dict[str, Any], cmd: str = "rust-gate", max_issues: int = 5) -> dict[str, Any]:
    """Rút gọn payload của rust_agent_gate về chuẩn --agent (1 dòng xanh hoặc tối đa 5 lỗi gốc khi đỏ)."""
    status = str(payload.get("status", "")).upper()
    if status == "PASS":
        return {"status": "ok", "cmd": cmd, "ms": int(payload.get("duration_ms", 0))}
    raw_issues: list[dict[str, Any]] = []
    for key in ("clippy_errors", "clippy_warnings", "escape_hatches", "regressions", "violations"):
        items = payload.get(key)
        if isinstance(items, list):
            raw_issues.extend(
                {
                    "file": str(item.get("file", item.get("metric", cmd))),
                    "line": int(item.get("line", 1)),
                    "rule_id": str(item.get("code", item.get("pattern", key))),
                    "what_failed": str(item.get("message", item.get("reason", item)))[:220],
                    "fix_hint": "Sửa đúng lỗi Rust gốc trên; cấm thêm #[allow(...)] hay .unwrap().",
                }
                for item in items
                if isinstance(item, dict)
            )
    if not raw_issues:
        reason = str(payload.get("reason") or payload.get("halt_code") or "Rust gate thất bại")
        raw_issues.append(
            {
                "file": cmd,
                "line": 1,
                "rule_id": str(payload.get("halt_code", status or "FAIL")),
                "what_failed": reason[:220],
                "fix_hint": "Kiểm tra điều kiện dừng (halt_code) từ rust_agent_gate.py.",
            },
        )
    shown = raw_issues[:max_issues]
    return {
        "status": "fail",
        "cmd": cmd,
        "ms": int(payload.get("duration_ms", 0)),
        "failed_steps": [str(payload.get("halt_code") or cmd)],
        "total_errors": len(raw_issues),
        "shown": len(shown),
        "issues": shown,
    }


def emit(payload: dict[str, Any], exit_code: int = 0) -> NoReturn:
    """In JSON có cấu trúc ra stdout và thoát với mã xác định."""
    if _AGENT_MODE["enabled"]:
        compact = compact_agent_payload(payload, cmd=str(_AGENT_MODE["cmd"]))
        print(json.dumps(compact, separators=(",", ":"), ensure_ascii=False))
    else:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
    sys.exit(exit_code)


def git_root_and_dir() -> tuple[Path, Path]:
    """Trả về đường dẫn gốc kho Git và thư mục `.git` thực."""
    rc1, out1, err1 = run(["git", "rev-parse", "--show-toplevel"])
    rc2, out2, err2 = run(["git", "rev-parse", "--git-dir"])
    if rc1 != 0 or rc2 != 0:
        emit({"status": "FAIL", "halt_code": "BASELINE_BROKEN", "reason": err1 or err2}, 2)
    root = Path(out1.strip()).resolve()
    gdir = Path(out2.strip())
    if not gdir.is_absolute():
        gdir = (root / gdir).resolve()
    return root, gdir


def git_porcelain(root: Path) -> list[tuple[str, str]]:
    """Trả về danh sách `(xy_status, repo_relative_path)` mà không cắt khoảng trắng đầu dòng."""
    rc, out, _ = run(["git", "-c", "core.quotepath=false", "status", "--porcelain", "-uall"], cwd=root)
    if rc != 0:
        return []
    items: list[tuple[str, str]] = []
    for line in out.splitlines():
        if len(line) < 4:
            continue
        xy = line[:2]
        path_part = line[3:]
        if " -> " in path_part:
            path_part = path_part.split(" -> ", 1)[1]
        items.append((xy, path_part.strip('"')))
    return items


def resolve_manifest_path(root: Path, requested: str) -> Path | None:
    """Tìm đường dẫn `Cargo.toml` ưu tiên tham số tường minh, gốc kho, rồi `tools/kernel/rust/Cargo.toml`."""
    if requested.strip():
        candidate = Path(requested.strip())
        if not candidate.is_absolute():
            candidate = (root / candidate).resolve()
        return candidate if candidate.is_file() else None
    for rel in ("Cargo.toml", "tools/kernel/rust/Cargo.toml"):
        cand = root / rel
        if cand.is_file():
            return cand.resolve()
    return None


def parse_semver_tuple(text: str) -> tuple[int, int, int] | None:
    """Trích bộ 3 số `(major, minor, patch)` đầu tiên từ chuỗi phiên bản."""
    match = SEMVER_RE.search(text)
    if not match:
        return None
    return int(match.group(1)), int(match.group(2)), int(match.group(3))


def detect_newer_stable(active_rustc_ver: str, rustup_stdout: str) -> tuple[bool, str | None]:
    """So phiên bản `rustc` đang chạy với bản `stable` mới nhất mà `rustup check` báo cáo."""
    active_ver = parse_semver_tuple(active_rustc_ver)
    for line in rustup_stdout.splitlines():
        if not line.startswith("stable-"):
            continue
        lower = line.lower()
        if "update available" in lower and "->" in line:
            rhs = line.split("->", 1)[1]
            latest_ver = parse_semver_tuple(rhs)
            if latest_ver is not None and active_ver is not None:
                return latest_ver > active_ver, rhs.strip()
            return True, rhs.strip()
        if "up to date" in lower:
            latest_ver = parse_semver_tuple(line)
            if latest_ver is not None and active_ver is not None:
                return latest_ver > active_ver, line.strip()
            return False, line.strip()
    return False, None


def normalize_clippy_file(file_name: str, manifest_dir: Path, root: Path) -> str:
    """Chuẩn hoá đường dẫn tệp trong JSON của Clippy về đường dẫn tương đối từ gốc kho Git."""
    if not file_name:
        return ""
    raw = Path(file_name)
    cand = raw.resolve() if raw.is_absolute() else (manifest_dir / raw).resolve()
    try:
        return cand.relative_to(root).as_posix()
    except ValueError:
        return file_name.replace("\\", "/")


def parse_clippy_json(
    stdout: str,
    manifest_dir: Path | None = None,
    root: Path | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Phân tích stdout JSON của `cargo clippy --message-format=json` thành lỗi và cảnh báo."""
    errors: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    for line in stdout.splitlines():
        if not line.startswith("{"):
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        if obj.get("reason") != "compiler-message":
            continue
        msg = obj.get("message") or {}
        spans = msg.get("spans") or []
        if not spans:
            continue
        primary = next((s for s in spans if s.get("is_primary")), spans[0])
        raw_file = str(primary.get("file_name", ""))
        norm_file = (
            normalize_clippy_file(raw_file, manifest_dir, root)
            if manifest_dir is not None and root is not None
            else raw_file
        )
        entry = {
            "file": norm_file,
            "line": int(primary.get("line_start", 0)),
            "code": str((msg.get("code") or {}).get("code", "unknown")),
            "message": str(msg.get("message", "")),
        }
        level = msg.get("level")
        if level == "error":
            errors.append(entry)
        elif level == "warning":
            warnings.append(entry)
    return errors, warnings


def parse_test_counts(stdout: str, stderr: str, is_nextest: bool) -> tuple[int, int]:
    """Đếm tổng số bài kiểm đạt và hỏng từ đầu ra `cargo test` hoặc `cargo nextest`."""
    combined = f"{stdout}\n{stderr}"
    if is_nextest:
        passed = sum(int(x) for x in re.findall(r"(\d+)\s+passed", combined))
        failed = sum(int(x) for x in re.findall(r"(\d+)\s+failed", combined))
        return passed, failed
    passed = sum(int(x) for x in re.findall(r"test result:.*?(\d+)\s+passed;", combined))
    failed = sum(int(x) for x in re.findall(r"test result:.*?; (\d+)\s+failed;", combined))
    return passed, failed


def load_state(state_file: Path) -> dict[str, Any]:
    """Đọc trạng thái `.git/agent-gate-state.json` (dừng tường minh nếu chưa chạy phase1)."""
    if not state_file.is_file():
        emit({"status": "FAIL", "reason": "Missing Phase 1 state; run phase1 first"}, 2)
    return json.loads(state_file.read_text(encoding="utf-8"))


def save_state(state_file: Path, state: dict[str, Any]) -> None:
    """Ghi nguyên tử trạng thái `.git/agent-gate-state.json`."""
    state_file.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")
