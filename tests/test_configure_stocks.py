import argparse
import unittest
from unittest.mock import Mock

from scripts.configure_device_stocks import FIELDS, configure, watchlist


class SettingsTests(unittest.TestCase):
    def setUp(self):
        self.bar = Mock(is_cloud=False)
        self.bar.status_firmware.return_value.version = "1.6.2"
        self.defaults = {k: v["default"] for k, v in FIELDS.items()}
        self.current = {**self.defaults, "rotation": 25, "watchlist": "^GSPC:SP500"}

    def test_watchlist(self):
        self.assertEqual(
            watchlist(" aapl, ^gspc:sp500, BRK-B, eurusd=x:eur "),
            "AAPL,^GSPC:SP500,BRK-B,EURUSD=X:EUR",
        )
        self.assertEqual(
            watchlist(self.defaults["watchlist"]), self.defaults["watchlist"]
        )
        for invalid in (
            "",
            "aapl,AAPL",
            "NVDA:",
            "MSFT:TOOLONG",
            "BAD?DATA",
            "A,,B",
            ",".join(str(i) for i in range(32)),
            ",".join(f"ABC{i}:LONG" for i in range(31)),
        ):
            with (
                self.subTest(invalid=invalid),
                self.assertRaises(argparse.ArgumentTypeError),
            ):
                watchlist(invalid)

    def test_partial_update_and_reset(self):
        for reset in (False, True):
            expected = self.defaults if reset else {**self.current, "animation": False}
            self.bar.api_request.side_effect = [
                {"version": 1, "values": self.current},
                {},
                {"version": 1, "values": expected},
            ]
            self.assertEqual(
                configure(self.bar, {} if reset else {"animation": False}, reset),
                expected,
            )
            write = self.bar.api_request.call_args_list[-2]
            self.assertEqual(write.args[0], "PUT")
            self.assertEqual(
                write.kwargs["json_payload"], {"version": 1, "values": expected}
            )

    def test_noop_and_unknown_versions_never_write(self):
        self.bar.api_request.return_value = {"version": 1, "values": self.current}
        self.assertEqual(configure(self.bar, {"rotation": 25}), self.current)
        self.bar.api_request.return_value = {"version": 2, "values": self.current}
        with self.assertRaises(RuntimeError):
            configure(self.bar, {"rotation": 40})
        self.assertEqual(
            [c.args[0] for c in self.bar.api_request.call_args_list], ["GET", "GET"]
        )

    def test_readback_required(self):
        self.bar.api_request.return_value = {"version": 1, "values": self.current}
        with self.assertRaisesRegex(RuntimeError, "readback"):
            configure(self.bar, {"rotation": 40})
