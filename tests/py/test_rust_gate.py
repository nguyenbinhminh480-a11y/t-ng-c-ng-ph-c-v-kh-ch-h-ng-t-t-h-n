"""Kiểm thử cổng thực thi tất định Rust Edition 2024+ (TestRustAgentGate)."""
from __future__ import annotations

import json
import pathlib
import tempfile
import unittest

from tests.py.common import ensure_tool_paths

ensure_tool_paths()
import rust_agent_gate


class TestRustAgentGate(unittest.TestCase):
    def test_cfg_test_brace_parser_mid_file_and_tricky_literals(self):
        sample = (
            "pub fn before_tests<'a>(s: &'a str) -> &'a str { s }\n"
            "#[cfg(test)]\n"
            "use core::fmt;\n"
            "#[cfg(test)]\n"
            "#[derive(Debug)]\n"
            "mod mid_tests {\n"
            '    const FAKE_CLOSE: &str = "} } not end";\n'
            '    const RAW_CLOSE: &str = r#"} still inside"#;\n'
            "    const CH: char = '}';\n"
            "    /* nested /* } */ comment */\n"
            "    fn helper<'a>(_x: &'a str) {\n"
            "        let _ = Some(1).unwrap();\n"
            "    }\n"
            "}\n"
            '#[cfg(all(target_arch = "wasm32", not(test)))]\n'
            "pub fn prod_after(x: Option<i32>) -> i32 {\n"
            "    x.unwrap()\n"
            "}"
        )
        ranges = rust_agent_gate.find_cfg_test_line_ranges(sample)
        self.assertEqual(ranges, [(2, 3), (4, 14)])
        self.assertFalse(rust_agent_gate.line_in_ranges(1, ranges))
        self.assertTrue(rust_agent_gate.line_in_ranges(3, ranges))
        self.assertTrue(rust_agent_gate.line_in_ranges(12, ranges))
        self.assertFalse(rust_agent_gate.line_in_ranges(15, ranges))
        self.assertFalse(rust_agent_gate.line_in_ranges(17, ranges))

    def test_escape_hatch_scanner_ignores_mid_file_tests_but_catches_prod_after(self):
        sample = (
            "#[cfg(test)]\n"
            "mod inline_tests {\n"
            '    fn ok() { let _ = "}"; assert_eq!(Some(1).unwrap(), 1); }\n'
            "}\n"
            "pub fn bad_after(x: Option<i32>) -> i32 {\n"
            "    let _ = f32x4_relaxed_madd();\n"
            "    x.unwrap()\n"
            "}"
        )
        scratch = rust_agent_gate.resolve_scratch_root()
        with tempfile.TemporaryDirectory(prefix="gate-ut-", dir=scratch) as td:
            root = pathlib.Path(td)
            src_dir = root / "src"
            src_dir.mkdir()
            (src_dir / "lib.rs").write_text(sample, encoding="utf-8")
            hits = rust_agent_gate.check_non_test_escape_hatches(root, ["src/lib.rs"], {"src/lib.rs"})
            (src_dir / "edge.rs").write_text('#[core::allow(all)]\n#[allow_internal_unsafe]\nx.unwrap_unchecked();\nx.expect_unchecked("a");\npanic!{"x"};\nunreachable_unchecked();\ncore::arch::asm!("nop");\nrelaxed_simd\n', encoding="utf-8")
            self.assertEqual(len(rust_agent_gate.check_non_test_escape_hatches(root, ["src/edge.rs"], {"src/edge.rs"})), 8)
        self.assertEqual(
            [(h["line"], h["pattern"]) for h in hits],
            [(6, "Relaxed SIMD (BIT_EXACT_GUARD)"), (7, ".unwrap()")],
        )

    def test_clippy_json_test_counts_and_freshness(self):
        manifest_dir = pathlib.Path("/repo/tools/kernel/rust")
        repo_root = pathlib.Path("/repo")
        clippy_out = "\n".join(
            [
                json.dumps(
                    {
                        "reason": "compiler-message",
                        "message": {
                            "level": "warning",
                            "code": {"code": "clippy::needless_return"},
                            "message": "unneeded `return`",
                            "spans": [{"file_name": "src/types.rs", "line_start": 42, "is_primary": True}],
                        },
                    },
                ),
                json.dumps(
                    {
                        "reason": "compiler-message",
                        "message": {"level": "warning", "message": "1 warning emitted", "spans": []},
                    },
                ),
            ],
        )
        errs, warns = rust_agent_gate.parse_clippy_json(clippy_out, manifest_dir, repo_root)
        self.assertEqual(errs, [])
        self.assertEqual(len(warns), 1)
        self.assertEqual(warns[0]["file"], "tools/kernel/rust/src/types.rs")

        self.assertEqual(rust_agent_gate.parse_test_counts("test result: ok. 0 passed; 0 failed;", "", False), (0, 0))
        self.assertEqual(rust_agent_gate.parse_test_counts("test result: ok. 6 passed; 0 failed;", "", False), (6, 0))
        self.assertEqual(rust_agent_gate.parse_test_counts("", "Summary [0.1s] 4 tests run: 4 passed, 0 failed", True), (4, 0))

        rustup_out = "stable-x86_64-unknown-linux-gnu - update available: 1.100.0 (abc 2026-11-09) -> 1.101.0 (def 2026-12-22)\n"
        self.assertEqual(rust_agent_gate.detect_newer_stable("rustc 1.101.0 (def 2026-12-22)", rustup_out)[0], False)
        self.assertEqual(rust_agent_gate.detect_newer_stable("rustc 1.100.0 (abc 2026-11-09)", rustup_out)[0], True)

    def test_bench_parser_and_regression_comparison(self):
        out = (
            "Kích thước: C=13243B vs Rust=13556B\n"
            "unpack (5 khối)          C=140.00ms | Rust=135.00ms | delta=-3.6%\n"
            "test hot_loop ... bench:       1,250 ns/iter (+/- 20)\n"
            "fft_1024                time:   [1.10 ms 1.20 ms 1.30 ms]"
        )
        m = rust_agent_gate.parse_bench_metrics(out)
        self.assertEqual(m["wasm_size_bytes"]["value"], 13556.0)
        self.assertEqual(m["unpack (5 khối)"]["value"], 135.0)
        self.assertAlmostEqual(m["hot_loop"]["value"], 0.00125)
        self.assertAlmostEqual(m["fft_1024"]["value"], 1.20)

        patched = {
            "unpack (5 khối)": {"value": 130.0, "unit": "ms"},
            "fft_1024": {"value": 1.35, "unit": "ms"},
        }
        rows, regs = rust_agent_gate.compare_bench_metrics(m, patched, max_regression_pct=5.0)
        self.assertEqual(len(rows), 2)
        self.assertEqual([r["metric"] for r in regs], ["fft_1024"])

    def test_detect_unsafe_modified_files_for_miri_required(self):
        safe_src = (
            "#![forbid(unsafe_code)]\n"
            "// cấm unsafe trong tầng lõi\n"
            "/* block /* unsafe */ comment */\n"
            'pub const TAG: &str = "unsafe";\n'
            'pub const RAW: &str = r#"unsafe"#;\n'
            "#[cfg(test)]\n"
            "mod tests {\n"
            "    fn ok() { let x = 1; let _ = unsafe { *(&raw const x) }; }\n"
            "}\n"
        )
        unsafe_src = "pub fn read_one(p: *const i32) -> i32 {\n    // SAFETY: valid\n    unsafe { *p }\n}\n"
        self.assertFalse(rust_agent_gate.has_non_test_unsafe(safe_src))
        self.assertTrue(rust_agent_gate.has_non_test_unsafe(unsafe_src))
        scratch = rust_agent_gate.resolve_scratch_root()
        with tempfile.TemporaryDirectory(prefix="gate-unsafe-", dir=scratch) as td:
            root = pathlib.Path(td)
            (root / "src").mkdir()
            (root / "tests").mkdir()
            (root / "src" / "types.rs").write_text(safe_src, encoding="utf-8")
            (root / "src" / "fold.rs").write_text(unsafe_src, encoding="utf-8")
            (root / "tests" / "ffi.rs").write_text(unsafe_src, encoding="utf-8")
            found = rust_agent_gate.detect_unsafe_modified_files(
                root,
                ["src/types.rs", "src/fold.rs", "tests/ffi.rs"],
            )
        self.assertEqual(found, ["src/fold.rs"])

    def test_agent_flag_and_compact_payload(self):
        parsed = rust_agent_gate.build_parser().parse_args(["phase3", "--agent"])
        self.assertTrue(parsed.agent)
        ok_out = rust_agent_gate.compact_agent_payload({"status": "PASS", "duration_ms": 95}, cmd="rust-phase3")
        self.assertEqual(ok_out, {"status": "ok", "cmd": "rust-phase3", "ms": 95})
        many = [{"file": f"src/f{i}.rs", "line": i + 1, "code": "clippy::all", "message": f"err {i}"} for i in range(8)]
        fail_out = rust_agent_gate.compact_agent_payload({"status": "FAIL", "clippy_errors": many}, cmd="rust-phase3")
        self.assertEqual(fail_out["status"], "fail")
        self.assertEqual(fail_out["total_errors"], 8)
        self.assertEqual(fail_out["shown"], 5)
        self.assertEqual(len(fail_out["issues"]), 5)


if __name__ == "__main__":
    unittest.main()
