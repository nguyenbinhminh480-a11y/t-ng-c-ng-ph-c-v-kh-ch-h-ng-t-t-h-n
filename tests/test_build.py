"""Điểm vào kiểm thử Python gom 5 tệp chuyên đề trong tests/py/ (tương thích 100% unittest CLI)."""
from __future__ import annotations

import pathlib
import sys

ROOT = str(pathlib.Path(__file__).resolve().parent.parent)
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from tests.py.common import hush, make_zip, random_candles
from tests.py.test_archive_verify import ArchiveAndApi, VerifyChecks
from tests.py.test_assets_update import Assets, UnitsAndUpdate
from tests.py.test_codec import Codec, Resample
from tests.py.test_conformance import ConformanceVectorsTest
from tests.py.test_diff_polyglot import DiffPolyglotTest
from tests.py.test_fetch_tooling import FetchHardening, ToolingSecurityHardening
from tests.py.test_rust_gate import TestRustAgentGate

__all__ = [
    "ArchiveAndApi",
    "Assets",
    "Codec",
    "ConformanceVectorsTest",
    "DiffPolyglotTest",
    "FetchHardening",
    "Resample",
    "TestRustAgentGate",
    "ToolingSecurityHardening",
    "UnitsAndUpdate",
    "VerifyChecks",
    "hush",
    "make_zip",
    "random_candles",
]
