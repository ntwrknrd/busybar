"""Read or update Stocks preferences on a serial-verified local BUSY Bar."""

import argparse
import json
import re
from pathlib import Path

from busybar.device import resolve

APP_ID = "app.ntwrknrd.stocks"
SCHEMA = json.loads(
    (
        Path(__file__).resolve().parents[1]
        / "device-apps"
        / APP_ID
        / "appmeta/settings.json"
    ).read_text()
)
FIELDS = SCHEMA["fields"]
ENDPOINT = "/api/apps/settings"


def watchlist(text: str) -> str:
    entries = {}
    for entry in text.split(","):
        symbol, sep, alias = entry.strip().upper().partition(":")
        symbol = symbol.strip()
        label = alias.strip() if sep else symbol
        if not re.fullmatch(r"[A-Z0-9^][A-Z0-9.=^-]{0,19}", symbol):
            raise argparse.ArgumentTypeError(f"Invalid symbol {symbol!r}")
        if not re.fullmatch(r"[A-Z0-9.=^ -]{1,6}", label):
            raise argparse.ArgumentTypeError(
                f"Use a 1-6 character display alias for {symbol}, e.g. {symbol}:ABC"
            )
        if symbol in entries:
            raise argparse.ArgumentTypeError(f"Duplicate symbol {symbol}")
        entries[symbol] = symbol + (":" + label if sep else "")
    result = ",".join(entries.values())
    if len(entries) > 31 or len(result) > FIELDS["watchlist"]["max_length"]:
        raise argparse.ArgumentTypeError("Use at most 31 symbols and 255 characters")
    return result


def configure(bar, changes, reset=False):
    if bar.is_cloud or bar.status_firmware().version != "1.6.2":
        raise RuntimeError("Use a local connection to firmware 1.6.2")
    params = {"app_id": APP_ID}

    def read():
        doc = bar.api_request("GET", ENDPOINT, params=params)
        if doc["version"] != SCHEMA["version"] or set(doc["values"]) != set(FIELDS):
            raise RuntimeError("Stocks settings schema mismatch")
        return doc

    doc = read()
    values = (
        {k: v["default"] for k, v in FIELDS.items()}
        if reset
        else {**doc["values"], **changes}
    )
    if values != doc["values"]:
        bar.api_request(
            "PUT",
            ENDPOINT,
            params=params,
            json_payload={"version": doc["version"], "values": values},
        )
        if read()["values"] != values:
            raise RuntimeError("Stocks settings readback failed")
    return values


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, argument_default=argparse.SUPPRESS
    )
    parser.add_argument(
        "--watchlist",
        type=watchlist,
        help="Comma-separated symbols with optional aliases, e.g. AAPL,^GSPC:SP500",
    )
    for name, unit in (("rotation", "seconds"), ("refresh", "minutes")):
        field = FIELDS[name]
        low, high = field["min"], field["max"]
        parser.add_argument(
            "--" + name,
            type=int,
            choices=range(low, high + 1),
            metavar=f"{low}-{high}",
            help=unit,
        )
    for name in ("change", "front", "rear"):
        parser.add_argument(
            "--" + name, choices=[opt["value"] for opt in FIELDS[name]["options"]]
        )
    parser.add_argument("--animation", action=argparse.BooleanOptionalAction)
    parser.add_argument(
        "--reset", action="store_true", help="Restore all bundled defaults"
    )
    changes = vars(parser.parse_args())
    reset = changes.pop("reset", False)
    if reset and changes:
        parser.error("--reset cannot be combined with setting changes")
    bar, _ = resolve()
    try:
        print(json.dumps(configure(bar, changes, reset), indent=2))
    finally:
        bar.close()


if __name__ == "__main__":
    main()
