"""Updates of git projects: a job of kind "remote" asks the server where the
project's reference stands, fetching nothing; the project keeps the answer,
the run is forgotten."""

import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest import mock

from test_phase2 import Base

from cockpit_fleet import config, jobs, paths, runner, store
from cockpit_fleet.errors import BadRequest

A = "a" * 40
B = "b" * 40
C = "c" * 40


class RemoteRevisionTest(unittest.TestCase):
    LISTING = (f"{A}\trefs/heads/main\n{B}\trefs/heads/team/main\n"
               f"{C}\trefs/tags/v1\n{A}\trefs/tags/v1^{{}}\n"
               f"{B}\trefs/tags/light\nwarning: redirecting to https://elsewhere\n")

    def test_the_commit_a_fetch_would_take(self):
        self.assertEqual(runner.remote_revision(self.LISTING, "main"), A)
        self.assertEqual(runner.remote_revision(self.LISTING, "refs/heads/team/main"), B)
        # An annotated tag stands at the commit it points to, a light one at its own.
        self.assertEqual(runner.remote_revision(self.LISTING, "v1"), A)
        self.assertEqual(runner.remote_revision(self.LISTING, "light"), B)
        self.assertEqual(runner.remote_revision(self.LISTING, "gone"), "")
        self.assertEqual(runner.remote_revision("", "main"), "")

    def test_a_tag_wins_over_a_branch_of_the_same_name_as_in_git_fetch(self):
        listing = f"{A}\trefs/heads/v2\n{B}\trefs/tags/v2\n"
        self.assertEqual(runner.remote_revision(listing, "v2"), B)

    def test_a_commit_never_moves(self):
        self.assertTrue(runner.is_commit(A))
        self.assertTrue(runner.is_commit("d" * 64))
        self.assertFalse(runner.is_commit("main"))
        self.assertFalse(runner.is_commit("a" * 39))

    def test_ls_remote_takes_no_option_from_the_project(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        run, runtime = Path(tmp.name) / "run", Path(tmp.name) / "runtime"
        run.mkdir()
        runtime.mkdir()
        spec = {"kind": "remote", "url": "https://example.org/a.git", "ref": "main"}
        command, env = runner.build_remote(spec, run, runtime, None)
        self.assertEqual(command[-4:], ["ls-remote", "--", "https://example.org/a.git", "main"])
        self.assertIn("core.hooksPath=/dev/null", command)
        self.assertEqual(env["GIT_ALLOW_PROTOCOL"], "https:ssh")
        for bad in ({"url": "file:///x"}, {"url": "--upload-pack=x"}, {"ref": "--x"}):
            with self.assertRaises(BadRequest, msg=bad):
                runner.build_remote({**spec, **bad}, run, runtime, None)


class ProjectCheckTest(Base):
    def project(self, **extra):
        return self.ok("project.create", {"name": "g", "kind": "git",
                                          "url": "https://example.org/a.git", **extra})

    def remote(self, project_id):
        return self.ctx().conn.execute(
            "SELECT id FROM runs WHERE kind = 'remote' AND project_id = ?",
            (project_id,)).fetchone()["id"]

    def sync(self, project_id, revision):
        run_id = self.ok("project.sync", {"id": project_id})["run_id"]
        (paths.RUNS_DIR / run_id / "checkout").mkdir()
        self.finish(run_id, revision=revision)
        return self.ok("project.list")["projects"][0]

    def test_an_update_is_seen_and_the_run_forgotten(self):
        project = self.project()
        self.sync(project["id"], A)
        self.assertEqual(self.ok("project.check", {"id": project["id"]})["projects"],
                         [project["id"]])
        run_id = self.remote(project["id"])
        spec = json.loads((paths.RUNS_DIR / run_id / "spec.json").read_text())
        self.assertEqual((spec["kind"], spec["url"], spec["ref"]),
                         ("remote", "https://example.org/a.git", "main"))
        # Not among the runs, while it runs either.
        self.assertNotIn(run_id, [r["id"] for r in self.ok("run.list")["runs"]])
        self.finish(run_id, revision=B)
        listed = self.ok("project.list", role="viewer")["projects"][0]
        self.assertEqual((listed["revision"], listed["remote"]["revision"], listed["remote"]["error"]),
                         (A, B, ""))
        self.assertIsNotNone(listed["remote"]["checked_at"])
        self.assertIsNone(self.ctx().conn.execute("SELECT 1 FROM runs WHERE id = ?",
                                                  (run_id,)).fetchone())
        self.assertFalse((paths.RUNS_DIR / run_id).exists())
        # A sync takes the update: none is waiting any more.
        listed = self.sync(project["id"], B)
        self.assertEqual(listed["remote"]["revision"], B)

    def test_a_failure_is_kept_with_the_last_answer(self):
        project = self.project()
        self.ok("project.check", {"id": project["id"]})
        self.finish(self.remote(project["id"]), revision=B)
        self.ok("project.check", {})
        run_id = self.remote(project["id"])
        (paths.RUNS_DIR / run_id / "stdout.log").write_text("fatal: unable to access\n")
        self.finish(run_id, rc=128)
        remote = self.ok("project.list")["projects"][0]["remote"]
        self.assertEqual(remote["revision"], B)
        self.assertIn("unable to access", remote["error"])
        # Nor is a revision that is not one believed.
        self.ok("project.check", {})
        self.finish(self.remote(project["id"]), revision="../x")
        self.assertEqual(self.ok("project.list")["projects"][0]["remote"]["revision"], B)

    def test_an_answer_about_a_changed_reference_is_not_taken(self):
        project = self.project()
        self.ok("project.check", {"id": project["id"]})
        run_id = self.remote(project["id"])
        self.ok("project.update", {"id": project["id"], "name": "g",
                                   "url": "https://example.org/a.git", "ref": "dev"})
        self.finish(run_id, revision=B)
        self.assertEqual(self.ok("project.list")["projects"][0]["remote"]["revision"], "")

    def test_what_is_left_out(self):
        project = self.project()
        local = self.local_project()
        pinned = self.ok("project.create", {"name": "p", "kind": "git", "ref": A,
                                            "url": "https://example.org/b.git"})
        self.assertEqual(self.code("project.check", {"id": local["id"]}), "bad_request")
        self.assertEqual(self.code("project.check", {"id": pinned["id"]}), "bad_request")
        self.assertEqual(self.code("project.check", {"id": project["id"]}, role="operator"),
                         "forbidden")
        self.assertEqual(self.ok("project.check", {})["projects"], [project["id"]])
        # One under way already.
        self.assertEqual(self.ok("project.check", {})["projects"], [])
        self.assertEqual(self.ok("project.check", {"id": project["id"]})["projects"], [])

    def test_the_tick_asks_every_so_many_hours(self):
        project = self.project()
        ctx = self.ctx()
        self.assertEqual(jobs.check_remotes(ctx), 1)
        self.finish(self.remote(project["id"]), revision=A)
        jobs.reconcile(ctx)
        self.assertEqual(jobs.check_remotes(ctx), 0)
        later = store.now() + 6 * 3600 + 1
        with mock.patch.object(store, "now", lambda: later):
            self.assertEqual(jobs.check_remotes(ctx), 1)
        self.finish(self.remote(project["id"]), rc=128)
        jobs.reconcile(ctx)
        # A failure counts as asked: not again every minute.
        self.assertEqual(jobs.check_remotes(ctx), 0)
        self.config = replace(self.config, check_updates_hours=0)
        with mock.patch.object(store, "now", lambda: later * 2):
            self.assertEqual(jobs.check_remotes(self.ctx()), 0)


class ConfigTest(unittest.TestCase):
    def test_check_updates_hours(self):
        self.assertEqual(config.parse("").check_updates_hours, 6)
        self.assertEqual(config.parse("[projects]\ncheck_updates_hours = 0\n")
                         .check_updates_hours, 0)
        for bad in ("-1", "721", '"6"'):
            with self.assertRaises(config.ConfigError, msg=bad):
                config.parse(f"[projects]\ncheck_updates_hours = {bad}\n")

if __name__ == "__main__":
    unittest.main()
