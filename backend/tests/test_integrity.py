"""The integrity of the database: a quick check once a day at the tick, a full
one when an administrator asks, the outcome kept in a file, shown in the
system's health and on the overview, a damaged database told once."""

import json
import sqlite3
from unittest import mock

from test_notify import NotifyBase

from cockpit_fleet import health, integrity, overview, paths, schedules  # noqa: F401  (commands)

DAY = integrity.DAY


class IntegrityTest(NotifyBase):
    def setUp(self):
        super().setUp()
        patch = mock.patch.object(paths, "SCHEDULER_LOCK", self.root / "scheduler.lock")
        patch.start()
        self.addCleanup(patch.stop)

    def damage(self):
        """Zeros over the first page of an index nothing here writes: the audit
        record of a command would fail on a damaged index of its own."""
        path = self.root / "fleet.db"
        conn = sqlite3.connect(path)
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        page = conn.execute("SELECT rootpage FROM sqlite_master WHERE type = 'index'"
                            " AND name = 'state_changes_ts'").fetchone()[0]
        size = conn.execute("PRAGMA page_size").fetchone()[0]
        conn.close()
        with open(path, "r+b") as file:
            file.seek((page - 1) * size)
            file.write(bytes(size))

    def tick(self, at):
        self.clock = at
        self.ok("scheduler.tick")

    def test_the_tick_checks_once_a_day_and_keeps_the_outcome(self):
        self.tick(self.clock)
        first = json.loads(paths.INTEGRITY_FILE.read_text())
        self.assertEqual((first["mode"], first["sound"], first["errors"], first["checked_at"]),
                         ("quick", True, [], self.clock))
        self.tick(self.clock + DAY - 60)
        self.assertEqual(integrity.read()["checked_at"], first["checked_at"])
        self.tick(self.clock + 120)
        self.assertEqual(integrity.read()["checked_at"], self.clock)
        kept = self.ok("system.health", role="viewer")["database"]["integrity"]
        self.assertEqual((kept["mode"], kept["sound"]), ("quick", True))
        self.assertEqual(self.ok("overview.get", role="viewer")["controller"]["damaged"], 0)

    def test_an_administrator_asks_for_a_full_check(self):
        outcome = self.ok("system.integrity")
        self.assertEqual((outcome["mode"], outcome["sound"]), ("full", True))
        self.assertEqual(self.code("system.integrity", role="operator"), "forbidden")
        audit = self.ok("audit.list", {"command": "system.integrity"})["entries"]
        self.assertEqual(sorted(record["outcome"] for record in audit), ["denied", "ok"])

    def test_a_damaged_database_is_shown_and_told_once(self):
        channel = self.channel()
        self.rule(channel, events=("damaged",))
        self.damage()
        outcome = self.ok("system.integrity")
        self.assertFalse(outcome["sound"])
        self.assertTrue(outcome["errors"] and len(outcome["errors"]) <= integrity.LINES)
        self.assertFalse(any(line.startswith("***") for line in outcome["errors"]), outcome)
        self.assertFalse(self.ok("system.health", role="viewer")["database"]["integrity"]["sound"])
        told = [n for n in self.notifications() if n["event"] == "damaged"]
        self.assertEqual(len(told), 1)
        # Found damaged again: not told again.
        self.ok("system.integrity")
        self.assertEqual(len([n for n in self.notifications() if n["event"] == "damaged"]), 1)

    def test_a_damaged_database_is_checked_again_within_the_hour(self):
        integrity._write({"checked_at": self.clock, "mode": "full", "sound": False,
                          "seconds": 0, "errors": ["x"], "told": True})
        self.tick(self.clock + 1800)
        self.assertEqual(integrity.read()["mode"], "full")
        self.tick(self.clock + 1801)
        self.assertEqual((integrity.read()["mode"], integrity.read()["sound"]), ("quick", True))

    def test_told_again_only_after_a_sound_check_between(self):
        integrity._write({"checked_at": self.clock, "mode": "quick", "sound": False,
                          "seconds": 0, "errors": ["x"], "told": True})
        # The overview reads the same file (it reads state changes, there damaged).
        self.assertEqual(self.ok("overview.get", role="viewer")["controller"]["damaged"], 1)
        self.assertTrue(self.ok("system.integrity")["sound"])
        self.assertFalse(integrity.read()["told"])

    def test_the_event_is_for_everything_only(self):
        channel = self.channel()
        inventory = self.ok("inventory.create", {"name": "lab", "kind": "managed",
                                                 "content": "all:\n"})
        base = {"name": "r", "channel_id": channel["id"], "events": ["damaged"]}
        self.assertEqual(self.code("rule.create", {**base, "scope": "inventory",
                                                   "scope_id": inventory["id"]}), "bad_request")
        self.assertEqual(self.ok("rule.create", base)["events"], ["damaged"])
        self.assertEqual(self.ok("channel.list", role="viewer")["database_events"], ["damaged", "backup_failed"])
