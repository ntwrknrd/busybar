import importlib.util
import struct
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "stock_reveal", ROOT / "scripts/build_stock_reveal.py"
)
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class StockRevealTests(unittest.TestCase):
    def test_asset_decodes_to_progressively_transparent_chart_columns(self):
        data = builder.build_reveal()
        self.assertEqual(
            data,
            (ROOT / "device-apps/app.ntwrknrd.stocks/scripts/reveal.anim").read_bytes(),
        )
        header = struct.unpack("<8sBBBBHHBxIIII", data[:34])
        self.assertEqual(header[:8], (b"bicycle1", 0, 44, 16, 2, 0, 160, 24))
        self.assertEqual(header[10:], (1, 23))
        offset = 34 + header[8]
        self.assertEqual(
            struct.unpack("<III8s", data[34:offset]), (0, 22, offset, b"default\0")
        )
        self.assertEqual(header[9], len(data) - offset)
        for visible in range(0, 45, 2):
            encoding, mask_bits, size = struct.unpack("<BHH", data[offset : offset + 5])
            self.assertEqual((encoding, mask_bits), (0x11, 0))
            offset += 5
            encoded = data[offset : offset + size]
            pixels = []
            for i in range(0, len(encoded), 5):
                count = encoded[i]
                self.assertTrue(0 < count < 128)
                pixels.extend([tuple(encoded[i + 1 : i + 5])] * count)
            self.assertEqual(len(pixels), 44 * 16)
            for y in range(16):
                self.assertEqual(
                    pixels[y * 44 : (y + 1) * 44],
                    [(0, 0, 0, 0)] * visible + [(0, 0, 0, 255)] * (44 - visible),
                )
            offset += size
        self.assertEqual(offset, len(data))
