"""Backups the controller makes of itself: once a day at [backup] hour, when
an administrator asks, laid out for 'tar -C / -xzf', the last [backup] keep
kept, none of a damaged database, a failure told once."""

import dataclasses
import json
import sqlite3
import tarfile
import time
from unittest import mock

from test_notify import NotifyBase

from cockpit_fleet import backups, health, integrity, paths, schedules  # noqa: F401  (commands)

HOUR = 3600


class BackupTest(NotifyBase):
    def setUp(self):
        super().setUp()
        self.etc = self.root / "etc"
        (self.etc / "secrets").mkdir(parents=True)
        (self.etc / "secrets" / "c-key.cred").write_text("ciphertext")
        (self.etc / "config.toml").write_text("[backup]\n")
        (self.root / "inventories" / "i1").mkdir(parents=True)
        (self.root / "inventories" / "i1" / "hosts.yml").write_text("all:\n")
        for patch in (mock.patch.object(paths, "SCHEDULER_LOCK", self.root / "scheduler.lock"),
                      mock.patch.object(paths, "SECRETS_DIR", self.etc / "secrets"),
                      mock.patch.object(backups, "_ETC", self.etc)):
            patch.start()
            self.addCleanup(patch.stop)
        # Local midnight of a day, so that [backup] hour falls where the test says.
        moment = time.localtime(self.clock)
        self.midnight = time.mktime((moment.tm_year, moment.tm_mon, moment.tm_mday + 1,
                                     0, 0, 0, 0, 0, -1))

    def tick(self, at):
        self.clock = at
        self.ok("scheduler.tick")

    def names(self):
        return [item["path"] for item in self.ok("backup.list")["files"]]

    def test_a_backup_puts_back_what_a_restore_needs_but_the_secrets(self):
        self.ok("inventory.create", {"name": "lab", "kind": "managed", "content": "all:\n"})
        made = self.ok("backup.now")
        self.assertTrue(made["ok"], made)
        with tarfile.open(paths.BACKUP_DIR / made["path"]) as tar:
            names = tar.getnames()
            database = tar.extractfile(str(paths.DATABASE).lstrip("/")).read()
        etc = str(self.etc).lstrip("/")
        self.assertIn(f"{etc}/config.toml", names)
        self.assertFalse(any(name.startswith(f"{etc}/secrets") for name in names), names)
        self.assertIn(str(self.root / "inventories" / "i1" / "hosts.yml").lstrip("/"), names)
        copy = self.root / "copy.db"
        copy.write_bytes(database)
        conn = sqlite3.connect(copy)
        self.assertEqual(conn.execute("SELECT name FROM inventories").fetchall(), [("lab",)])
        conn.close()
        self.assertEqual(oct((paths.BACKUP_DIR).stat().st_mode & 0o777), "0o700")
        self.assertEqual(list(paths.BACKUP_DIR.glob(".*")), [])
        audit = self.ok("audit.list", {"command": "backup.write"})["entries"]
        self.assertEqual(len(audit), 1)

    def test_one_a_day_at_its_hour_and_the_last_kept(self):
        self.config = dataclasses.replace(self.config, backup_hour=3, backup_keep=2)
        # The first comes at the first tick, not the next day.
        self.tick(self.midnight + 2 * HOUR)
        self.assertEqual(len(self.names()), 1)
        self.tick(self.midnight + 2 * HOUR + 1800)
        self.assertEqual(len(self.names()), 1)
        made = []
        for day in range(3):
            self.tick(self.midnight + day * 24 * HOUR + 3 * HOUR + 60)
            self.tick(self.midnight + day * 24 * HOUR + 5 * HOUR)
            made.append(backups.read_outcome()["path"])
        self.assertEqual(len(set(made)), 3)
        # The oldest went once the third was written.
        self.assertEqual(self.names(), made[1:])
        self.assertEqual(backups.read_outcome()["deleted"], made[:1])

    def test_keep_zero_makes_none(self):
        self.config = dataclasses.replace(self.config, backup_keep=0)
        self.tick(self.midnight + 4 * HOUR)
        self.assertEqual(self.names(), [])
        self.assertIsNone(backups.read_outcome())

    def test_a_damaged_database_is_not_backed_up_and_that_is_told_once(self):
        channel = self.channel()
        self.rule(channel, events=("backup_failed",))
        self.ok("backup.now")
        integrity._write({"checked_at": self.clock, "mode": "full", "sound": False,
                          "seconds": 0, "errors": ["x"], "told": True})
        failed = self.ok("backup.now")
        self.assertFalse(failed["ok"])
        self.assertIn("damaged", failed["error"])
        self.assertEqual(len(self.names()), 1)
        self.ok("backup.now")
        told = [n for n in self.notifications() if n["event"] == "backup_failed"]
        self.assertEqual(len(told), 1)
        self.assertFalse(self.ok("system.health", role="viewer")["database"]["backup"]["ok"])

    def test_a_failed_backup_is_tried_again_an_hour_later_not_at_each_tick(self):
        self.config = dataclasses.replace(self.config, backup_hour=3)
        paths.BACKUP_DIR.write_text("not a directory")
        self.tick(self.midnight + 3 * HOUR)
        self.assertFalse(backups.read_outcome()["ok"])
        first = backups.read_outcome()["at"]
        self.tick(self.midnight + 3 * HOUR + 1800)
        self.assertEqual(backups.read_outcome()["at"], first)
        self.tick(self.midnight + 4 * HOUR + 60)
        self.assertGreater(backups.read_outcome()["at"], first)

    def test_by_administrators_alone_and_by_name(self):
        made = self.ok("backup.now")
        self.assertEqual(self.code("backup.list", role="operator"), "forbidden")
        self.assertEqual(self.code("backup.now", role="operator"), "forbidden")
        ctx = self.ctx()
        answer = backups.backup_read(ctx, {"path": made["path"]})
        self.assertEqual(ctx.output.read(), (paths.BACKUP_DIR / made["path"]).read_bytes())
        ctx.output.close()
        self.assertEqual(answer["size"], made["bytes"])
        self.assertEqual(self.code("backup.read", {"path": "../fleet.db"}), "not_found")
        listing = self.ok("backup.list")
        self.assertEqual((listing["keep"], listing["hour"], listing["last"]["path"]),
                         (7, 3, made["path"]))
        self.assertEqual(json.loads(paths.BACKUP_STATE.read_text())["ok"], True)
