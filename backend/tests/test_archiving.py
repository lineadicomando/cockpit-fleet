"""The archive of old rows: runs, state changes and audit records past
[archive] leave the database, one gzipped JSON Lines file per table and
month, written once; seen, read and deleted by administrators."""

import calendar
import dataclasses
import gzip
import hashlib
import json

from test_checks import CheckBase, disk

from cockpit_fleet import archiving, paths
from cockpit_fleet.config import ConfigError, parse

DAY = archiving.DAY
OCTOBER = calendar.timegm((2025, 10, 10, 12, 0, 0))
NOVEMBER = calendar.timegm((2025, 11, 1, 0, 0, 0))


def lines(name):
    with gzip.open(paths.ARCHIVE_DIR / name, "rt", encoding="utf-8") as source:
        return [json.loads(line) for line in source]


class ArchiveBase(CheckBase):
    def audit_rows(self, *stamps):
        conn = self.ctx().conn
        for ts in stamps:
            conn.execute("INSERT INTO audit (ts, uid, user, role, command, params, outcome)"
                         " VALUES (?, 1000, 'anna', 'admin', 'run.start', '{}', 'ok')", (ts,))

    def audit_count(self, before):
        return self.ctx().conn.execute("SELECT count(*) FROM audit WHERE ts < ?",
                                       (before,)).fetchone()[0]

    def tidy(self, at):
        self.clock = at
        return self.ok("scheduler.tick")["maintenance"].get("archive", {})


class AuditTest(ArchiveBase):
    def test_a_month_wholly_past_its_retention_leaves_the_database_for_one_file(self):
        self.audit_rows(OCTOBER, OCTOBER + DAY, NOVEMBER + DAY)
        # The last day of October is not yet 365 days old: the month waits.
        self.assertEqual(self.tidy(NOVEMBER + 364 * DAY), {})
        self.assertEqual(self.audit_count(NOVEMBER), 2)
        done = self.tidy(NOVEMBER + 365 * DAY)["audit"]
        self.assertEqual((done["month"], done["rows"], done["file"]),
                         ("2025-10", 2, "audit-2025-10.jsonl.gz"))
        self.assertEqual(self.audit_count(NOVEMBER), 0)
        self.assertEqual(self.audit_count(NOVEMBER + 2 * DAY), 1)
        kept = lines("audit-2025-10.jsonl.gz")
        self.assertEqual([(row["ts"], row["command"], row["user"]) for row in kept],
                         [(OCTOBER, "run.start", "anna"), (OCTOBER + DAY, "run.start", "anna")])
        record = self.ok("audit.list", {"command": "archive.write"})["entries"][0]
        params = json.loads(record["params"])
        digest = hashlib.sha256((paths.ARCHIVE_DIR / "audit-2025-10.jsonl.gz").read_bytes())
        self.assertEqual((params["path"], params["rows"], params["sha256"]),
                         ("audit-2025-10.jsonl.gz", 2, digest.hexdigest()))
        self.assertEqual(list(paths.ARCHIVE_DIR.iterdir()),
                         [paths.ARCHIVE_DIR / "audit-2025-10.jsonl.gz"])

    def test_one_month_a_tick_and_none_when_kept(self):
        self.audit_rows(OCTOBER, NOVEMBER + DAY)
        at = NOVEMBER + 2 * 365 * DAY
        self.config = dataclasses.replace(self.config, archive_audit_days=0)
        self.assertEqual(self.tidy(at), {})
        self.config = dataclasses.replace(self.config, archive_audit_days=365)
        self.assertEqual(self.tidy(at)["audit"]["month"], "2025-10")
        self.assertEqual(self.tidy(at)["audit"]["month"], "2025-11")

    def test_rows_a_stopped_tick_left_beside_their_file_are_deleted_not_written_twice(self):
        self.audit_rows(OCTOBER, OCTOBER + DAY)
        at = NOVEMBER + 365 * DAY
        self.tidy(at)
        first = lines("audit-2025-10.jsonl.gz")
        # As if the rename had been done and the commit not: the rows are back,
        # with one more the file does not hold.
        conn = self.ctx().conn
        for row in first:
            conn.execute("INSERT INTO audit (id, ts, uid, user, role, command, params, outcome)"
                         " VALUES (?, ?, 1000, 'anna', 'admin', 'run.start', '{}', 'ok')",
                         (row["id"], row["ts"]))
        self.audit_rows(OCTOBER + 2 * DAY)
        done = self.tidy(at)["audit"]
        self.assertEqual((done["rows"], done["deleted"], done["file"]),
                         (1, 3, "audit-2025-10-2.jsonl.gz"))
        self.assertEqual(lines("audit-2025-10.jsonl.gz"), first)
        self.assertEqual([row["ts"] for row in lines("audit-2025-10-2.jsonl.gz")],
                         [OCTOBER + 2 * DAY])
        self.assertEqual(self.audit_count(NOVEMBER), 0)


class RunsTest(ArchiveBase):
    def test_an_old_run_is_archived_with_names_and_its_directory_goes(self):
        self.clock = OCTOBER
        run = self.run_ending(stats={"web01": {"ok": 2}})
        self.assertTrue((paths.RUNS_DIR / run["id"]).exists())
        done = self.tidy(NOVEMBER + 365 * DAY)["runs"]
        self.assertEqual((done["month"], done["rows"]), ("2025-10", 1))
        kept = lines("runs-2025-10.jsonl.gz")[0]
        self.assertEqual((kept["id"], kept["status"], kept["template"], kept["stats"]),
                         (run["id"], "successful", "deploy", {"web01": {"ok": 2}}))
        self.assertEqual(self.code("run.get", {"id": run["id"]}), "not_found")
        self.assertFalse((paths.RUNS_DIR / run["id"]).exists())

    def test_runs_whose_output_is_kept_for_ever_stay_and_checks_are_not_archived(self):
        self.clock = OCTOBER
        run = self.run_ending()
        inventory = self.inventory()
        self.check(inventory, interval=300)
        cycle = self.tick(OCTOBER + 60)["queued"][0]
        self.answer(cycle, {"web01": {"disk": disk(10)}})
        self.config = dataclasses.replace(self.config, runs_keep_days=0, checks_keep_days=90)
        self.assertNotIn("runs", self.tidy(NOVEMBER + 400 * DAY))
        self.config = dataclasses.replace(self.config, runs_keep_days=500)
        self.assertNotIn("runs", self.tidy(NOVEMBER + 400 * DAY))
        archived = self.tidy(NOVEMBER + 500 * DAY)["runs"]
        self.assertEqual(archived["month"], "2025-10")
        ids = {row["id"] for row in lines("runs-2025-10.jsonl.gz")}
        self.assertIn(run["id"], ids)
        self.assertNotIn(cycle, ids)

    def test_a_run_that_has_not_ended_waits(self):
        self.clock = OCTOBER
        template = self.template()
        going = self.ok("run.start", {"template_id": template["id"]}, role="operator")
        self.assertNotIn("runs", self.tidy(NOVEMBER + 400 * DAY))
        self.assertEqual(self.ok("run.get", {"id": going["id"]})["status"], "running")


class StateChangesTest(ArchiveBase):
    def test_a_state_change_keeps_its_host_and_check_by_name(self):
        self.clock = OCTOBER
        inventory = self.inventory()
        self.check(inventory, interval=300)
        cycle = self.tick(OCTOBER + 60)["queued"][0]
        self.answer(cycle, {"web01": {"disk": disk(99)}})
        changes = self.ctx().conn.execute("SELECT count(*) FROM state_changes").fetchone()[0]
        self.assertGreater(changes, 0)
        self.tidy(NOVEMBER + 365 * DAY)
        rows = lines("state_changes-2025-10.jsonl.gz")
        self.assertEqual(len(rows), changes)
        self.assertIn(("web01", "disk"), {(row["host"], row["check"]) for row in rows})
        self.assertEqual({row["check"] for row in rows}, {"disk"})


class CommandsTest(ArchiveBase):
    def test_listed_read_and_deleted_by_an_administrator_alone(self):
        self.assertEqual(self.ok("archive.list")["files"], [])
        self.audit_rows(OCTOBER)
        self.tidy(NOVEMBER + 365 * DAY)
        listing = self.ok("archive.list")
        self.assertEqual([(item["path"], item["table"], item["month"]) for item in listing["files"]],
                         [("audit-2025-10.jsonl.gz", "audit", "2025-10")])
        size = (paths.ARCHIVE_DIR / "audit-2025-10.jsonl.gz").stat().st_size
        self.assertEqual((listing["bytes"], listing["days"]["audit"]), (size, 365))
        for role in ("viewer", "operator"):
            self.assertEqual(self.code("archive.list", role=role), "forbidden")
            self.assertEqual(self.code("archive.delete", {"path": "audit-2025-10.jsonl.gz"},
                                       role=role), "forbidden")
        ctx = self.ctx()
        answer = archiving.archive_read(ctx, {"path": "audit-2025-10.jsonl.gz"})
        with ctx.output:
            self.assertEqual(ctx.output.read(), (paths.ARCHIVE_DIR / answer["path"]).read_bytes())
        for name in ("../fleet.db", "audit-2025-10.jsonl", "notes-2025-10.jsonl.gz"):
            self.assertEqual(self.code("archive.delete", {"path": name}), "bad_request")
        self.assertEqual(self.code("archive.delete", {"path": "audit-2025-09.jsonl.gz"}),
                         "not_found")
        self.ok("archive.delete", {"path": "audit-2025-10.jsonl.gz"})
        self.assertEqual(self.ok("archive.list")["files"], [])
        record = self.ok("audit.list", {"command": "archive.delete"})["entries"][0]
        self.assertIn("audit-2025-10.jsonl.gz", record["params"])


class ConfigTest(ArchiveBase):
    def test_defaults_and_bounds(self):
        config = parse("")
        self.assertEqual((config.archive_runs_days, config.archive_state_changes_days,
                          config.archive_audit_days), (365, 365, 365))
        config = parse("[archive]\nruns_days = 0\naudit_days = 3650")
        self.assertEqual((config.archive_runs_days, config.archive_audit_days), (0, 3650))
        with self.assertRaises(ConfigError):
            parse("[archive]\nkeep = 1")
        with self.assertRaises(ConfigError):
            parse("[archive]\naudit_days = -1")
