"""A VACUUM an administrator asks for: every free page given back, the
database incremental from then on, not while the scheduler works, not
without room on the disk."""

import fcntl
import os
from collections import namedtuple
from unittest import mock

from test_phase2 import Base

from cockpit_fleet import health, maintenance, paths  # noqa: F401  (system.health)

Disk = namedtuple("Disk", "f_bavail f_frsize")


class VacuumTest(Base):
    def setUp(self):
        super().setUp()
        patch = mock.patch.object(paths, "SCHEDULER_LOCK", self.root / "scheduler.lock")
        patch.start()
        self.addCleanup(patch.stop)

    def fill_and_empty(self):
        """A database of a few MB, most of it then deleted, and not
        incremental, as one made before auto_vacuum was set."""
        ctx = self.ctx()
        ctx.conn.execute("PRAGMA auto_vacuum = NONE")
        ctx.conn.execute("VACUUM")
        ctx.conn.executemany("INSERT INTO audit (ts, uid, user, role, command, params, outcome)"
                             " VALUES (0, 0, 'x', 'admin', 'run.start', ?, 'ok')",
                             [("p" * 2000,)] * 3000)
        ctx.conn.execute("DELETE FROM audit WHERE user = 'x'")
        return ctx.conn.execute("PRAGMA auto_vacuum").fetchone()[0]

    def test_free_pages_are_given_back_and_the_database_made_incremental(self):
        self.assertEqual(self.fill_and_empty(), 0)
        done = self.ok("system.vacuum")
        self.assertLess(done["after"], done["before"] // 2, done)
        database = self.ok("system.health", role="viewer")["database"]
        self.assertTrue(database["incremental"])
        self.assertEqual(database["free_bytes"], 0)
        self.assertEqual([entry["outcome"] for entry in
                          self.ok("audit.list", {"command": "system.vacuum"})["entries"]], ["ok"])

    def test_not_for_operators(self):
        self.assertEqual(self.code("system.vacuum", role="operator"), "forbidden")

    def test_not_while_the_scheduler_works(self):
        descriptor = os.open(paths.SCHEDULER_LOCK, os.O_RDWR | os.O_CREAT, 0o600)
        self.addCleanup(os.close, descriptor)
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        self.assertEqual(self.code("system.vacuum"), "conflict")

    def test_not_without_room_on_the_disk(self):
        with mock.patch.object(maintenance.os, "statvfs", lambda path: Disk(10, 4096)):
            answer = self.call("system.vacuum")
        self.assertEqual(answer["error"]["code"], "unavailable")
        self.assertIn("MB must be free", answer["error"]["message"])
