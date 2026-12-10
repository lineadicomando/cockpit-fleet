import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from cockpit_fleet import db
from cockpit_fleet.errors import Unavailable


class DatabaseTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "fleet.db"

    def tearDown(self):
        self.tmp.cleanup()

    def opened(self, conn: sqlite3.Connection) -> sqlite3.Connection:
        self.addCleanup(conn.close)
        return conn

    def test_new_database_is_migrated_to_the_latest_schema(self):
        conn = self.opened(db.connect(self.path))
        self.assertEqual(db.schema_version(conn), len(db.MIGRATIONS))
        self.assertEqual(conn.execute("PRAGMA journal_mode").fetchone()[0], "wal")
        self.assertEqual(conn.execute("PRAGMA foreign_keys").fetchone()[0], 1)
        conn.execute("SELECT id, ts, user, command, outcome FROM audit")

    def test_reopening_does_not_migrate_again(self):
        db.connect(self.path).close()
        conn = self.opened(db.connect(self.path))
        self.assertEqual(db.schema_version(conn), len(db.MIGRATIONS))

    def test_opening_does_not_wait_for_a_writer(self):
        db.connect(self.path).close()
        writer = self.opened(sqlite3.connect(self.path, isolation_level=None))
        writer.execute("BEGIN IMMEDIATE")
        with mock.patch.object(db, "BUSY_TIMEOUT", 0.2):
            conn = self.opened(db.connect(self.path))
        self.assertEqual(conn.execute("SELECT count(*) FROM audit").fetchone()[0], 0)
        self.assertEqual(conn.execute("PRAGMA foreign_keys").fetchone()[0], 1)

    def test_a_lock_is_waited_for_on_a_busy_disk(self):
        conn = self.opened(db.connect(self.path))
        self.assertEqual(conn.execute("PRAGMA busy_timeout").fetchone()[0], 30000)

    def test_later_migrations_apply_on_top_of_existing_data(self):
        conn = self.opened(db.connect(self.path))
        conn.execute("INSERT INTO audit (ts, uid, user, command, params, outcome)"
                     " VALUES (1, 1, 'u', 'c', '{}', 'ok')")
        conn.close()
        extra = [*db.MIGRATIONS, ["CREATE TABLE later (x INTEGER)"]]
        with mock.patch.object(db, "MIGRATIONS", extra):
            conn = self.opened(db.connect(self.path))
            self.assertEqual(db.schema_version(conn), len(extra))
            conn.execute("SELECT x FROM later")
            self.assertEqual(conn.execute("SELECT count(*) FROM audit").fetchone()[0], 1)

    def test_files_downloaded_before_keep_their_url_as_source(self):
        with mock.patch.object(db, "MIGRATIONS", db.MIGRATIONS[:26]):
            conn = db.connect(self.path)
        for path, origin, source in (("a.iso", "url", "https://example.org/a.iso"),
                                     ("b.msi", "upload", "b.msi")):
            conn.execute("INSERT INTO store_files (path, size, mtime_ns, inode, origin, source,"
                         " updated_by, updated_at) VALUES (?, 1, 1, 1, ?, ?, 'anna', 5)",
                         (path, origin, source))
        conn.close()
        conn = self.opened(db.connect(self.path))
        rows = conn.execute("SELECT path, url, every, checked_at, updated_by FROM store_sources"
                            ).fetchall()
        self.assertEqual([tuple(row) for row in rows],
                         [("a.iso", "https://example.org/a.iso", "never", 5, "anna")])

    def test_needs_approval_becomes_a_mode(self):
        with mock.patch.object(db, "MIGRATIONS", db.MIGRATIONS[:23]):
            conn = db.connect(self.path)
        conn.execute("PRAGMA foreign_keys = OFF")
        for name, needs in (("asks", 1), ("free", 0)):
            conn.execute("INSERT INTO templates (id, name, project_id, playbook, inventory_id,"
                         " created_at, updated_at, needs_approval)"
                         " VALUES (?, ?, 'p', 'site.yml', 'i', 0, 0, ?)", (name, name, needs))
        steps = [{"id": "a", "template_id": "free", "needs_approval": True},
                 {"id": "b", "template_id": "free", "needs_approval": False},
                 {"id": "c", "template_id": "asks"}]
        conn.execute("INSERT INTO workflows (id, name, nodes, created_at, updated_at)"
                     " VALUES ('w', 'w', ?, 0, 0)", (json.dumps(steps),))
        conn.execute("INSERT INTO workflows (id, name, created_at, updated_at)"
                     " VALUES ('empty', 'empty', 0, 0)")
        conn.execute("INSERT INTO approvals (run_id, requested_by, requested_at, expires_at)"
                     " VALUES ('r', 'anna', 0, 1)")
        conn.commit()
        conn.close()
        conn = self.opened(db.connect(self.path))
        self.assertEqual(dict(conn.execute("SELECT id, approval FROM templates").fetchall()),
                         {"asks": "other", "free": "none"})
        nodes = json.loads(conn.execute("SELECT nodes FROM workflows WHERE id = 'w'")
                           .fetchone()[0])
        self.assertEqual([(node["id"], node["approval"], "needs_approval" in node)
                          for node in nodes],
                         [("a", "other", False), ("b", "none", False), ("c", "none", False)])
        self.assertEqual(nodes[0]["template_id"], "free")
        self.assertEqual(conn.execute("SELECT nodes FROM workflows WHERE id = 'empty'")
                         .fetchone()[0], "[]")
        self.assertEqual(conn.execute("SELECT mode FROM approvals").fetchone()[0], "other")

    def test_the_runs_before_warnings_count_what_they_let_pass(self):
        with mock.patch.object(db, "MIGRATIONS", db.MIGRATIONS[:47]):
            conn = db.connect(self.path)
        conn.execute("PRAGMA foreign_keys = OFF")
        hosts = {"a.lab": {"ok": 2, "rescued": 1}, "b": {"ok": 1, "ignored": 3},
                 'c "x"': {"ok": 1, "rescued": 1, "ignored": 1}, "d": {"ok": 4}, "e": [1]}
        runs = (
            ("playbook", "successful", json.dumps(hosts), None, ""),
            ("clean", "successful", json.dumps({"d": {"ok": 1}}), None, ""),
            ("failed", "failed", json.dumps(hosts), None, ""),
            ("adhoc", "successful", json.dumps(hosts), None, ""),
            ("broken", "successful", "not json", None, ""),
            ("list", "successful", "[1]", None, ""),
            ("step1", "successful", json.dumps(hosts), "wf", "one"),
            ("step2", "successful", json.dumps(hosts), "wf", "two"),
            ("step3", "successful", "{}", "wf", "three"),
            ("wf", "successful", "{}", None, ""),
            ("wf-clean", "successful", "{}", None, ""),
        )
        for run_id, status, stats, parent, node in runs:
            kind = ("adhoc" if run_id == "adhoc" else
                    "workflow" if run_id.startswith("wf") else "playbook")
            conn.execute("INSERT INTO runs (id, kind, status, title, created_by, created_at,"
                         " stats, workflow_run_id, workflow_node)"
                         " VALUES (?, ?, ?, 'x', 'anna', 1, ?, ?, ?)",
                         (run_id, kind, status, stats, parent, node))
        conn.commit()
        conn.close()
        conn = self.opened(db.connect(self.path))
        self.assertEqual(dict(conn.execute("SELECT id, warnings FROM runs").fetchall()),
                         {"playbook": 3, "clean": 0, "failed": 0, "adhoc": 0, "broken": 0,
                          "list": 0, "step1": 3, "step2": 3, "step3": 0, "wf": 2,
                          "wf-clean": 0})

    def test_schedules_keep_their_rows_and_runs_when_rebuilt(self):
        with mock.patch.object(db, "MIGRATIONS", db.MIGRATIONS[:32]):
            conn = db.connect(self.path)
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("INSERT INTO schedules (id, name, template_id, calendar, answers,"
                     " overrides, created_by, created_at, updated_at, next_at)"
                     " VALUES ('s', 'nightly', 't', 'daily', '{\"a\": 1}', '{\"forks\": 2}',"
                     " 'anna', 1, 2, 3)")
        conn.execute("INSERT INTO runs (id, kind, status, title, created_by, created_at,"
                     " schedule_id) VALUES ('r', 'playbook', 'successful', 'x', 'anna', 1, 's')")
        conn.commit()
        conn.close()
        conn = self.opened(db.connect(self.path))
        row = conn.execute("SELECT * FROM schedules").fetchone()
        self.assertEqual((row["template_id"], row["workflow_id"], row["answers"],
                          row["overrides"], row["next_at"]),
                         ("t", None, '{"a": 1}', '{"forks": 2}', 3))
        self.assertEqual(conn.execute("SELECT schedule_id FROM runs").fetchone()[0], "s")
        # One of the two, never both nor neither.
        for template, workflow in (("t", "w"), (None, None)):
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("INSERT INTO schedules (id, name, template_id, workflow_id,"
                             " calendar, created_by, created_at, updated_at)"
                             " VALUES ('x', 'x', ?, ?, 'daily', 'anna', 1, 1)",
                             (template, workflow))
        conn.execute("DELETE FROM schedules")
        self.assertIsNone(conn.execute("SELECT schedule_id FROM runs").fetchone()[0])

    def test_templates_keep_their_rows_and_references_when_rebuilt(self):
        with mock.patch.object(db, "MIGRATIONS", db.MIGRATIONS[:38]):
            conn = db.connect(self.path)
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("INSERT INTO templates (id, name, project_id, playbook, inventory_id,"
                     " created_at, updated_at, survey, approval, any_inventory)"
                     " VALUES ('t', 'patch', 'p', 'site.yml', 'i', 1, 2, '[1]', 'confirm', 1)")
        conn.execute("INSERT INTO template_inventories (template_id, inventory_id)"
                     " VALUES ('t', 'j')")
        conn.execute("INSERT INTO runs (id, kind, status, title, created_by, created_at,"
                     " template_id) VALUES ('r', 'playbook', 'successful', 'x', 'anna', 1, 't')")
        conn.commit()
        conn.close()
        conn = self.opened(db.connect(self.path))
        row = conn.execute("SELECT * FROM templates").fetchone()
        self.assertEqual((row["inventory_id"], row["survey"], row["approval"],
                          row["any_inventory"], row["updated_at"]),
                         ("i", "[1]", "confirm", 1, 2))
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("INSERT INTO templates (id, name, project_id, playbook, created_at,"
                     " updated_at) VALUES ('u', 'free', 'p', 'site.yml', 1, 1)")
        conn.execute("PRAGMA foreign_keys = ON")
        # What referred to the old table refers to the new one.
        conn.execute("DELETE FROM templates WHERE id = 't'")
        self.assertIsNone(conn.execute("SELECT template_id FROM runs").fetchone()[0])
        self.assertEqual(conn.execute("SELECT count(*) FROM template_inventories")
                         .fetchone()[0], 0)

    def test_failed_migration_leaves_the_previous_version(self):
        db.connect(self.path).close()
        broken = [*db.MIGRATIONS, ["CREATE TABLE ok_table (x INTEGER)", "THIS IS NOT SQL"]]
        with mock.patch.object(db, "MIGRATIONS", broken), self.assertRaises(Unavailable):
            db.connect(self.path)
        conn = self.opened(sqlite3.connect(self.path))
        self.assertEqual(conn.execute("PRAGMA user_version").fetchone()[0], len(db.MIGRATIONS))
        tables = [row[0] for row in conn.execute("SELECT name FROM sqlite_master")]
        self.assertNotIn("ok_table", tables)

    def test_database_from_a_newer_version_is_refused(self):
        conn = sqlite3.connect(self.path)
        conn.execute(f"PRAGMA user_version = {len(db.MIGRATIONS) + 1}")
        conn.close()
        with self.assertRaisesRegex(Unavailable, "newer version"):
            db.connect(self.path)

    def test_unusable_path_is_reported_not_raised_raw(self):
        with self.assertRaises(Unavailable):
            db.connect(Path(self.tmp.name) / "missing-dir" / "fleet.db")

    def test_outcome_is_constrained(self):
        conn = self.opened(db.connect(self.path))
        with self.assertRaises(sqlite3.IntegrityError):
            conn.execute("INSERT INTO audit (ts, uid, user, command, params, outcome)"
                         " VALUES (1, 1, 'u', 'c', '{}', 'maybe')")


if __name__ == "__main__":
    unittest.main()
