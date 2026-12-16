import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from scripts import install_device as installer

APP_ID = "app.ntwrknrd.stocks"
REMOTE = f"/ext/user_assets/{APP_ID}"


class InstallTests(unittest.TestCase):
    def bar(self, *, version="1.6.2", cloud=False):
        bar = Mock(is_cloud=cloud)
        bar.status_firmware.return_value = SimpleNamespace(version=version)
        return bar

    def run_install(self, bar, name="stocks"):
        with patch.object(
            installer, "resolve", return_value=(bar, SimpleNamespace(name="test"))
        ):
            installer.install(name)

    def test_rejects_unsupported_firmware_before_writing(self):
        bar = self.bar(version="1.2.4")
        with self.assertRaisesRegex(RuntimeError, "only firmware 1.6.2"):
            self.run_install(bar)
        bar.storage_write.assert_not_called()
        bar.close.assert_called_once()

    def test_rejects_cloud_before_writing(self):
        bar = self.bar(cloud=True)
        with self.assertRaisesRegex(RuntimeError, "local"):
            self.run_install(bar)
        bar.storage_write.assert_not_called()

    def test_preserves_existing_different_app(self):
        bar = self.bar()
        bar.storage_list.return_value = SimpleNamespace(
            list=[SimpleNamespace(name=APP_ID)]
        )
        bar.storage_read.return_value = b"someone else's app"
        with self.assertRaisesRegex(RuntimeError, "preserve it"):
            self.run_install(bar)
        bar.storage_write.assert_not_called()
        bar.storage_mkdir.assert_not_called()

    def test_upload_readback_failure_does_not_publish_manifest(self):
        bar = self.bar()
        bar.storage_list.return_value = SimpleNamespace(list=[])
        bar.storage_read.return_value = b"truncated"
        with self.assertRaisesRegex(RuntimeError, "verification failed"):
            self.run_install(bar)
        targets = [call.args[0] for call in bar.storage_write.call_args_list]
        self.assertEqual(targets, [f"{REMOTE}/scripts/main.js"])

    def test_install_and_repeat_all_apps(self):
        for name in ("stocks", "weather", "repro"):
            with self.subTest(name=name):
                bar = self.bar()
                files = {}
                app_id = f"app.ntwrknrd.{name}"
                bar.storage_list.return_value = SimpleNamespace(list=[])
                bar.storage_write.side_effect = files.__setitem__
                bar.storage_read.side_effect = files.__getitem__
                bar.api_request.return_value = {"apps": [{"id": app_id}]}
                self.run_install(bar, name)
                manifest = files[next(reversed(files))]
                self.assertEqual(json.loads(manifest)["api_version"], "27.9.0")
                root = installer.ROOT / app_id
                self.assertEqual(
                    files,
                    {
                        f"/ext/user_assets/{app_id}/{p.relative_to(root)}": p.read_bytes()
                        for p in root.glob("*/*")
                        if p.is_file()
                    },
                )
                bar.storage_list.return_value.list.extend(
                    [
                        SimpleNamespace(name=app_id),
                        SimpleNamespace(name="settings.json"),
                    ]
                )
                bar.storage_write.reset_mock()
                self.run_install(bar, name)
                bar.storage_write.assert_not_called()

    def test_preflight_before_updating_running_app(self):
        bar = self.bar()
        bar.storage_list.return_value = SimpleNamespace(
            list=[SimpleNamespace(name=APP_ID)]
        )
        root = installer.ROOT / APP_ID
        bar.api_request.return_value = {"app_id": APP_ID}
        with patch.dict(
            installer.LEGACY, {"stocks/main.js": installer.sha256(b"old").hexdigest()}
        ):
            bar.storage_read.side_effect = [
                b"old",
                (root / "scripts/reveal.anim").read_bytes(),
                (root / "appmeta/manifest.json").read_bytes(),
            ]
            with self.assertRaisesRegex(RuntimeError, "Stop"):
                self.run_install(bar)
        bar.storage_write.assert_not_called()

    def test_upgrade_only_known_files_and_publish_manifest_last(self):
        bar = self.bar()
        bar.storage_list.return_value = SimpleNamespace(
            list=[SimpleNamespace(name=APP_ID)]
        )
        bar.api_request.side_effect = [
            {"app_id": "app.busy.clock"},
            {"apps": [{"id": APP_ID}]},
        ]
        files = {
            f"{REMOTE}/scripts/main.js": b"old",
            f"{REMOTE}/appmeta/manifest.json": b"legacy",
            f"{REMOTE}/scripts/reveal.anim": (
                installer.ROOT / APP_ID / "scripts/reveal.anim"
            ).read_bytes(),
        }
        bar.storage_read.side_effect = files.__getitem__
        bar.storage_write.side_effect = files.__setitem__
        with patch.dict(
            installer.LEGACY,
            {
                "stocks/main.js": installer.sha256(b"old").hexdigest(),
                "stocks/manifest.json": installer.sha256(b"legacy").hexdigest(),
            },
        ):
            self.run_install(bar)
        self.assertEqual(
            [call.args[0] for call in bar.storage_write.call_args_list],
            [
                f"{REMOTE}/scripts/main.js",
                f"{REMOTE}/appmeta/settings.json",
                f"{REMOTE}/appmeta/manifest.json",
            ],
        )
        bar.storage_mkdir.assert_not_called()

    def test_upgrade_recognizes_previous_stocks_settings(self):
        bar = self.bar()
        bar.storage_list.return_value = SimpleNamespace(
            list=[SimpleNamespace(name=APP_ID), SimpleNamespace(name="settings.json")]
        )
        root = installer.ROOT / APP_ID
        schema = json.loads((root / "appmeta/settings.json").read_text())
        del schema["fields"]["front"], schema["fields"]["rear"]
        files = {
            f"{REMOTE}/{p.relative_to(root)}": p.read_bytes()
            for p in root.glob("*/*")
            if p.is_file()
        }
        target = f"{REMOTE}/appmeta/settings.json"
        files[target] = (json.dumps(schema, indent=2) + "\n").encode()
        bar.storage_read.side_effect = files.__getitem__
        bar.storage_write.side_effect = files.__setitem__
        bar.api_request.side_effect = [
            {"app_id": "app.busy.clock"},
            {"apps": [{"id": APP_ID}]},
        ]
        self.run_install(bar)
        bar.storage_write.assert_called_once_with(
            target, (root / "appmeta/settings.json").read_bytes()
        )

    def test_unknown_settings_schema_prevents_any_upgrade_writes(self):
        bar = self.bar()
        bar.storage_list.return_value = SimpleNamespace(
            list=[SimpleNamespace(name=APP_ID), SimpleNamespace(name="settings.json")]
        )
        root = installer.ROOT / APP_ID
        bar.storage_read.side_effect = [
            b"old",
            (root / "scripts/reveal.anim").read_bytes(),
            b"custom schema",
        ]
        with (
            patch.dict(
                installer.LEGACY,
                {"stocks/main.js": installer.sha256(b"old").hexdigest()},
            ),
            self.assertRaisesRegex(RuntimeError, "settings.json"),
        ):
            self.run_install(bar)
        bar.storage_write.assert_not_called()
