"""Runner Python mỏng đối chiếu chéo cùng bộ Golden Vectors tại tests/conformance/ với JavaScript."""
from __future__ import annotations

import hashlib
import hmac
import json
import pathlib
import unittest

import codec
import numpy as np

CONF_DIR = pathlib.Path(__file__).resolve().parent.parent / "conformance"


def _hkdf_sha256(ikm: bytes, salt: bytes, info: bytes, length: int) -> bytes:
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    out = bytearray()
    block = b""
    counter = 1
    while len(out) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha256).digest()
        out.extend(block)
        counter += 1
    return bytes(out[:length])


class ConformanceVectorsTest(unittest.TestCase):
    def test_auth_pbkdf2_hkdf_vectors_cross_language_parity(self) -> None:
        vec = json.loads((CONF_DIR / "auth-vectors.json").read_text(encoding="utf-8"))
        for item in vec["pbkdf2_hkdf_vectors"]:
            salt_hex = item["salt_hex"].strip().lower()
            pbkdf2_salt = f"minhno1:auth:v1:{salt_hex}:{item['username']}".encode()
            master = hashlib.pbkdf2_hmac("sha256", item["password"].encode(), pbkdf2_salt, item["iterations"], dklen=32)
            verifier = _hkdf_sha256(master, b"minhno1:verify:v1", salt_hex.encode(), 32).hex()
            self.assertEqual(verifier, item["expected_verifier_hex"])

    def test_codec_vectors_cross_language_parity(self) -> None:
        vec = json.loads((CONF_DIR / "codec-vectors.json").read_text(encoding="utf-8"))
        for blk in vec["blocks"]:
            ohlc = np.array(blk["ohlc"], dtype=np.int64)
            idle = np.array(blk["idle"], dtype=np.bool_)
            encoded = codec.encode(ohlc, idle)
            self.assertEqual(encoded.hex(), blk["encoded_hex"])
            dec_ohlc, dec_idle = codec.decode(bytes.fromhex(blk["encoded_hex"]))
            self.assertEqual(dec_ohlc.tolist(), blk["ohlc"])
            self.assertEqual([int(x) for x in dec_idle.tolist()], blk["idle"])
