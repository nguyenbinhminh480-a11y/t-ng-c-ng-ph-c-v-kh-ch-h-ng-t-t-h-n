#!/usr/bin/env python3
"""Cổng thực thi tất định v4 (Phase 1 / Phase 3 / Bench / Miri / Clean-Abort) cho Rust Edition 2024+."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path
from typing import Any, NoReturn

ALLOWED_BINS = frozenset({"git", "rustc", "cargo", "rustup", "rustfmt", "node"})

BANNED_NON_TEST_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"#!?\s*\[\s*(?:cfg_attr\s*\([^\]]*,\s*)?(?:allow|expect)\s*\("), "#[allow/expect(...)]"),
    (re.compile(r"\.unwrap\s*\("), ".unwrap()"),
    (re.compile(r"\.expect\s*\("), ".expect()"),
    (re.compile(r"\bpanic!\s*\("), "panic!()"),
    (re.compile(r"\bunreachable!\s*\("), "unreachable!()"),
    (re.compile(r"\btodo!\s*\("), "todo!()"),
    (re.compile(r"\bunimplemented!\s*\("), "unimplemented!()"),
    (re.compile(r"#\s*\[\s*(?:cfg_attr\s*\([^\]]*,\s*)?(?:no_mangle|export_name)\b"), "legacy #[no_mangle/export_name]"),
    (re.compile(r"\b[fi](?:8x16|16x8|32x4|64x2)_relaxed_\w+"), "Relaxed SIMD (BIT_EXACT_GUARD)"),
)

CFG_TEST_ATTR_RE = re.compile(r"^#\[\s*cfg\s*\(\s*test\s*\)\s*\]$")
UNSAFE_KEYWORD_RE = re.compile(r"\bunsafe\b")
SEMVER_RE = re.compile(r"(\d+)\.(\d+)\.(\d+)")
RUSTC_VER_RE = re.compile(r"rustc\s+(\S+)\s+\((\S+)\s+(\d{4}-\d{2}-\d{2})\)")
BENCH_RUST_BUILD_RE = re.compile(
    r"^(?P<label>.+?)\s+C=(?P<c_val>\d+(?:\.\d+)?)ms\s+\|\s+Rust=(?P<rs_val>\d+(?:\.\d+)?)ms\s+\|\s+delta=(?P<delta>[+-]?\d+(?:\.\d+)?)%$",
)
BENCH_SIZE_RE = re.compile(r"^Kích thước:\s+C=(?P<c_bytes>\d+)B\s+vs\s+Rust=(?P<rs_bytes>\d+)B$")
BENCH_CARGO_RE = re.compile(r"^test\s+(?P<name>\S+)\s+\.\.\.\s+bench:\s+(?P<val>[\d,]+)\s+ns/iter")
BENCH_CRITERION_RE = re.compile(
    r"^(?P<name>[^\n]+?)\s+time:\s+\[[^\]]*?\s+(?P<val>\d+(?:\.\d+)?)\s+(?P<unit>ps|ns|µs|us|ms|s)\s+[^\]]*\]",
)
UNIT_TO_MS = {"ps": 1e-9, "ns": 1e-6, "µs": 1e-3, "us": 1e-3, "ms": 1.0, "s": 1000.0}


def resolve_scratch_root() -> Path:
    """Trả về thư mục scratch ngoài kho (ưu tiên MINHNO1_SCRATCH, cấm /tmp)."""
    custom = os.environ.get("MINHNO1_SCRATCH", "").strip()
    base = Path(custom) if custom else Path.home() / ".cache" / "minhno1-scratch"
    resolved = base.resolve()
    if any(resolved == p or str(resolved).startswith(f"{p}/") for p in (Path("/tmp"), Path("/var/tmp"))):  # S108 check: cấm /tmp và /var/tmp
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


def emit(payload: dict[str, Any], exit_code: int = 0) -> NoReturn:
    """In JSON có cấu trúc ra stdout và thoát với mã xác định."""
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


def _skip_rust_raw_string(text: str, pos: int, line: int) -> tuple[int, int] | None:
    """Nếu tại `pos` là chuỗi thô Rust (`r\"...\"`, `r#\"...\"#`, `br#\"...\"#`, `cr#\"...\"#`), nhảy qua nó."""
    n = len(text)
    cur = pos
    if cur < n and text[cur] in ("b", "c") and cur + 1 < n and text[cur + 1] == "r":
        cur += 1
    if cur >= n or text[cur] != "r":
        return None
    cur += 1
    hashes = 0
    while cur < n and text[cur] == "#":
        hashes += 1
        cur += 1
    if cur >= n or text[cur] != '"':
        return None
    cur += 1
    closing = '"' + ("#" * hashes)
    end_idx = text.find(closing, cur)
    if end_idx == -1:
        line += text[cur:].count("\n")
        return n, line
    line += text[cur : end_idx + len(closing)].count("\n")
    return end_idx + len(closing), line


def _skip_rust_normal_string(text: str, pos: int, line: int) -> tuple[int, int]:
    """Nhảy qua chuỗi `"..."` có xử lý escape `\\\"` và `\\\\`."""
    n = len(text)
    cur = pos + 1
    while cur < n:
        ch = text[cur]
        if ch == "\\" and cur + 1 < n:
            if text[cur + 1] == "\n":
                line += 1
            cur += 2
            continue
        if ch == "\n":
            line += 1
        if ch == '"':
            return cur + 1, line
        cur += 1
    return n, line


def _skip_rust_char_literal(text: str, pos: int, line: int) -> tuple[int, int] | None:
    """Nhảy qua hằng ký tự `'x'` / `'\\n'` / `'\\u{...}'` mà KHÔNG nhận nhầm lifetime `'a` / `'static`."""
    n = len(text)
    if pos >= n or text[pos] != "'":
        return None
    cur = pos + 1
    if cur >= n:
        return None
    if text[cur] == "\\":
        cur += 2
        while cur < n and text[cur] not in ("'", "\n"):
            cur += 1
        if cur < n and text[cur] == "'":
            return cur + 1, line
        return None
    if cur + 1 < n and text[cur] != "\n" and text[cur + 1] == "'":
        return cur + 2, line
    return None


def _skip_rust_block_comment(text: str, pos: int, line: int) -> tuple[int, int]:
    """Nhảy qua chú thích khối Rust có hỗ trợ lồng nhau `/* ... /* ... */ ... */`."""
    n = len(text)
    cur = pos + 2
    depth = 1
    while cur < n and depth > 0:
        if text[cur] == "/" and cur + 1 < n and text[cur + 1] == "*":
            depth += 1
            cur += 2
            continue
        if text[cur] == "*" and cur + 1 < n and text[cur + 1] == "/":
            depth -= 1
            cur += 2
            continue
        if text[cur] == "\n":
            line += 1
        cur += 1
    return cur, line


def _tokenize_rust_structure(text: str) -> list[tuple[str, str, int]]:
    """Tách token cấu trúc tối giản cho Rust: thuộc tính `# [...]`, `{`, `}`, `;` và đánh dấu khác kèm số dòng 1-indexed."""
    tokens: list[tuple[str, str, int]] = []
    n = len(text)
    pos = 0
    line = 1
    while pos < n:
        ch = text[pos]
        if ch in " \t\r":
            pos += 1
            continue
        if ch == "\n":
            line += 1
            pos += 1
            continue
        if ch == "/" and pos + 1 < n and text[pos + 1] == "/":
            nl = text.find("\n", pos + 2)
            if nl == -1:
                break
            line += 1
            pos = nl + 1
            continue
        if ch == "/" and pos + 1 < n and text[pos + 1] == "*":
            pos, line = _skip_rust_block_comment(text, pos, line)
            continue
        raw_res = _skip_rust_raw_string(text, pos, line)
        if raw_res is not None:
            pos, line = raw_res
            tokens.append(("other", "str", line))
            continue
        if ch in ("b", "c") and pos + 1 < n and text[pos + 1] == '"':
            pos, line = _skip_rust_normal_string(text, pos + 1, line)
            tokens.append(("other", "str", line))
            continue
        if ch == '"':
            pos, line = _skip_rust_normal_string(text, pos, line)
            tokens.append(("other", "str", line))
            continue
        if ch == "b" and pos + 1 < n and text[pos + 1] == "'":
            ch_res = _skip_rust_char_literal(text, pos + 1, line)
            if ch_res is not None:
                pos, line = ch_res
                tokens.append(("other", "char", line))
                continue
        if ch == "'":
            ch_res = _skip_rust_char_literal(text, pos, line)
            if ch_res is not None:
                pos, line = ch_res
                tokens.append(("other", "char", line))
                continue
        if ch == "#" and pos + 1 < n and text[pos + 1] == "[":
            attr_start_line = line
            buf: list[str] = ["#", "["]
            pos += 2
            bracket_depth = 1
            while pos < n and bracket_depth > 0:
                c = text[pos]
                if c == '"':
                    next_pos, line = _skip_rust_normal_string(text, pos, line)
                    buf.append(text[pos:next_pos])
                    pos = next_pos
                    continue
                if c == "\n":
                    line += 1
                elif c == "[":
                    bracket_depth += 1
                elif c == "]":
                    bracket_depth -= 1
                buf.append(c)
                pos += 1
            tokens.append(("attr", "".join(buf), attr_start_line))
            continue
        if ch in ("{", "}", ";"):
            tokens.append(("punct", ch, line))
            pos += 1
            continue
        pos += 1
    return tokens


def find_cfg_test_line_ranges(text: str) -> list[tuple[int, int]]:
    """Tìm mọi khoảng dòng `[start_line, end_line]` thuộc khối `#[cfg(test)]` dù đặt giữa hay cuối tệp.

    Xử lý chuẩn ngoặc nhọn cân bằng `{ ... }`, khai báo kết thúc bằng `;` (`#[cfg(test)] use ...;`),
    chuỗi thường/raw string `r#\"...\"#`, hằng ký tự `'{'`, chú thích `//` và khối lồng nhau `/* /* */ */`.
    """
    tokens = _tokenize_rust_structure(text)
    ranges: list[tuple[int, int]] = []
    idx = 0
    total = len(tokens)
    while idx < total:
        kind, val, start_line = tokens[idx]
        if kind != "attr" or not CFG_TEST_ATTR_RE.match(val):
            idx += 1
            continue
        idx += 1
        # Bỏ qua mọi thuộc tính xếp chồng liền sau #[cfg(test)] trước thân mục được gắn
        while idx < total and tokens[idx][0] == "attr":
            idx += 1
        depth = 0
        opened = False
        end_line = start_line
        while idx < total:
            tk, tv, tline = tokens[idx]
            idx += 1
            if tk == "punct" and tv == "{":
                depth += 1
                opened = True
            elif tk == "punct" and tv == "}":
                if depth > 0:
                    depth -= 1
                if opened and depth == 0:
                    end_line = tline
                    break
            elif tk == "punct" and tv == ";" and not opened:
                end_line = tline
                break
            end_line = tline
        ranges.append((start_line, end_line))
    return ranges


def line_in_ranges(line_no: int, ranges: list[tuple[int, int]]) -> bool:
    """Kiểm tra dòng 1-indexed `line_no` có nằm trong bất kỳ khối `#[cfg(test)]` nào không."""
    return any(lo <= line_no <= hi for lo, hi in ranges)


def check_non_test_escape_hatches(
    root: Path,
    modified_rs: list[str],
    untracked_rs: set[str] | None = None,
) -> list[dict[str, Any]]:
    """Quét các dòng thêm mới ở mã sản xuất `.rs` (loại trừ `tests/`, `benches/` và mọi khối `#[cfg(test)]`)."""
    hits: list[dict[str, Any]] = []
    untracked = untracked_rs or set()
    for rel in modified_rs:
        parts = Path(rel).parts
        if "tests" in parts or "benches" in parts:
            continue
        full = root / rel
        if not full.is_file():
            continue
        file_text = full.read_text(encoding="utf-8", errors="ignore")
        cfg_ranges = find_cfg_test_line_ranges(file_text)
        added_lines: list[tuple[int, str]] = []
        if rel in untracked:
            added_lines.extend(enumerate(file_text.splitlines(), 1))
        else:
            rc, diff_out, _ = run(["git", "diff", "-U0", "--", rel], 60, root)
            if rc != 0:
                continue
            cur_line = 0
            for dline in diff_out.splitlines():
                hunk = re.match(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@", dline)
                if hunk:
                    cur_line = int(hunk.group(1)) - 1
                    continue
                if dline.startswith("+") and not dline.startswith("+++"):
                    cur_line += 1
                    added_lines.append((cur_line, dline[1:]))
        for line_no, raw_code in added_lines:
            if line_in_ranges(line_no, cfg_ranges):
                continue
            code_part = re.sub(r'r(?P<h>#*)".*?"(?P=h)|"(?:\\.|[^"\\])*"|//.*', "", raw_code)
            for regex, label in BANNED_NON_TEST_PATTERNS:
                if regex.search(code_part):
                    hits.append({"file": rel, "line": line_no, "pattern": label})
    return hits


def has_non_test_unsafe(text: str) -> bool:
    """Kiểm tra mã sản xuất Rust (ngoài `#[cfg(test)]`, chú thích và chuỗi) có dùng từ khóa `unsafe` không."""
    cfg_ranges = find_cfg_test_line_ranges(text)
    n = len(text)
    pos = 0
    line = 1
    out: list[str] = []
    while pos < n:
        ch = text[pos]
        if ch == "\n":
            out.append("\n")
            line += 1
            pos += 1
            continue
        if ch == "/" and pos + 1 < n and text[pos + 1] == "/":
            nl = text.find("\n", pos + 2)
            if nl == -1:
                break
            out.append("\n")
            line += 1
            pos = nl + 1
            continue
        if ch == "/" and pos + 1 < n and text[pos + 1] == "*":
            pos, line = _skip_rust_block_comment(text, pos, line)
            out.append(" ")
            continue
        raw_res = _skip_rust_raw_string(text, pos, line)
        if raw_res is not None:
            pos, line = raw_res
            out.append(" ")
            continue
        if ch in ("b", "c") and pos + 1 < n and text[pos + 1] == '"':
            pos, line = _skip_rust_normal_string(text, pos + 1, line)
            out.append(" ")
            continue
        if ch == '"':
            pos, line = _skip_rust_normal_string(text, pos, line)
            out.append(" ")
            continue
        if ch == "b" and pos + 1 < n and text[pos + 1] == "'":
            ch_res = _skip_rust_char_literal(text, pos + 1, line)
            if ch_res is not None:
                pos, line = ch_res
                out.append(" ")
                continue
        if ch == "'":
            ch_res = _skip_rust_char_literal(text, pos, line)
            if ch_res is not None:
                pos, line = ch_res
                out.append(" ")
                continue
        if not line_in_ranges(line, cfg_ranges):
            out.append(ch)
        pos += 1
    return bool(UNSAFE_KEYWORD_RE.search("".join(out)))


def detect_unsafe_modified_files(root: Path, modified_rs: list[str]) -> list[str]:
    """Liệt kê các tệp `.rs` sản xuất bị sửa có chứa mã `unsafe` (loại trừ `tests/` và `benches/`)."""
    found: list[str] = []
    for rel in modified_rs:
        parts = Path(rel).parts
        if "tests" in parts or "benches" in parts:
            continue
        full = root / rel
        if not full.is_file():
            continue
        text = full.read_text(encoding="utf-8", errors="ignore")
        if has_non_test_unsafe(text):
            found.append(rel)
    return found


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


def load_state(state_file: Path) -> dict[str, Any]:
    """Đọc trạng thái `.git/agent-gate-state.json` (dừng tường minh nếu chưa chạy phase1)."""
    if not state_file.is_file():
        emit({"status": "FAIL", "reason": "Missing Phase 1 state; run phase1 first"}, 2)
    return json.loads(state_file.read_text(encoding="utf-8"))


def save_state(state_file: Path, state: dict[str, Any]) -> None:
    """Ghi nguyên tử trạng thái `.git/agent-gate-state.json`."""
    state_file.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")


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

        # Kiểm clippy mục tiêu wasm32-unknown-unknown nếu crate có cdylib hoặc bật --wasm-simd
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

        # 3. Kiểm thử tín hiệu cao (bắt buộc số test đạt >= 1 khi require_nonzero_tests=True)
        use_nextest = tools.get("nextest", False)
        test_filter = shlex.split(args.test_filter) if args.test_filter else []
        if use_nextest:
            t_cmd = [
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
        else:
            t_cmd = [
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

    # 5. Diff & Cargo.lock Audit (dùng parser cân bằng ngoặc cho mọi block #[cfg(test)] giữa file)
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
    status = "FAIL" if (args.fail_on_regression and regressions) else "PASS"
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


def build_parser() -> argparse.ArgumentParser:
    """Dựng bộ phân tích tham số CLI cho 5 lệnh con: `phase1`, `phase3`, `bench`, `miri`, `abort`."""
    parser = argparse.ArgumentParser(description="Deterministic Rust AI Agent Gate (v4)")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p1 = sub.add_parser("phase1")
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

    p3 = sub.add_parser("phase3")
    p3.add_argument("--test-filter", default="")
    p3.add_argument("--require-nonzero-tests", action="store_true")
    p3.add_argument("--skip-doctests", action="store_true")
    p3.add_argument("--wasm-simd", action="store_true")
    p3.add_argument("--std-timeout", type=int, default=180)
    p3.add_argument("--heavy-timeout", type=int, default=420)
    p3.set_defaults(func=cmd_phase3)

    pb = sub.add_parser("bench")
    pb.add_argument("--mode", default="auto", choices=["auto", "baseline", "patched", "compare"])
    pb.add_argument("--cmd", default="")
    pb.add_argument("--bench-filter", default="")
    pb.add_argument("--max-regression-pct", type=float, default=5.0)
    pb.add_argument("--fail-on-regression", action="store_true")
    pb.add_argument("--timeout", type=int, default=420)
    pb.set_defaults(func=cmd_bench)

    pm = sub.add_parser("miri")
    pm.add_argument("--test-filter", default="")
    pm.add_argument("--require-nonzero-tests", action="store_true")
    pm.add_argument("--skip-doctests", action="store_true")
    pm.add_argument("--timeout", type=int, default=420)
    pm.set_defaults(func=cmd_miri)

    pa = sub.add_parser("abort")
    pa.add_argument("--task-branch", default="")
    pa.set_defaults(func=cmd_abort)

    return parser


def main() -> None:
    """Điểm vào CLI của cổng kiểm định tất định Rust Edition 2024+."""
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
