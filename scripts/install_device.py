"""Install a bundled JavaScript app, preserving unrecognized device files."""

from hashlib import sha256
from pathlib import Path

from busylib.exceptions import BusyBarAPIError

from busybar.device import resolve

ASSETS = {
    "weather": (),
    "stocks": ("reveal.anim",),
    "repro": ("reveal24.anim", "reveal6.anim"),
}
ROOT = Path(__file__).resolve().parents[1] / "device-apps"

# Only replace exact files from known releases.
STOCKS_070 = {
    "stocks/main.js": "e8f7696e4d6b5be6ef449362b876fc6fcaa321fc0c7d02d1305e6f5f5c813f39",
    "stocks/manifest.json": "a75cb405a177ae81e01040ce73c1e483f5c05fe569484f536262bc773a0880a9",
    "stocks/settings.json": "d2e12974541d162de1b0ce4d32062c0c6673cddb1abd9aa53a7e14f91c8312b9",
}
STOCKS_060 = {
    "stocks/main.js": "8f6820d2c82af263f47c6210ec24aa5d4e646db21b112a99f845934a1de2fc85",
    "stocks/manifest.json": "df625499c7413ee1cb458359ee80dff3edfed9bd470927ac23934c0a3d6ad88a",
}
STOCKS_050 = {
    "stocks/main.js": "142fcdecddb662e1eb414ef41e7e97695d1025c9d56219cc834b8a792bc2030a",
    "stocks/manifest.json": "cf85f927d47dd9cc9f70241cd9158e278a79a6da7ce6e9ae7935b99223f7c35c",
}
STOCKS_040 = {
    "stocks/main.js": "eeec3322d038918c888a6234f06d096544376628c01c5ce8f0e07b9df5ef2dda",
    "stocks/manifest.json": "5597da39c2460a9099292f19c37daa28d3726eff2996dc83289a3cdbefe6ae01",
}
STOCKS_036 = {
    "stocks/main.js": "7316c45137dabf11e1c7b7caf98e8d62851a13337bb03dffc26257ebc5281699",
    "stocks/manifest.json": "838e8d0bf5172e32b65842b118c87c60c9017564077653c8f4e1cb47419b96c1",
}
LEGACY = {
    "stocks/reveal.anim": "bdfa65789e588ebbff8157182d6fedf6d667ff97f97c44bf410797a338479cd9",
    "repro/reveal24.anim": "bdfa65789e588ebbff8157182d6fedf6d667ff97f97c44bf410797a338479cd9",
    "repro/reveal6.anim": "d5006fff6b25ddff69e1f68b5d2fecaaec58770289f76901b708ba6ae76d3c97",
    "stocks/manifest.json": "269d61c18a7d55c3528bfb1ea75a649a3655c46f26944ae6368d4183764e3c71",
    "stocks/main.js": "6c6a9dcaf9fc93af15771a153b649c15811b4e9b1f0bb5073a2ae7c652a83ae8",
    "weather/manifest.json": "98fdd52d1bb21c0db3b31b5f072f85ddf3d323fc205bdcedf6a18c00b864fbbb",
    "weather/main.js": "d37e946df6420f673b185582807c8d3d0502f7ca417b1a318d30bfaff95f7708",
    "repro/manifest.json": "6da0ec48a13b86e4844dde2f61bdb61605b4da146df4c6594c532ec0f4217be3",
}


def install(name: str) -> None:
    app_id = f"app.ntwrknrd.{name}"
    root = ROOT / app_id
    files = [
        "scripts/main.js",
        *(f"scripts/{asset}" for asset in ASSETS[name]),
        "appmeta/manifest.json",
    ]
    remote = f"/ext/user_assets/{app_id}"
    if name == "stocks":
        files.insert(-1, "appmeta/settings.json")
    bar, route = resolve()
    try:
        if bar.is_cloud:
            raise RuntimeError("Installation requires a local USB or Wi-Fi connection")
        version = bar.status_firmware().version
        if version != "1.6.2":
            raise RuntimeError(f"Installer supports only firmware 1.6.2, got {version}")

        exists = any(
            e.name == app_id for e in bar.storage_list("/ext/user_assets").list
        )
        pending = {}
        for path in files:
            source = root / path
            target = f"{remote}/{path}"
            data = source.read_bytes()
            if exists and path == "appmeta/settings.json":
                metadata = bar.storage_list(f"{remote}/appmeta").list
                if not any(entry.name == "settings.json" for entry in metadata):
                    pending[target] = data
                    continue
            if exists:
                old = bar.storage_read(target)
                if old == data:
                    continue
                key = f"{name}/{source.name}"
                digest = sha256(old).hexdigest()
                if digest not in (
                    LEGACY.get(key),
                    STOCKS_036.get(key),
                    STOCKS_040.get(key),
                    STOCKS_050.get(key),
                    STOCKS_060.get(key),
                    STOCKS_070.get(key),
                ):
                    raise RuntimeError(
                        f"Unknown file at {target}, preserve it before updating"
                    )
            pending[target] = data

        if pending and exists:
            try:
                running = bar.api_request("GET", "/api/apps/running")
            except BusyBarAPIError as exc:
                if exc.status_code != 404:
                    raise
            else:
                if running["app_id"] == app_id:
                    raise RuntimeError(f"Stop {app_id} before updating")
        if not exists:
            for path in (remote, f"{remote}/appmeta", f"{remote}/scripts"):
                bar.storage_mkdir(path)
        for target, data in pending.items():
            bar.storage_write(target, data)
            if bar.storage_read(target) != data:
                raise RuntimeError(f"Upload verification failed: {target}")
        apps = bar.api_request("GET", "/api/apps/list")["apps"]
        if not any(app["id"] == app_id for app in apps):
            raise RuntimeError(f"Firmware did not register {app_id}")
        print(
            f"Verified {app_id} via {route.name} on {version}, {len(pending)} files written."
        )
    finally:
        bar.close()
