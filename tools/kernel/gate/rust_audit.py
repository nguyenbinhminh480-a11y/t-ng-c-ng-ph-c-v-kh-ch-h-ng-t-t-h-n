"""Bộ phân tích từ vựng Rust, định vị khối #[cfg(test)], rà đường tắt và phát hiện unsafe sản xuất."""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from gate.common import run

BANNED_NON_TEST_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"#\s*!?\s*\[\s*(?:cfg_attr\s*\([^\]]*,\s*)?(?:[\w:]+::)?(?:(?:allow|expect)\s*\(|allow_internal_unsafe\b)"), "#[allow/expect(...)]"),
    (re.compile(r"\.unwrap(?:_unchecked)?\s*\("), ".unwrap()"),
    (re.compile(r"\.expect(?:_unchecked)?\s*\("), ".expect()"),
    (re.compile(r"\b(?:panic|asm|global_asm|naked_asm)!\s*[({\[]"), "panic!()"),
    (re.compile(r"\b(?:unreachable!\s*[({\[]|unreachable_unchecked\s*\()"), "unreachable!()"),
    (re.compile(r"\btodo!\s*[({\[]"), "todo!()"),
    (re.compile(r"\bunimplemented!\s*[({\[]"), "unimplemented!()"),
    (re.compile(r"#\s*\[\s*(?:cfg_attr\s*\([^\]]*,\s*)?(?:no_mangle|export_name)\b"), "legacy #[no_mangle/export_name]"),
    (re.compile(r"\b(?:[fi](?:8x16|16x8|32x4|64x2)_relaxed_\w+|relaxed[-_]simd\b)"), "Relaxed SIMD (BIT_EXACT_GUARD)"),
)

CFG_TEST_ATTR_RE = re.compile(r"^#\[\s*cfg\s*\(\s*test\s*\)\s*\]$")
UNSAFE_KEYWORD_RE = re.compile(r"\bunsafe\b")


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
    """Tìm mọi khoảng dòng `[start_line, end_line]` thuộc khối `#[cfg(test)]` dù đặt giữa hay cuối tệp."""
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
            rc, diff_out, _ = run(["git", "diff", "HEAD", "-U0", "--", rel], 60, root)
            if rc != 0:
                added_lines.extend(enumerate(file_text.splitlines(), 1))
                diff_out = ""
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
