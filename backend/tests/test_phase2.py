"""Projects, credentials, inventories, templates and the life cycle of runs,
with the run unit replaced by a fake that just writes a result."""

import dataclasses
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from cockpit_fleet import (  # noqa: F401
    cli,
    files,
    jobs,
    journal,
    paths,
    resources,
    runner,
    runs,
    store,
    system,
)
from cockpit_fleet.auth import Caller
from cockpit_fleet.config import Config
from cockpit_fleet.errors import BadRequest, Conflict, Unavailable

# Before Base patches it.
_UNIT_ACTIVE = jobs._unit_active


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        for name in ("runs", "projects", "secrets", "src"):
            (self.root / name).mkdir()
        self.started: list[str] = []
        self.stopped: list[str] = []
        self.active: set[str] = set()

        def fleet_unit(verb, run_id):
            (self.started if verb == "start" else self.stopped).append(run_id)
            if verb == "start":
                self.active.add(run_id)
            else:
                self.active.discard(run_id)

        patches = [
            mock.patch.object(paths, "RUNS_DIR", self.root / "runs"),
            mock.patch.object(paths, "SWEEP_STAMP", self.root / "sweep.stamp"),
            mock.patch.object(paths, "INTEGRITY_FILE", self.root / "integrity.json"),
            mock.patch.object(paths, "BACKUP_DIR", self.root / "backups"),
            mock.patch.object(paths, "BACKUP_STATE", self.root / "backup.json"),
            mock.patch.object(paths, "PROJECTS_DIR", self.root / "projects"),
            mock.patch.object(paths, "INVENTORIES_DIR", self.root / "inventories"),
            mock.patch.object(paths, "SECRETS_DIR", self.root / "secrets"),
            mock.patch.object(paths, "STORE_DIR", self.root / "store"),
            mock.patch.object(paths, "STORE_UPLOADS", self.root / "store-uploads"),
            mock.patch.object(paths, "STORE_FARMS", self.root / "store-farms"),
            mock.patch.object(paths, "STORE_LOCK", self.root / "store.lock"),
            mock.patch.object(paths, "DOCUMENTS_DIR", self.root / "documents"),
            mock.patch.object(paths, "DOCUMENTS_REPO", self.root / "documents.git"),
            mock.patch.object(paths, "DOCUMENTS_UPLOADS", self.root / "documents-uploads"),
            mock.patch.object(paths, "DOCUMENTS_LOCK", self.root / "documents.lock"),
            mock.patch.object(paths, "ARCHIVE_DIR", self.root / "archive"),
            mock.patch.object(jobs, "_fleet_unit", fleet_unit),
            mock.patch.object(jobs, "_unit_active", lambda run_id: run_id in self.active),
            mock.patch.object(journal, "send", lambda *a, **k: None),
            # The directories of a test are under /tmp, which units do not see.
            mock.patch.object(jobs, "HIDDEN_FROM_UNITS", ()),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        self.addCleanup(self.tmp.cleanup)
        self.config = Config(max_concurrent_runs=2, local_project_roots=(str(self.root / "src"),))

    def ctx(self, role="admin", user="anna"):
        ctx = cli.Context(Caller(1000, user, role), self.root / "fleet.db", self.root / "config.toml")
        ctx._config = self.config
        self.addCleanup(ctx.close)
        return ctx

    def call(self, name, params=None, role="admin"):
        return cli.dispatch(name, json.dumps(params or {}).encode(), self.ctx(role))

    def ok(self, name, params=None, role="admin"):
        answer = self.call(name, params, role)
        self.assertTrue(answer["ok"], answer)
        return answer["data"]

    def code(self, name, params=None, role="admin"):
        answer = self.call(name, params, role)
        self.assertFalse(answer["ok"], answer)
        return answer["error"]["code"]

    def finish(self, run_id, rc=0, **extra):
        """What fleet-run leaves behind when the unit ends."""
        (paths.RUNS_DIR / run_id / "result.json").write_text(json.dumps({"rc": rc, **extra}))
        self.active.discard(run_id)

    def local_project(self, name="site"):
        tree = self.root / "src" / name
        (tree / "inventories").mkdir(parents=True)
        (tree / "site.yml").write_text("- hosts: all\n")
        (tree / "inventories" / "hosts.yml").write_text("all:\n")
        (tree / ".git").mkdir()
        (tree / ".git" / "config").write_text("")
        return self.ok("project.create", {"name": name, "kind": "local", "path": str(tree)})

    def template(self, **extra):
        project = self.local_project()
        inventory = self.ok("inventory.create", {"name": "inv", "kind": "managed",
                                                 "content": "all:\n  hosts:\n    a:\n"})
        return self.ok("template.create", {"name": "deploy", "project_id": project["id"],
                                           "playbook": "site.yml", "inventory_id": inventory["id"],
                                           **extra})


class ResourceTest(Base):
    def test_local_project_must_be_under_an_allowed_root(self):
        outside = self.root / "elsewhere"
        outside.mkdir()
        self.assertEqual(self.code("project.create", {"name": "x", "kind": "local",
                                                      "path": str(outside)}), "conflict")
        escape = str(self.root / "src" / ".." / "elsewhere")
        self.assertEqual(self.code("project.create", {"name": "y", "kind": "local",
                                                      "path": escape}), "conflict")
        self.assertEqual(self.code("project.create", {"name": "z", "kind": "local",
                                                      "path": "relative"}), "bad_request")

    def test_git_project_accepts_only_safe_urls_and_refs(self):
        good = {"name": "g", "kind": "git", "url": "https://example.org/a/b.git", "ref": "v1.0"}
        self.assertEqual(self.ok("project.create", good)["ref"], "v1.0")
        for url in ("file:///etc", "/srv/repo", "ext::sh -c id", "--upload-pack=id",
                    "http://example.org/a.git", "https://example.org/a b"):
            self.assertEqual(self.code("project.create", {**good, "name": url, "url": url}),
                             "bad_request", url)
        for ref in ("--exec=id", "a..b", "x.lock", "a b"):
            self.assertEqual(self.code("project.create", {**good, "name": ref, "ref": ref}),
                             "bad_request", ref)

    def test_a_token_in_a_url_is_refused_and_recorded_nowhere(self):
        sent = []
        token = "glpat-SeCrEt123"  # noqa: S105  (a fake one, to look for)
        with mock.patch.object(journal, "send", lambda *args, **fields: sent.append((args, fields))):
            for name, params in (
                    ("project.create", {"name": "g", "kind": "git",
                                        "url": f"https://oauth2:{token}@example.org/a.git"}),
                    ("project.create", {"name": "h", "kind": "git",
                                        "url": f"https://{token}@example.org/a.git"}),
                    ("store.fetch", {"url": f"https://user:{token}@example.org/a.iso",
                                     "path": "a.iso"})):
                answer = self.call(name, params, "admin")
                self.assertEqual(answer["error"]["code"], "bad_request", name)
                self.assertNotIn(token, json.dumps(answer), name)
        self.assertNotIn(token, json.dumps(self.ok("audit.list")))
        self.assertTrue(sent)
        self.assertNotIn(token, json.dumps(sent))

    def test_names_are_unique_and_roles_enforced(self):
        self.local_project("one")
        tree = str(self.root / "src" / "one")
        self.assertEqual(self.code("project.create", {"name": "one", "kind": "local", "path": tree}),
                         "conflict")
        self.assertEqual(self.code("project.create", {"name": "two", "kind": "local", "path": tree},
                                   role="operator"), "forbidden")
        self.assertEqual(len(self.ok("project.list", role="viewer")["projects"]), 1)

    def test_credential_reports_which_secrets_exist_never_their_value(self):
        credential = self.ok("credential.create", {"name": "ssh", "kind": "machine",
                                                   "username": "maint"})
        self.assertEqual(credential["secrets"], {"private_key": False, "key_passphrase": False,
                                                 "password": False, "become_password": False})
        name = credential["secret_names"]["password"]
        (paths.SECRETS_DIR / f"{name}.cred").write_bytes(b"ciphertext")
        listed = self.ok("credential.list", role="viewer")["credentials"][0]
        self.assertTrue(listed["secrets"]["password"])
        self.assertNotIn("ciphertext", json.dumps(listed))
        # Its secrets must go first, so that none is left behind without an owner.
        self.assertEqual(self.code("credential.delete", {"id": credential["id"]}), "conflict")
        (paths.SECRETS_DIR / f"{name}.cred").unlink()
        self.ok("credential.delete", {"id": credential["id"]})

    def test_a_credential_says_what_uses_it_and_is_not_deleted_meanwhile(self):
        machine = self.ok("credential.create", {"name": "ssh", "kind": "machine"})
        vault = self.ok("credential.create", {"name": "v", "kind": "vault", "vault_id": "prod"})
        self.assertEqual(machine["used_by"], [])
        template = self.template(machine_credential_id=machine["id"],
                                 vault_credential_ids=[vault["id"]])
        self.ok("inventory.update", {"id": template["inventory_id"], "name": "inv",
                                     "vault_credential_id": vault["id"]})
        listed = {one["name"]: one["used_by"]
                  for one in self.ok("credential.list", role="viewer")["credentials"]}
        self.assertEqual(listed["ssh"], [{"kind": "template", "name": "deploy"}])
        self.assertEqual(listed["v"], [{"kind": "inventory", "name": "inv"},
                                       {"kind": "template", "name": "deploy"}])
        # Refused for what uses it before its secrets, which a client deletes first.
        answer = self.call("credential.delete", {"id": machine["id"]})
        self.assertEqual(answer["error"]["code"], "conflict")
        self.assertIn("template deploy", answer["error"]["message"])

    def test_credential_kind_is_checked_where_it_is_used(self):
        vault = self.ok("credential.create", {"name": "v", "kind": "vault"})
        project = self.local_project()
        inventory = self.ok("inventory.create", {"name": "inv", "kind": "managed", "content": ""})
        params = {"name": "t", "project_id": project["id"], "playbook": "site.yml",
                  "inventory_id": inventory["id"], "machine_credential_id": vault["id"]}
        self.assertEqual(self.code("template.create", params), "bad_request")

    def test_things_in_use_cannot_be_deleted(self):
        template = self.template()
        self.assertEqual(self.code("project.delete", {"id": template["project_id"]}), "conflict")
        self.assertEqual(self.code("inventory.delete", {"id": template["inventory_id"]}), "conflict")
        self.ok("template.delete", {"id": template["id"]})
        self.ok("project.delete", {"id": template["project_id"]})

    def test_template_validates_what_becomes_a_command_line(self):
        template = self.template()
        base = {"id": template["id"], "name": "deploy", "project_id": template["project_id"],
                "playbook": "site.yml", "inventory_id": template["inventory_id"]}
        for bad in ({"playbook": "../x.yml"}, {"playbook": "/etc/passwd"}, {"limit_hosts": "-e x"},
                    {"tags": ["ok", "--x"]}, {"forks": 51}, {"verbosity": 9}, {"extra_vars": [1]},
                    {"become": "yes"}, {"unknown": 1}):
            self.assertEqual(self.code("template.update", {**base, **bad}), "bad_request", bad)
        updated = self.ok("template.update", {**base, "tags": ["a"], "become": True, "forks": 10})
        self.assertEqual((updated["tags"], updated["become"], updated["forks"]), (["a"], True, 10))

    def test_managed_inventory_text_is_for_administrators_only(self):
        inventory = self.ok("inventory.create", {"name": "inv", "kind": "managed",
                                                 "content": "a ansible_password=hunter2"})
        self.assertIn("hunter2", self.ok("inventory.get", {"id": inventory["id"]})["content"])
        self.assertEqual(self.ok("inventory.get", {"id": inventory["id"]}, role="operator")["content"], "")
        audit = self.ctx().conn.execute("SELECT params FROM audit").fetchall()
        self.assertNotIn("hunter2", json.dumps([row["params"] for row in audit]))

    def test_host_key_fingerprint_and_validation(self):
        key = "AAAAC3NzaC1lZDI1NTE5AAAAIN2fabcdefghijklmnopqrstuvwxyz0123456789ABCD"
        self.ok("hostkey.add", {"host": "[10.0.0.5]:2222", "key_type": "ssh-ed25519", "key": key})
        self.ok("hostkey.add", {"host": "[10.0.0.5]:2222", "key_type": "ssh-ed25519", "key": key})
        keys = self.ok("hostkey.list", role="viewer")["keys"]
        self.assertEqual(len(keys), 1)
        self.assertTrue(keys[0]["fingerprint"].startswith("SHA256:"))
        for bad in ({"host": "a b"}, {"host": "-oProxyCommand=x"}, {"key": "not base64!"},
                    {"key_type": "ssh-rsa x"}):
            params = {"host": "h", "key_type": "ssh-ed25519", "key": key, **bad}
            self.assertEqual(self.code("hostkey.add", params), "bad_request", bad)
        self.ok("hostkey.remove", {"id": keys[0]["id"]})
        self.assertEqual(self.code("hostkey.remove", {"id": keys[0]["id"]}), "not_found")


class RunTest(Base):
    def test_run_directory_holds_a_copy_of_the_project_and_its_inputs(self):
        credential = self.ok("credential.create", {"name": "ssh", "kind": "machine",
                                                   "username": "maint"})
        (paths.SECRETS_DIR / f"c-{credential['id']}-private_key.cred").write_bytes(b"KEY")
        self.ok("hostkey.add", {"host": "10.0.0.5", "key_type": "ssh-ed25519", "key": "AAAA"})
        template = self.template(machine_credential_id=credential["id"], limit_hosts="web*")
        run = self.ok("run.start", {"template_id": template["id"], "limit": "web01", "check": True},
                      role="operator")
        directory = paths.RUNS_DIR / run["id"]
        spec = json.loads((directory / "spec.json").read_text())

        self.assertEqual(run["status"], "running")
        self.assertEqual(self.started, [run["id"]])
        self.assertTrue((directory / "project" / "site.yml").is_file())
        self.assertFalse((directory / "project" / ".git").exists())
        self.assertEqual((directory / "creds" / "private_key").read_bytes(), b"KEY")
        self.assertFalse((directory / "creds" / "connection_password").exists())
        self.assertEqual((directory / "known_hosts").read_text(), "10.0.0.5 ssh-ed25519 AAAA\n")
        self.assertEqual((directory / "inventory" / "hosts.yaml").read_text(), "all:\n  hosts:\n    a:\n")
        self.assertEqual(spec["limits"], ["web*", "web01"])
        self.assertNotIn("limit", spec)
        self.assertEqual((spec["user"], spec["check"], spec["diff"]), ("maint", True, True))
        self.assertEqual(oct(directory.stat().st_mode & 0o777), "0o700")

        # The specification is exactly what the unit will turn into a command line.
        (directory / "runtime").mkdir()
        plan = runner.limit_plan(spec, directory, directory / "runtime", None)
        self.assertEqual([command[command.index("--limit") + 1] for command, _ in plan],
                         ["web*", "web01"])
        limit = directory / "runtime" / "limit"
        argv = runner.build_argv(spec, directory, directory / "runtime", None, limit)
        self.assertEqual(argv[argv.index("--limit") + 1], f"@{limit}")
        self.assertIn("--check", argv)

    def test_a_launch_may_replace_tags_forks_and_verbosity_of_its_template(self):
        template = self.template(tags=["deploy"], skip_tags=["slow"], forks=5, verbosity=1)

        def spec_of(run):
            return json.loads((paths.RUNS_DIR / run["id"] / "spec.json").read_text())

        kept = self.ok("run.start", {"template_id": template["id"]}, role="operator")
        self.assertEqual({key: spec_of(kept)[key] for key in ("tags", "skip_tags", "forks",
                                                              "verbosity")},
                         {"tags": ["deploy"], "skip_tags": ["slow"], "forks": 5, "verbosity": 1})
        self.assertNotIn("overrides", kept["options"])

        changed = self.ok("run.start", {"template_id": template["id"], "tags": ["db", "web"],
                                        "skip_tags": [], "forks": 20, "verbosity": 3},
                          role="operator")
        spec = spec_of(changed)
        self.assertEqual((spec["tags"], spec["skip_tags"], spec["forks"], spec["verbosity"]),
                         (["db", "web"], [], 20, 3))
        self.assertEqual(changed["options"]["overrides"], {"tags": ["db", "web"], "skip_tags": [],
                                                           "forks": 20, "verbosity": 3})
        # Only what is given replaces the template's.
        some = self.ok("run.start", {"template_id": template["id"], "verbosity": 0})
        self.assertEqual((spec_of(some)["tags"], spec_of(some)["verbosity"]), (["deploy"], 0))

        for bad in ({"tags": ["a b"]}, {"forks": 0}, {"forks": 10_000}, {"verbosity": 5}):
            self.assertEqual(self.code("run.start", {"template_id": template["id"], **bad}),
                             "bad_request", bad)

    def test_a_template_runs_on_an_inventory_chosen_among_those_it_allows(self):
        shared = self.ok("credential.create", {"name": "shared", "kind": "machine",
                                               "username": "user1"})
        other = self.ok("inventory.create", {"name": "lab2", "kind": "managed",
                                             "content": "all:\n  hosts:\n    b:\n",
                                             "machine_credential_id": shared["id"]})
        third = self.ok("inventory.create", {"name": "lab3", "kind": "managed", "content": ""})
        template = self.template(inventory_ids=[other["id"]])
        self.assertEqual((template["inventory_ids"], template["any_inventory"]),
                         ([other["id"]], False))
        self.assertEqual(other["machine_credential_id"], shared["id"])

        def spec_of(run):
            return json.loads((paths.RUNS_DIR / run["id"] / "spec.json").read_text())

        default = self.ok("run.start", {"template_id": template["id"]}, role="operator")
        self.assertEqual(default["inventory_id"], template["inventory_id"])
        self.assertNotIn("user", spec_of(default))
        chosen = self.ok("run.start", {"template_id": template["id"],
                                       "inventory_id": other["id"]}, role="operator")
        self.assertEqual(chosen["inventory_id"], other["id"])
        # The template has no credential: the inventory's serves.
        self.assertEqual(spec_of(chosen)["user"], "user1")
        self.assertEqual((paths.RUNS_DIR / chosen["id"] / "inventory" / "hosts.yaml").read_text(),
                         "all:\n  hosts:\n    b:\n")
        answer = self.call("run.start", {"template_id": template["id"],
                                         "inventory_id": third["id"]}, role="operator")
        self.assertEqual(answer["error"]["code"], "conflict")
        self.assertIn("lab3", answer["error"]["message"])

        # The template's own credential wins over the inventory's.
        own = self.ok("credential.create", {"name": "own", "kind": "machine",
                                            "username": "maint"})
        params = {key: template[key] for key in ("name", "project_id", "playbook",
                                                 "inventory_id")}
        self.ok("template.update", {"id": template["id"], **params, "any_inventory": True,
                                    "machine_credential_id": own["id"]})
        anywhere = self.ok("run.start", {"template_id": template["id"],
                                         "inventory_id": third["id"]})
        self.assertEqual(spec_of(anywhere)["user"], "maint")
        self.assertEqual(self.ok("template.list", role="viewer")["templates"][0]["inventory_ids"],
                         [])

    def test_a_template_with_no_default_inventory_runs_on_the_one_chosen(self):
        other = self.ok("inventory.create", {"name": "lab2", "kind": "managed", "content": ""})
        template = self.template()
        params = {key: template[key] for key in ("name", "project_id", "playbook")}
        # Nothing to run on: refused.
        self.assertEqual(self.code("template.update", {"id": template["id"], **params}),
                         "bad_request")
        free = self.ok("template.update", {"id": template["id"], **params,
                                           "inventory_ids": [other["id"]]})
        self.assertEqual((free["inventory_id"], free["inventory_ids"]), (None, [other["id"]]))
        answer = self.call("run.start", {"template_id": template["id"]}, role="operator")
        self.assertEqual(answer["error"]["code"], "bad_request")
        self.assertIn("no default inventory", answer["error"]["message"])
        run = self.ok("run.start", {"template_id": template["id"], "inventory_id": other["id"]},
                      role="operator")
        self.assertEqual(run["inventory_id"], other["id"])
        self.assertEqual(self.code("run.start", {"template_id": template["id"],
                                                 "inventory_id": template["inventory_id"]},
                                   role="operator"), "conflict")
        anywhere = self.ok("template.create", {**params, "name": "anywhere",
                                               "any_inventory": True})
        self.assertIsNone(anywhere["inventory_id"])

    def test_an_inventory_a_template_allows_is_kept_and_its_credential_tells_it(self):
        machine = self.ok("credential.create", {"name": "ssh", "kind": "machine"})
        other = self.ok("inventory.create", {"name": "lab2", "kind": "managed", "content": "",
                                             "machine_credential_id": machine["id"]})
        template = self.template(inventory_ids=[other["id"], other["id"]])
        self.assertEqual(template["inventory_ids"], [other["id"]])
        answer = self.call("inventory.delete", {"id": other["id"]})
        self.assertEqual(answer["error"]["code"], "conflict")
        self.assertIn("deploy", answer["error"]["message"])
        listed = {one["name"]: one["used_by"]
                  for one in self.ok("credential.list", role="viewer")["credentials"]}
        self.assertEqual(listed["ssh"], [{"kind": "inventory", "name": "lab2"}])
        # Left out of an update, the inventory's credential stays.
        kept = self.ok("inventory.update", {"id": other["id"], "name": "lab2b"})
        self.assertEqual(kept["machine_credential_id"], machine["id"])
        cleared = self.ok("inventory.update", {"id": other["id"], "machine_credential_id": None})
        self.assertIsNone(cleared["machine_credential_id"])
        vault = self.ok("credential.create", {"name": "v", "kind": "vault"})
        self.assertEqual(self.code("inventory.update", {"id": other["id"],
                                                        "machine_credential_id": vault["id"]}),
                         "bad_request")
        params = {key: template[key] for key in ("name", "project_id", "playbook",
                                                 "inventory_id")}
        self.ok("template.update", {"id": template["id"], **params})
        self.ok("inventory.delete", {"id": other["id"]})

    def test_an_adhoc_command_takes_the_credential_of_its_inventory(self):
        machine = self.ok("credential.create", {"name": "ssh", "kind": "machine",
                                                "username": "maint"})
        inventory = self.ok("inventory.create", {"name": "lab", "kind": "managed",
                                                 "content": "all:\n  hosts:\n    a:\n",
                                                 "machine_credential_id": machine["id"]})
        run = self.ok("run.adhoc", {"inventory_id": inventory["id"], "limit": "all",
                                    "module": "ansible.builtin.ping"})
        spec = json.loads((paths.RUNS_DIR / run["id"] / "spec.json").read_text())
        self.assertEqual(spec["user"], "maint")

    def test_a_run_that_leaves_garbage_does_not_keep_the_others_from_ending(self):
        self.config = dataclasses.replace(self.config, max_concurrent_runs=5)
        template = self.template()
        odd, broken, fine = (self.ok("run.start", {"template_id": template["id"]})["id"]
                             for _ in range(3))
        # The run writes its own directory: a result of the wrong shape is not believed.
        (paths.RUNS_DIR / odd / "result.json").write_text('{"rc": {}}')
        self.active.discard(odd)
        self.finish(broken)
        self.finish(fine)
        collect = jobs._collect

        def failing(ctx, run):
            if run["id"] == broken:
                raise TypeError("what a node or a playbook left in the run's directory")
            collect(ctx, run)

        with mock.patch.object(jobs, "_collect", failing):
            runs = {run["id"]: run for run in self.ok("run.list")["runs"]}
        self.assertEqual(runs[odd]["status"], "failed")
        self.assertEqual(runs[broken]["status"], "error")
        self.assertEqual(runs[fine]["status"], "successful")
        # Ended, so it is not tried again.
        self.assertEqual(self.ok("run.get", {"id": broken})["status"], "error")

        late = self.ok("run.start", {"template_id": template["id"]})["id"]
        (paths.RUNS_DIR / late / "result.json").write_text("[]")
        self.active.discard(late)
        with mock.patch.object(store, "now", lambda: time.time() + 3600):
            self.assertEqual(self.ok("run.get", {"id": late})["error"],
                             "the run ended without a result")
        # What was prepared for it goes, as for a run that ended.
        self.assertTrue((paths.RUNS_DIR / late).is_dir())
        self.assertFalse((paths.RUNS_DIR / late / "project").exists())

    def test_a_tree_being_changed_is_not_copied_for_a_run(self):
        home = paths.PROJECTS_DIR / "p-0123456789abcdef"
        (home / "tree" / "roles").mkdir(parents=True)
        (home / "tree" / "site.yml").write_text("- hosts: all\n")
        self.assertEqual(jobs._tree_home(home / "tree" / "roles"), home.resolve())
        self.assertIsNone(jobs._tree_home(self.root / "src"))
        with mock.patch.object(jobs, "TREE_LOCK_WAIT", 0.2):
            with files.locked(home.name):
                with self.assertRaises(Unavailable):
                    jobs.snapshot(home / "tree", self.root / "copy")
            # Copies share the lock; a change waits for them.
            with jobs.tree_locked(home, exclusive=False):
                jobs.snapshot(home / "tree", self.root / "copy")
                with self.assertRaises(Unavailable):
                    with jobs.tree_locked(home, exclusive=True):
                        pass
        self.assertTrue((self.root / "copy" / "site.yml").is_file())

    def test_outcome_is_collected_and_the_copy_removed(self):
        run = self.ok("run.start", {"template_id": self.template()["id"]})
        directory = paths.RUNS_DIR / run["id"]
        (directory / "events.jsonl").write_text(
            '{"event": "host_ok"}\n{"event": "stats", "hosts": {"a": {"ok": 2, "failures": 0}}}\n')
        (directory / "stdout.log").write_text("PLAY RECAP\n")
        self.finish(run["id"], rc=0)
        done = self.ok("run.get", {"id": run["id"]}, role="viewer")
        self.assertEqual((done["status"], done["rc"]), ("successful", 0))
        self.assertEqual(done["stats"], {"a": {"ok": 2, "failures": 0}})
        self.assertFalse((directory / "project").exists())
        self.assertFalse((directory / "creds").exists())
        self.assertTrue((directory / "stdout.log").exists())

    def test_a_successful_run_counts_the_hosts_it_let_pass(self):
        self.config = dataclasses.replace(self.config, max_concurrent_runs=10)
        template = self.template()
        clean = {"ok": 3, "failures": 0, "rescued": 0, "ignored": 0}
        cases = (
            ("rescued and ignored", 0, {"a": {**clean, "rescued": 1}, "b": {**clean, "ignored": 2},
                                        "c": {**clean, "rescued": 1, "ignored": 1}, "d": clean},
             3),
            ("none", 0, {"a": clean, "b": {"ok": 1}}, 0),
            ("failed", 2, {"a": {**clean, "rescued": 1, "failures": 1}}, 0),
            ("not counts", 0, {"a": {"rescued": "1", "ignored": True}, "b": [1]}, 0),
        )
        ids = {}
        for name, rc, hosts, expected in cases:
            run = self.ok("run.start", {"template_id": template["id"]})
            ids[name] = run["id"]
            (paths.RUNS_DIR / run["id"] / "events.jsonl").write_text(
                json.dumps({"event": "stats", "hosts": hosts}) + "\n")
            self.finish(run["id"], rc=rc)
            done = self.ok("run.get", {"id": run["id"]}, role="viewer")
            self.assertEqual(done["warnings"], expected, name)
        listed = self.ok("run.list", {"outcome": "warning"}, role="viewer")
        self.assertEqual(([run["id"] for run in listed["runs"]], listed["total"]),
                         ([ids["rescued and ignored"]], 1))
        # Still successful: the outcome keeps them, as the Overview counts them.
        self.assertEqual(self.ok("run.list", {"outcome": "successful"})["total"], 3)

        # Only a playbook: an ad-hoc command has no rescue of its own.
        adhoc = self.ok("run.adhoc", {"inventory_id": template["inventory_id"], "limit": "all",
                                      "module": "ansible.builtin.ping"})
        (paths.RUNS_DIR / adhoc["id"] / "events.jsonl").write_text(json.dumps(
            {"event": "stats", "hosts": {"a": {**clean, "ignored": 1}}}) + "\n")
        self.finish(adhoc["id"], rc=0)
        self.assertEqual(self.ok("run.get", {"id": adhoc["id"]})["warnings"], 0)

    def test_failed_and_lost_runs(self):
        template = self.template()
        failed = self.ok("run.start", {"template_id": template["id"]})
        self.finish(failed["id"], rc=2)
        self.assertEqual(self.ok("run.get", {"id": failed["id"]})["status"], "failed")

        lost = self.ok("run.start", {"template_id": template["id"]})
        self.active.discard(lost["id"])
        # Just started: the unit may simply not be up yet.
        self.assertEqual(self.ok("run.get", {"id": lost["id"]})["status"], "running")
        self.ctx().conn.execute("UPDATE runs SET started_at = started_at - ? WHERE id = ?",
                                (jobs._START_GRACE + 1, lost["id"]))
        self.assertEqual(self.ok("run.get", {"id": lost["id"]})["status"], "error")

    def test_a_start_that_does_not_answer_in_time_is_left_to_systemd(self):
        template = self.template()

        def slow(verb, run_id):
            self.active.add(run_id)  # its start queued, waiting for the network
            raise jobs._StillStarting("cannot start the run unit: timed out")

        with mock.patch.object(jobs, "_fleet_unit", slow):
            run = self.ok("run.start", {"template_id": template["id"]})
        directory = paths.RUNS_DIR / run["id"]
        self.assertEqual(self.ok("run.get", {"id": run["id"]})["status"], "running")
        self.assertTrue((directory / "project").exists())
        # Still waiting past the grace: the run's, not lost.
        self.ctx().conn.execute("UPDATE runs SET started_at = started_at - ? WHERE id = ?",
                                (jobs._START_GRACE + 1, run["id"]))
        self.assertEqual(self.ok("run.get", {"id": run["id"]})["status"], "running")
        self.finish(run["id"])
        self.assertEqual(self.ok("run.get", {"id": run["id"]})["status"], "successful")

    def test_what_fails_after_a_run_is_recorded_does_not_change_its_outcome(self):
        template = self.template()
        # A playbook that made a directory of a name the backend removes as a file.
        made = self.ok("run.start", {"template_id": template["id"]})
        directory = paths.RUNS_DIR / made["id"]
        (directory / "archive").mkdir()
        (directory / "archive" / "x").write_text("x")
        self.finish(made["id"])
        self.assertEqual(self.ok("run.get", {"id": made["id"]})["status"], "successful")
        self.assertFalse((directory / "archive").exists())

        # Anything else that fails once the outcome is recorded.
        run = self.ok("run.start", {"template_id": template["id"]})
        directory = paths.RUNS_DIR / run["id"]
        (directory / "creds").mkdir(exist_ok=True)
        tidy = jobs._tidy
        calls = []

        def failing_once(*args):
            calls.append(args)
            if len(calls) == 1:
                raise OSError("disk")
            tidy(*args)
        self.finish(run["id"])
        with mock.patch.object(jobs, "_tidy", failing_once):
            got = self.ok("run.get", {"id": run["id"]})
        self.assertEqual((got["status"], got["error"]), ("successful", ""))
        self.assertEqual(len(calls), 2)
        self.assertFalse((directory / "creds").exists())

    def test_a_run_slow_to_start_after_others_of_its_pass_is_not_taken_for_lost(self):
        template = self.template()
        self.config = dataclasses.replace(self.config, max_concurrent_runs=0)
        first = self.ok("run.start", {"template_id": template["id"]})
        second = self.ok("run.start", {"template_id": template["id"]})
        self.config = dataclasses.replace(self.config, max_concurrent_runs=2)
        clock = [store.now()]
        ctx = self.ctx()

        def fleet_unit(verb, run_id):
            # Starting each takes longer than the grace; meanwhile a page
            # collects the runs, the second's unit not up yet.
            clock[0] += jobs._START_GRACE - 10
            if run_id == first["id"]:
                row = ctx.conn.execute("SELECT * FROM runs WHERE id = ?",
                                       (second["id"],)).fetchone()
                jobs._collect(ctx, row)
            self.active.add(run_id)

        with mock.patch.object(store, "now", lambda: clock[0]), \
                mock.patch.object(jobs, "_fleet_unit", fleet_unit):
            jobs.dispatch(ctx)
            rows = {row["id"]: row for row in ctx.conn.execute("SELECT * FROM runs")}
        self.assertEqual([rows[run["id"]]["status"] for run in (first, second)],
                         ["running", "running"])
        # Its duration counts from its own start.
        self.assertEqual(rows[second["id"]]["started_at"], clock[0])

    def test_a_unit_starting_or_stopping_is_still_the_run_s(self):
        for state, job, live in (("active", "", True), ("activating", "", True),
                                 ("deactivating", "", True), ("inactive", "", False),
                                 ("failed", "", False), ("", "", False),
                                 # A start waiting for the network: inactive, a job queued.
                                 ("inactive", "1698", True)):
            done = subprocess.CompletedProcess([], 0, f"ActiveState={state}\nJob={job}\n")
            with mock.patch.object(jobs.subprocess, "run", return_value=done):
                self.assertIs(_UNIT_ACTIVE("r-x"), live, (state, job))

    def test_templates_tell_their_last_run(self):
        template = self.template()
        other = self.ok("template.create", {"name": "other", "project_id": template["project_id"],
                                            "playbook": "site.yml",
                                            "inventory_id": template["inventory_id"]})
        self.assertIsNone(other["last_run"])
        failed = self.ok("run.start", {"template_id": template["id"]})
        self.finish(failed["id"], rc=2)
        self.ok("run.get", {"id": failed["id"]})
        listed = {item["name"]: item for item in self.ok("template.list", role="viewer")["templates"]}
        self.assertEqual((listed["deploy"]["last_run"]["id"], listed["deploy"]["last_run"]["status"]),
                         (failed["id"], "failed"))
        self.assertIsNotNone(listed["deploy"]["last_run"]["finished_at"])
        self.assertIsNone(listed["other"]["last_run"])
        again = self.ok("run.start", {"template_id": template["id"]})
        listed = {item["name"]: item for item in self.ok("template.list")["templates"]}
        self.assertEqual((listed["deploy"]["last_run"]["id"], listed["deploy"]["last_run"]["status"]),
                         (again["id"], "running"))
        self.assertEqual(self.ok("template.update", {**{key: template[key] for key in (
            "id", "name", "project_id", "playbook", "inventory_id")}})["last_run"]["id"], again["id"])

    def test_a_template_keeps_its_description_unless_an_update_gives_one(self):
        template = self.template(description="  Role nginx: installs it.\nNeeds port 80.\n")
        self.assertEqual(template["description"], "Role nginx: installs it.\nNeeds port 80.")
        fields = {key: template[key] for key in ("id", "name", "project_id", "playbook",
                                                 "inventory_id")}
        kept = self.ok("template.update", {**fields, "limit_hosts": "a"})
        self.assertEqual((kept["description"], kept["limit_hosts"]),
                         ("Role nginx: installs it.\nNeeds port 80.", "a"))
        self.assertEqual(self.ok("template.update", {**fields, "description": "Other."})
                         ["description"], "Other.")
        self.assertEqual(self.ok("template.update", {**fields, "description": ""})
                         ["description"], "")
        self.assertEqual(self.ok("template.list", role="viewer")["templates"][0]
                         ["description"], "")
        self.assertEqual(self.code("template.update", {**fields, "description": "x" * 2001}),
                         "bad_request")

    def test_templates_tell_their_last_run_on_each_inventory(self):
        other = self.ok("inventory.create", {"name": "lab2", "kind": "managed",
                                             "content": "all:\n  hosts:\n    b:\n"})
        template = self.template(inventory_ids=[other["id"]])
        self.assertEqual(template["last_runs"], {})
        there = self.ok("run.start", {"template_id": template["id"], "inventory_id": other["id"]})
        self.finish(there["id"], rc=2)
        self.ok("run.get", {"id": there["id"]})
        here = self.ok("run.start", {"template_id": template["id"]})
        listed = self.ok("template.list", role="viewer")["templates"][0]
        self.assertEqual((listed["last_run"]["id"], listed["last_run"]["inventory_id"]),
                         (here["id"], template["inventory_id"]))
        self.assertEqual({key: (run["id"], run["status"], run["inventory_id"])
                          for key, run in listed["last_runs"].items()},
                         {template["inventory_id"]: (here["id"], "running", template["inventory_id"]),
                          other["id"]: (there["id"], "failed", other["id"])})
        self.assertEqual(self.ok("template.update", {**{key: template[key] for key in (
            "id", "name", "project_id", "playbook", "inventory_id", "inventory_ids")}})["last_runs"],
            listed["last_runs"])
        # A run on an inventory deleted since is still the last on any, under none.
        self.ctx().conn.execute("UPDATE runs SET inventory_id = NULL WHERE id = ?", (here["id"],))
        listed = self.ok("template.list")["templates"][0]
        self.assertEqual((listed["last_run"]["id"], list(listed["last_runs"])),
                         (here["id"], [other["id"]]))

    def test_queue_respects_the_concurrency_limit(self):
        template = self.template()
        ids = [self.ok("run.start", {"template_id": template["id"]})["id"] for _ in range(4)]
        statuses = lambda: [self.ok("run.get", {"id": i})["status"] for i in ids]  # noqa: E731
        self.assertEqual(statuses(), ["running", "running", "queued", "queued"])
        self.finish(ids[0])
        self.assertEqual(statuses(), ["successful", "running", "running", "queued"])
        self.assertEqual(self.started, ids[:3])

    def second(self, template, name="other", inventory_id=None, **extra):
        """Another template of the same project, on the same inventory unless told."""
        return self.ok("template.create", {"name": name, "project_id": template["project_id"],
                                           "playbook": "site.yml",
                                           "inventory_id": inventory_id or template["inventory_id"],
                                           **extra})

    def test_a_run_in_series_waits_for_those_before_it_on_its_inventory(self):
        first = self.template()
        other = self.second(first)
        elsewhere = self.ok("inventory.create", {"name": "inv2", "kind": "managed",
                                                 "content": "all:\n  hosts:\n    b:\n"})
        apart = self.second(first, "apart", elsewhere["id"])
        a = self.ok("run.start", {"template_id": first["id"]})
        b = self.ok("run.start", {"template_id": other["id"], "serial": True}, role="operator")
        self.assertEqual((a["status"], b["status"]), ("running", "queued"))
        self.assertTrue(b["options"]["serial"])
        self.assertEqual(self.ok("run.get", {"id": b["id"]}, role="viewer")["waiting_for"],
                         {"id": a["id"], "title": "deploy"})
        # It takes no place meanwhile: a run on another inventory starts.
        c = self.ok("run.start", {"template_id": apart["id"]})
        self.assertEqual(c["status"], "running")
        # A third in series waits for the second, which is the nearer.
        self.finish(c["id"])
        d = self.ok("run.start", {"template_id": first["id"], "serial": True})
        listed = {run["id"]: run for run in self.ok("run.list")["runs"]}
        self.assertEqual(listed[d["id"]]["waiting_for"]["id"], b["id"])
        self.assertIsNone(listed[a["id"]]["waiting_for"])
        # A failure does not hold it back: the order is all it asks for.
        self.finish(a["id"], rc=2)
        self.assertEqual([self.ok("run.get", {"id": i})["status"] for i in (a["id"], b["id"], d["id"])],
                         ["failed", "running", "queued"])
        self.finish(b["id"])
        self.assertEqual(self.ok("run.get", {"id": d["id"]})["status"], "running")
        self.assertEqual(self.started, [a["id"], c["id"], b["id"], d["id"]])

    def test_a_run_not_in_series_does_not_wait(self):
        first = self.template()
        a = self.ok("run.start", {"template_id": first["id"], "serial": True})
        b = self.ok("run.start", {"template_id": self.second(first)["id"]})
        self.assertEqual((a["status"], b["status"]), ("running", "running"))
        self.assertNotIn("serial", b["options"])

    def test_a_run_in_series_does_not_wait_for_an_approval(self):
        first = self.template()
        gated = self.second(first, "gated", needs_approval=True)
        waiting = self.ok("run.start", {"template_id": gated["id"], "serial": True})
        self.assertEqual(waiting["status"], "pending_approval")
        later = self.ok("run.start", {"template_id": first["id"], "serial": True})
        self.assertEqual(later["status"], "running")
        # Approved while a run launched after it runs: it waits for that one.
        approved = self.ok("approval.approve", {"id": waiting["id"]})
        self.assertEqual(approved["status"], "queued")
        self.assertEqual(self.ok("run.get", {"id": waiting["id"]})["waiting_for"]["id"],
                         later["id"])
        self.finish(later["id"])
        self.assertEqual(self.ok("run.get", {"id": waiting["id"]})["status"], "running")

    def test_a_run_chosen_in_the_same_pass_holds_back_one_in_series(self):
        first = self.template()
        elsewhere = self.ok("inventory.create", {"name": "inv2", "kind": "managed",
                                                 "content": "all:\n  hosts:\n    b:\n"})
        apart = self.second(first, "apart", elsewhere["id"])
        busy = [self.ok("run.start", {"template_id": apart["id"]})["id"] for _ in range(2)]
        serial = self.ok("run.start", {"template_id": first["id"], "serial": True})
        urgent = self.ok("run.start", {"template_id": first["id"]})
        self.ctx().conn.execute("UPDATE runs SET priority = 5 WHERE id = ?", (urgent["id"],))
        for run_id in busy:
            self.finish(run_id)
        # Both places are free in one pass: the urgent one goes first, alone.
        self.assertEqual(self.ok("run.get", {"id": urgent["id"]})["status"], "running")
        got = self.ok("run.get", {"id": serial["id"]})
        self.assertEqual((got["status"], got["waiting_for"]["id"]), ("queued", urgent["id"]))

    def test_an_adhoc_command_in_series(self):
        first = self.template()
        a = self.ok("run.start", {"template_id": first["id"]})
        adhoc = self.ok("run.adhoc", {"inventory_id": first["inventory_id"], "limit": "all",
                                      "module": "ansible.builtin.command", "free_form": "id",
                                      "serial": True})
        self.assertEqual((adhoc["status"], adhoc["options"]["serial"]), ("queued", True))
        self.finish(a["id"])
        self.assertEqual(self.ok("run.get", {"id": adhoc["id"]})["status"], "running")

    def diagnose(self, inventory_id, **extra):
        return self.ok("run.adhoc", {"inventory_id": inventory_id, "limit": "all",
                                     "module": "ansible.builtin.ping", "serial": True, **extra})

    def test_a_diagnostic_command_does_not_wait_behind_the_runs(self):
        first = self.template()
        busy = [self.ok("run.start", {"template_id": first["id"]})["id"] for _ in range(3)]
        self.assertEqual([self.ok("run.get", {"id": i})["status"] for i in busy],
                         ["running", "running", "queued"])
        # Its own lane, one place, and never in series: the run it looks at
        # is running on its inventory.
        look = self.diagnose(first["inventory_id"])
        self.assertEqual(look["status"], "running")
        self.assertEqual((look["options"]["diagnostic"], "serial" in look["options"]), (True, False))
        again = self.diagnose(first["inventory_id"])
        self.assertEqual(again["status"], "queued")
        # Not of a module that only reads, or with become: a run as any other.
        for extra in ({"module": "ansible.builtin.command", "free_form": "id"}, {"become": True}):
            other = self.diagnose(first["inventory_id"], **extra)
            self.assertEqual((other["status"], "diagnostic" in other["options"]), ("queued", False))
        # A run in series does not wait for it.
        self.finish(busy[0])
        self.assertEqual(self.ok("run.get", {"id": busy[2]})["status"], "running")
        self.finish(look["id"])
        self.assertEqual(self.ok("run.get", {"id": again["id"]})["status"], "running")
        from cockpit_fleet import health
        lanes = {lane["lane"]: lane for lane in health._queue(self.ctx(), time.time())}
        self.assertEqual((lanes["diagnostic"]["running"], lanes["runs"]["running"],
                          lanes["runs"]["queued"]), (1, 2, 2))

    def test_without_a_lane_a_diagnostic_command_goes_first_among_the_runs(self):
        self.config = dataclasses.replace(self.config, diagnostic_max_concurrent=0)
        first = self.template()
        busy = [self.ok("run.start", {"template_id": first["id"]})["id"] for _ in range(3)]
        look = self.diagnose(first["inventory_id"])
        self.assertEqual((look["status"], look["priority"]), ("queued", 10))
        self.finish(busy[0])
        self.assertEqual([self.ok("run.get", {"id": i})["status"] for i in (look["id"], busy[2])],
                         ["running", "queued"])

    def test_cancel_a_queued_and_a_running_run(self):
        template = self.template()
        ids = [self.ok("run.start", {"template_id": template["id"]})["id"] for _ in range(3)]
        self.assertEqual(self.ok("run.cancel", {"id": ids[2]}, role="operator")["status"], "canceled")
        self.assertEqual(self.stopped, [])

        def stop(verb, run_id):
            self.stopped.append(run_id)
            self.finish(run_id, rc=-15, terminated=True)

        with mock.patch.object(jobs, "_fleet_unit", stop):
            self.assertEqual(self.ok("run.cancel", {"id": ids[0]})["status"], "canceled")
        self.assertEqual(self.stopped, [ids[0]])
        self.assertEqual(self.code("run.cancel", {"id": ids[0]}), "bad_request")
        self.assertEqual(self.code("run.cancel", {"id": ids[1]}, role="viewer"), "forbidden")

    def test_a_queued_run_started_meanwhile_is_stopped_not_recorded_canceled(self):
        template = self.template()
        ids = [self.ok("run.start", {"template_id": template["id"]})["id"] for _ in range(3)]
        queued = ids[2]
        fetch = store.fetch

        def started_meanwhile(conn, table, row_id, what):
            # Read as queued, started by dispatch before the cancel is recorded.
            row = fetch(conn, table, row_id, what)
            if row_id == queued and row["status"] == "queued":
                conn.execute("UPDATE runs SET status = 'running' WHERE id = ?", (queued,))
                self.active.add(queued)
            return row

        def stop(verb, run_id):
            self.stopped.append(run_id)
            self.finish(run_id, rc=-15, terminated=True)

        with mock.patch.object(store, "fetch", started_meanwhile), \
                mock.patch.object(jobs, "_fleet_unit", stop):
            self.assertEqual(self.ok("run.cancel", {"id": queued})["status"], "canceled")
        # Its unit was stopped, and its directory left to the collection.
        self.assertEqual(self.stopped, [queued])
        self.assertTrue((paths.RUNS_DIR / queued).is_dir())

    def test_a_run_whose_unit_cannot_start_ends_and_leaves_nothing_behind(self):
        template = self.template()

        def start(verb, run_id):
            raise Unavailable("fleet-unit: no such unit")

        with mock.patch.object(jobs, "_fleet_unit", start):
            run = self.ok("run.start", {"template_id": template["id"]})
        got = self.ok("run.get", {"id": run["id"]})
        self.assertEqual((got["status"], got["error"]), ("error", "fleet-unit: no such unit"))
        self.assertFalse((paths.RUNS_DIR / run["id"]).exists())
        # The next one is not held back by it.
        with mock.patch.object(jobs, "_fleet_unit", start):
            self.ok("run.start", {"template_id": template["id"]})
        self.assertEqual(self.ok("run.start", {"template_id": template["id"]})["status"],
                         "running")

    def test_log_is_read_in_chunks_and_events_by_whole_lines(self):
        run = self.ok("run.start", {"template_id": self.template()["id"]})
        directory = paths.RUNS_DIR / run["id"]
        (directory / "stdout.log").write_bytes(b"one\ntwo\n")
        (directory / "events.jsonl").write_bytes(b'{"a": 1}\n{"b": 2}\n{"c"')
        first = self.ok("run.log", {"id": run["id"]}, role="operator")
        self.assertEqual((first["text"], first["offset"]), ("one\ntwo\n", 8))
        self.assertEqual(self.ok("run.log", {"id": run["id"], "offset": 4})["text"], "two\n")
        events = self.ok("run.events", {"id": run["id"]})
        self.assertEqual((events["text"], events["offset"]), ('{"a": 1}\n{"b": 2}\n', 18))
        self.assertFalse(events["more"])
        self.assertEqual(self.code("run.log", {"id": run["id"]}, role="viewer"), "forbidden")

    def test_events_longer_than_a_chunk_are_read_to_the_end(self):
        run = self.ok("run.start", {"template_id": self.template()["id"]})
        line = b'{"event": "' + b"x" * 1000 + b'"}\n'
        whole = line * 600  # more than one chunk, and no chunk ends on a line
        (paths.RUNS_DIR / run["id"] / "events.jsonl").write_bytes(whole)
        read, offset, more = b"", 0, True
        while more:
            chunk = self.ok("run.events", {"id": run["id"], "offset": offset})
            read += chunk["text"].encode()
            offset, more = chunk["offset"], chunk["more"]
        self.assertEqual(read, whole)
        self.assertEqual(self.code("run.log", {"id": "../../etc"}), "bad_request")

    def test_an_agent_reads_the_log_in_small_chunks_of_whole_lines_and_searches_it(self):
        run = self.ok("run.start", {"template_id": self.template()["id"]})
        lines = [f"\x1b[0;32mok: [pc{n:03}] => {{}}\x1b[0m\n" for n in range(1000)]
        lines[500] = "\x1b[0;31mfatal: [pc215]: UNREACHABLE! => {}\x1b[0m\n"
        log = "".join(lines).encode()
        (paths.RUNS_DIR / run["id"] / "stdout.log").write_bytes(log)
        # The page gets it as it is, the codes of colours included.
        self.assertEqual(self.ok("run.log", {"id": run["id"]})["text"], log.decode())
        self.config = dataclasses.replace(self.config, mcp_enabled=True)
        agent = {"id": run["id"], "via": "mcp:test"}
        first = self.ok("run.log", agent, role="operator")
        self.assertLessEqual(first["offset"], runs._AGENT_CHUNK)
        self.assertTrue(first["text"].startswith("ok: [pc000] => {}\n"))
        self.assertTrue(first["text"].endswith("\n"))
        self.assertNotIn("\x1b", first["text"])
        self.assertEqual((first["size"], first["more"]), (len(log), True))
        offset, text = 0, ""
        while True:
            chunk = self.ok("run.log", {**agent, "offset": offset}, role="operator")
            text += chunk["text"]
            offset = chunk["offset"]
            if not chunk["more"]:
                break
        self.assertEqual(text, "".join(lines).replace("\x1b[0;32m", "").replace(
            "\x1b[0;31m", "").replace("\x1b[0m", ""))
        # A search: the lines that match, numbered, with those around them.
        found = self.ok("run.log", {**agent, "match": "FATAL", "context": 1}, role="operator")
        self.assertEqual(found["text"], "500: ok: [pc499] => {}\n"
                         "501: fatal: [pc215]: UNREACHABLE! => {}\n502: ok: [pc501] => {}")
        self.assertEqual((found["matches"], found["more"], found["offset"]), (1, False, len(log)))
        # Bounded, and going on from where it stopped.
        found = self.ok("run.log", {**agent, "match": "ok:", "context": 0}, role="operator")
        self.assertEqual((found["matches"], found["more"]), (runs._MATCHES, True))
        self.assertEqual(found["text"].splitlines()[-1], "100: ok: [pc099] => {}")
        again = self.ok("run.log", {**agent, "match": "ok:", "context": 0,
                                    "offset": found["offset"]}, role="operator")
        self.assertEqual(again["text"].splitlines()[0], "1: ok: [pc100] => {}")
        # Groups apart are told apart.
        found = self.ok("run.log", {"id": run["id"], "match": "[pc00", "context": 0})
        self.assertNotIn("--", found["text"])
        found = self.ok("run.log", {"id": run["id"], "match": "05]", "context": 0})
        self.assertTrue(found["text"].startswith("6: ok: [pc005] => {}\n--\n106: ok: [pc105] => {}\n--\n"))
        self.assertEqual(self.code("run.log", {**agent, "match": "x"}, role="viewer"), "forbidden")

    def test_a_link_or_a_fifo_the_run_left_is_read_as_missing(self):
        run = self.ok("run.start", {"template_id": self.template()["id"]})
        directory = paths.RUNS_DIR / run["id"]
        elsewhere = self.root / "fleet.db.copy"
        elsewhere.write_text("not the run's")
        (directory / "stdout.log").symlink_to(elsewhere)
        os.mkfifo(directory / "events.jsonl")
        os.mkfifo(directory / "result.json")
        self.assertEqual(self.ok("run.log", {"id": run["id"]})["text"], "")
        self.assertEqual(self.ok("run.events", {"id": run["id"]})["text"], "")
        self.assertEqual(jobs._log_tail(directory), "no output")
        self.assertEqual(jobs._last_stats(directory), {})
        with self.assertRaises(FileNotFoundError):
            jobs.read_run_file(directory, "result.json")
        (directory / "big").write_bytes(b"x" * 11)
        with self.assertRaises(ValueError):
            jobs.read_run_file(directory, "big", 10)

    def test_history_lists_newest_first_and_filters(self):
        template = self.template()
        ids = [self.ok("run.start", {"template_id": template["id"]})["id"] for _ in range(3)]
        self.finish(ids[0], rc=1)
        listed = self.ok("run.list", {"limit": 2}, role="viewer")
        self.assertEqual([run["id"] for run in listed["runs"]], [ids[2], ids[1]])
        self.assertTrue(listed["more"])
        older = self.ok("run.list", {"before": listed["runs"][-1]["cursor"]})
        self.assertEqual([run["id"] for run in older["runs"]], [ids[0]])
        self.assertEqual([r["id"] for r in self.ok("run.list", {"status": "failed"})["runs"]], [ids[0]])
        self.assertEqual(self.code("run.list", {"status": "nope"}), "bad_request")
        inventory = self.ok("inventory.create", {"name": "elsewhere", "kind": "managed",
                                                  "content": "all:\n  hosts:\n    b:\n"})
        other = self.ok("template.create", {"name": "other", "project_id": template["project_id"],
                                            "playbook": "site.yml",
                                            "inventory_id": inventory["id"]})
        moved = self.ok("run.start", {"template_id": other["id"]})["id"]
        on = self.ok("run.list", {"inventory_id": inventory["id"]}, role="viewer")
        self.assertEqual(([r["id"] for r in on["runs"]], on["total"]), ([moved], 1))
        self.assertEqual(self.ok("run.list", {"inventory_id": template["inventory_id"]})["total"], 3)

    def test_inventory_job_stores_hosts_without_their_variables(self):
        inventory = self.ok("inventory.create", {"name": "inv", "kind": "managed", "content": "x"})
        run_id = self.ok("inventory.parse", {"id": inventory["id"]}, role="operator")["run_id"]
        listing = {
            "_meta": {"hostvars": {"web01": {"ansible_host": "10.0.0.1", "ansible_password": "hunter2",
                                             "ansible_port": 2222, "ansible_connection": "ssh"},
                                   "db01": {}}},
            "all": {"children": ["ungrouped", "prod"]},
            "prod": {"children": ["web"], "hosts": ["db01"]},
            "web": {"hosts": ["web01"]},
        }
        (paths.RUNS_DIR / run_id / "inventory.json").write_text(json.dumps(listing))
        self.finish(run_id)
        got = self.ok("inventory.get", {"id": inventory["id"]}, role="viewer")
        self.assertEqual(got["hosts"], [
            {"name": "db01", "address": "", "port": None, "connection": "", "groups": ["prod"]},
            {"name": "web01", "address": "10.0.0.1", "port": 2222, "connection": "ssh",
             "groups": ["prod", "web"]},
        ])
        self.assertNotIn("hunter2", json.dumps(got))
        self.assertEqual(self.ok("inventory.list")["inventories"][0]["host_count"], 2)

    def test_why_an_inventory_was_not_read_is_for_administrators(self):
        inventory = self.ok("inventory.create", {"name": "inv", "kind": "managed", "content": "x"})
        run_id = self.ok("inventory.parse", {"id": inventory["id"]}, role="operator")["run_id"]
        quoted = "ERROR! could not parse\n  4  ansible_password: hunter2\n"
        (paths.RUNS_DIR / run_id / "stdout.log").write_text(quoted)
        self.finish(run_id, rc=1)
        self.assertIn("hunter2", self.ok("inventory.get", {"id": inventory["id"]})["parse_error"])
        for role in ("viewer", "operator"):
            for name in ("inventory.get", "inventory.list"):
                self.assertNotIn("hunter2", json.dumps(self.ok(name, {"id": inventory["id"]}
                                                               if name == "inventory.get" else {},
                                                               role=role)))
        self.assertEqual(self.code("run.log", {"id": run_id}, role="operator"), "forbidden")
        self.assertIn("hunter2", self.ok("run.log", {"id": run_id})["text"])

    def test_failed_inventory_job_keeps_the_error_for_the_interface(self):
        inventory = self.ok("inventory.create", {"name": "inv", "kind": "managed", "content": "x"})
        run_id = self.ok("inventory.parse", {"id": inventory["id"]})["run_id"]
        (paths.RUNS_DIR / run_id / "stdout.log").write_text("ERROR! could not parse")
        self.finish(run_id, rc=1)
        self.assertIn("could not parse", self.ok("inventory.get", {"id": inventory["id"]})["parse_error"])

    def test_sync_job_replaces_the_project_tree(self):
        project = self.ok("project.create", {"name": "g", "kind": "git",
                                             "url": "https://example.org/a.git"})
        self.assertEqual(self.code("run.start", {"template_id": "tnone"}), "not_found")
        for revision, content in (("abc123", "one"), ("def456", "two")):
            run_id = self.ok("project.sync", {"id": project["id"]})["run_id"]
            spec = json.loads((paths.RUNS_DIR / run_id / "spec.json").read_text())
            self.assertEqual((spec["kind"], spec["url"], spec["ref"]),
                             ("sync", "https://example.org/a.git", "main"))
            checkout = paths.RUNS_DIR / run_id / "checkout"
            checkout.mkdir()
            (checkout / "site.yml").write_text(content)
            self.finish(run_id, revision=revision)
            listed = self.ok("project.list")["projects"][0]
            self.assertEqual(listed["revision"], revision)
            self.assertEqual((paths.PROJECTS_DIR / project["id"] / "tree" / "site.yml").read_text(), content)
        self.assertEqual(self.ok("project.files", {"id": project["id"]})["files"], ["site.yml"])


class ClosingPhase2Test(Base):
    def test_credential_and_project_can_be_edited(self):
        credential = self.ok("credential.create", {"name": "ssh", "kind": "machine", "username": "a"})
        updated = self.ok("credential.update", {"id": credential["id"], "name": "ssh2", "username": "b"})
        self.assertEqual((updated["name"], updated["username"], updated["kind"]), ("ssh2", "b", "machine"))
        self.assertEqual(self.code("credential.update", {"id": credential["id"], "name": "x",
                                                         "username": "-oProxy"}), "bad_request")

        project = self.ok("project.create", {"name": "g", "kind": "git",
                                             "url": "https://example.org/a.git"})
        changed = self.ok("project.update", {"id": project["id"], "name": "g2",
                                             "url": "https://example.org/b.git", "ref": "v2"})
        self.assertEqual((changed["name"], changed["url"], changed["ref"]),
                         ("g2", "https://example.org/b.git", "v2"))
        # A git project cannot be turned into a local one: path is not a git parameter.
        self.assertEqual(self.code("project.update", {"id": project["id"], "name": "g",
                                                      "path": "/etc"}), "bad_request")
        self.assertEqual(self.code("project.update", {"id": project["id"], "name": "g",
                                                      "url": "file:///etc"}), "bad_request")

    def test_several_vaults_reach_the_command_line_with_their_identifiers(self):
        dev = self.ok("credential.create", {"name": "dev", "kind": "vault", "vault_id": "dev"})
        prod = self.ok("credential.create", {"name": "prod", "kind": "vault", "vault_id": "prod"})
        for credential in (dev, prod):
            (paths.SECRETS_DIR / f"c-{credential['id']}-vault_password.cred").write_bytes(b"x")
        template = self.template(vault_credential_ids=[prod["id"], dev["id"]])
        self.assertEqual(template["vault_credential_ids"], [prod["id"], dev["id"]])
        run = self.ok("run.start", {"template_id": template["id"]})
        directory = paths.RUNS_DIR / run["id"]
        spec = json.loads((directory / "spec.json").read_text())
        self.assertEqual(spec["vaults"], [{"file": "vault_password_0", "id": "prod"},
                                          {"file": "vault_password_1", "id": "dev"}])
        # What the unit sees once systemd has decrypted creds/ into fleet_* files.
        creds = self.root / "decrypted"
        creds.mkdir()
        for name in ("vault_password_0", "vault_password_1"):
            self.assertTrue((directory / "creds" / name).is_file())
            (creds / f"fleet_{name}").write_text("x")
        (directory / "runtime").mkdir()
        argv = runner.build_argv(spec, directory, directory / "runtime", creds)
        ids = [argv[i + 1] for i, arg in enumerate(argv) if arg == "--vault-id"]
        self.assertEqual(ids, [f"prod@{creds / 'fleet_vault_password_0'}",
                               f"dev@{creds / 'fleet_vault_password_1'}"])

    def test_vaults_used_together_need_distinct_identifiers(self):
        one = self.ok("credential.create", {"name": "one", "kind": "vault"})
        two = self.ok("credential.create", {"name": "two", "kind": "vault"})
        machine = self.ok("credential.create", {"name": "m", "kind": "machine"})
        template = self.template(vault_credential_ids=[one["id"]])
        base = {"id": template["id"], "name": "deploy", "project_id": template["project_id"],
                "playbook": "site.yml", "inventory_id": template["inventory_id"]}
        for bad in ([one["id"], two["id"]], [one["id"], one["id"]], [machine["id"]], ["../x"]):
            self.assertEqual(self.code("template.update", {**base, "vault_credential_ids": bad}),
                             "bad_request", bad)
        self.assertEqual(self.code("credential.delete", {"id": one["id"]}), "conflict")
        cleared = self.ok("template.update", base)
        self.assertEqual(cleared["vault_credential_ids"], [])
        self.ok("credential.delete", {"id": one["id"]})

    def test_inventory_scan_marks_new_trusted_and_changed_keys(self):
        inventory = self.ok("inventory.create", {"name": "inv", "kind": "managed", "content": "x"})
        hosts = [
            {"name": "a", "address": "10.0.0.1", "port": None, "connection": "", "groups": []},
            {"name": "b", "address": "10.0.0.2", "port": None, "connection": "ssh", "groups": []},
            {"name": "c", "address": "10.0.0.3", "port": 2222, "connection": "", "groups": []},
            {"name": "win", "address": "10.0.0.9", "port": None, "connection": "winrm", "groups": []},
            {"name": "self", "address": "", "port": None, "connection": "local", "groups": []},
            {"name": "named.example.org", "address": "", "port": None, "connection": "", "groups": []},
        ]
        self.ctx().conn.execute("UPDATE inventories SET hosts = ? WHERE id = ?",
                                (json.dumps(hosts), inventory["id"]))
        self.ok("hostkey.add", {"host": "10.0.0.1", "key_type": "ssh-ed25519", "key": "AAAA"})
        self.ok("hostkey.add", {"host": "10.0.0.2", "key_type": "ssh-ed25519", "key": "AAAA"})
        asked = []

        def keyscan(names, port):
            asked.append((sorted(names), port))
            if port == 2222:
                return [("[10.0.0.3]:2222", "ssh-ed25519", "CCCC")]
            return [("10.0.0.1", "ssh-ed25519", "AAAA"), ("10.0.0.2", "ssh-ed25519", "BBBB")]

        with mock.patch.object(resources, "_keyscan", keyscan):
            result = self.ok("hostkey.scan", {"inventory_id": inventory["id"]})
        self.assertEqual(asked, [(["10.0.0.1", "10.0.0.2", "named.example.org"], 22),
                                 (["10.0.0.3"], 2222)])
        self.assertEqual({key["host"]: key["state"] for key in result["keys"]},
                         {"10.0.0.1": "trusted", "10.0.0.2": "changed", "[10.0.0.3]:2222": "new"})
        self.assertEqual(result["unanswered"], ["named.example.org"])

    def _inventory_with_hosts(self, name, hosts):
        inventory = self.ok("inventory.create", {"name": name, "kind": "managed", "content": "x"})
        self.ctx().conn.execute("UPDATE inventories SET hosts = ? WHERE id = ?",
                                (json.dumps(hosts), inventory["id"]))
        return inventory

    def test_host_keys_say_which_inventories_have_their_host(self):
        prod = self._inventory_with_hosts("prod", [
            {"name": "web", "address": "10.0.0.1", "port": None, "connection": "", "groups": []},
            {"name": "db", "address": "10.0.0.2", "port": 2222, "connection": "ssh", "groups": []},
            {"name": "win", "address": "10.0.0.9", "port": None, "connection": "winrm", "groups": []},
            {"name": "bad", "address": "-oProxyCommand=x", "port": None, "connection": "", "groups": []},
        ])
        lab = self._inventory_with_hosts("lab", [
            {"name": "web-lab", "address": "10.0.0.1", "port": None, "connection": "", "groups": []},
        ])
        self.ok("hostkey.add", {"host": "10.0.0.1", "key_type": "ssh-ed25519", "key": "AAAA"})
        self.ok("hostkey.add", {"host": "10.0.0.1", "key_type": "ssh-rsa", "key": "AAAA"})
        self.ok("hostkey.add", {"host": "10.0.0.7", "key_type": "ssh-ed25519", "key": "AAAA"})
        listed = self.ok("hostkey.list", role="viewer")
        where = {(key["host"], key["key_type"]): key["inventories"] for key in listed["keys"]}
        both = [{"id": lab["id"], "name": "lab", "host": "web-lab"},
                {"id": prod["id"], "name": "prod", "host": "web"}]
        self.assertEqual(where[("10.0.0.1", "ssh-ed25519")], both)
        self.assertEqual(where[("10.0.0.1", "ssh-rsa")], both)
        self.assertEqual(where[("10.0.0.7", "ssh-ed25519")], [])
        self.assertEqual(listed["untrusted"], [
            {"host": "[10.0.0.2]:2222", "inventories": [{"id": prod["id"], "name": "prod", "host": "db"}]}])

    def test_the_keys_of_some_hosts_go_all_or_none(self):
        for host in ("10.0.0.1", "[10.0.0.2]:2222", "10.0.0.3"):
            for key_type in ("ssh-ed25519", "ssh-rsa"):
                self.ok("hostkey.add", {"host": host, "key_type": key_type, "key": "AAAA"})
        hosts = lambda: sorted({key["host"] for key in self.ok("hostkey.list")["keys"]})  # noqa: E731
        self.assertEqual(self.code("hostkey.remove", {"hosts": ["10.0.0.1", "10.0.0.8"]}), "not_found")
        self.assertEqual(self.code("hostkey.remove", {"hosts": ["10.0.0.1", "*"]}), "bad_request")
        self.assertEqual(self.code("hostkey.remove", {"hosts": ["10.0.0.1"], "id": 1}), "bad_request")
        self.assertEqual(self.code("hostkey.remove", {}), "bad_request")
        self.assertEqual(self.code("hostkey.remove", {"hosts": ["10.0.0.1"]}, role="operator"), "forbidden")
        self.assertEqual(len(hosts()), 3)
        removed = self.ok("hostkey.remove", {"hosts": ["10.0.0.1", "[10.0.0.2]:2222", "10.0.0.1"]})
        self.assertEqual(removed["removed"], 4)
        self.assertEqual(hosts(), ["10.0.0.3"])
        audit = self.ctx().conn.execute(
            "SELECT params FROM audit WHERE command = 'hostkey.remove' AND outcome = 'ok'").fetchall()
        self.assertIn("[10.0.0.2]:2222", audit[-1]["params"])

    def test_some_hosts_are_scanned_each_on_its_port(self):
        self.ok("hostkey.add", {"host": "10.0.0.1", "key_type": "ssh-ed25519", "key": "AAAA"})
        asked = []

        def keyscan(names, port):
            asked.append((sorted(names), port))
            return [("10.0.0.1", "ssh-ed25519", "BBBB")] if port == 22 else []

        with mock.patch.object(resources, "_keyscan", keyscan):
            result = self.ok("hostkey.scan", {"hosts": ["10.0.0.1", "[10.0.0.2]:2222"]})
            for bad in (["10.0.0.1,*"], ["[a]:0"], ["-oProxyCommand=x"]):
                self.assertEqual(self.code("hostkey.scan", {"hosts": bad}), "bad_request", bad)
            self.assertEqual(self.code("hostkey.scan", {"hosts": ["a"], "host": "b"}), "bad_request")
        self.assertEqual(asked, [(["10.0.0.1"], 22), (["10.0.0.2"], 2222)])
        self.assertEqual([(key["host"], key["state"]) for key in result["keys"]],
                         [("10.0.0.1", "changed")])
        self.assertEqual(result["unanswered"], ["10.0.0.2"])

    def test_the_keys_of_some_hosts_export_as_known_hosts(self):
        key = "AAAAC3NzaC1lZDI1NTE5AAAAIN2fabcdefghijklmnopqrstuvwxyz0123456789ABCD"
        for host in ("10.0.0.1", "[10.0.0.2]:2222", "10.0.0.3"):
            self.ok("hostkey.add", {"host": host, "key_type": "ssh-ed25519", "key": key})
        some = self.ok("hostkey.export", {"hosts": ["[10.0.0.2]:2222", "10.0.0.1", "10.0.0.9"]},
                       role="viewer")
        self.assertEqual(some["text"], f"10.0.0.1 ssh-ed25519 {key}\n[10.0.0.2]:2222 ssh-ed25519 {key}\n")
        self.assertEqual(some["keys"], 2)
        self.assertEqual(self.ok("hostkey.export", {})["keys"], 3)
        self.assertEqual(self.code("hostkey.export", {"hosts": ["a b"]}), "bad_request")

    def test_a_changed_host_key_needs_an_explicit_replacement(self):
        key = {"host": "10.0.0.2", "key_type": "ssh-ed25519"}
        self.ok("hostkey.add", {**key, "key": "AAAA"})
        self.ok("hostkey.add", {**key, "key": "AAAA"})
        self.assertEqual(self.code("hostkey.add", {**key, "key": "BBBB"}), "conflict")
        self.ok("hostkey.add", {**key, "key": "BBBB", "replace": True})
        self.assertEqual(len(self.ok("hostkey.list")["keys"]), 1)

    def test_passphrase_protected_key_goes_through_an_agent(self):
        creds = self.root / "decrypted"
        runtime = self.root / "runtime"
        creds.mkdir()
        runtime.mkdir()
        (creds / "fleet_private_key").write_text("KEY")
        self.assertFalse(runner.needs_agent(creds))
        (creds / "fleet_key_passphrase").write_text("s3cret-phrase")
        self.assertTrue(runner.needs_agent(creds))
        agent, add, env, socket = runner.agent_plan(creds, runtime)
        self.assertEqual(agent, ["/usr/bin/ssh-agent", "-D", "-a", socket])
        self.assertEqual(add[-1], str(creds / "fleet_private_key"))
        self.assertEqual(env["SSH_ASKPASS_REQUIRE"], "force")
        self.assertNotIn("s3cret-phrase", json.dumps([agent, add, env]))
        self.assertEqual(env["SSH_ASKPASS"], "/usr/libexec/cockpit-fleet/fleet-askpass")
        self.assertEqual(env["FLEET_ASKPASS_FILE"], str(creds / "fleet_key_passphrase"))
        # The key is offered by the agent, so it is not passed as a file too.
        template = self.template()
        run = self.ok("run.start", {"template_id": template["id"]})
        directory = paths.RUNS_DIR / run["id"]
        spec = json.loads((directory / "spec.json").read_text())
        argv = runner.build_argv(spec, directory, runtime, creds)
        self.assertNotIn("--private-key", argv)

    def test_migration_moves_the_single_vault_into_the_list(self):
        import sqlite3

        from cockpit_fleet import db
        path = self.root / "old.db"
        with mock.patch.object(db, "MIGRATIONS", db.MIGRATIONS[:2]):
            conn = db.connect(path)
        conn.execute("INSERT INTO credentials (id, name, kind, created_at) VALUES ('c1', 'v', 'vault', 1)")
        conn.execute("INSERT INTO projects (id, name, kind, created_at) VALUES ('p1', 'p', 'git', 1)")
        conn.execute("INSERT INTO inventories (id, name, kind, created_at) VALUES ('i1', 'i', 'managed', 1)")
        conn.execute("INSERT INTO templates (id, name, project_id, playbook, inventory_id,"
                     " vault_credential_id, created_at, updated_at)"
                     " VALUES ('t1', 't', 'p1', 'site.yml', 'i1', 'c1', 1, 1)")
        conn.close()
        conn = db.connect(path)
        self.addCleanup(conn.close)
        self.assertEqual(db.schema_version(conn), len(db.MIGRATIONS))
        rows = conn.execute("SELECT template_id, credential_id, position FROM template_vaults")
        self.assertEqual([tuple(row) for row in rows], [("t1", "c1", 0)])
        self.assertIsInstance(conn, sqlite3.Connection)


class AskpassTest(unittest.TestCase):
    HELPER = Path(__file__).resolve().parents[1] / "libexec" / "fleet-askpass"

    def ask(self, prompt, **env):
        import subprocess
        return subprocess.run([str(self.HELPER), prompt], env={"PATH": "/usr/bin:/bin", **env},
                              capture_output=True, text=True, check=True).stdout

    def test_prints_the_secret_or_the_user_name_depending_on_the_question(self):
        with tempfile.TemporaryDirectory() as tmp:
            secret = Path(tmp) / "secret"
            secret.write_text("s3cret")
            env = {"FLEET_ASKPASS_FILE": str(secret), "FLEET_ASKPASS_USER": "deploy"}
            self.assertEqual(self.ask("Enter passphrase for key '/x':", **env), "s3cret")
            self.assertEqual(self.ask("Password for 'https://deploy@example.org':", **env), "s3cret")
            self.assertEqual(self.ask("Username for 'https://example.org':", **env), "deploy\n")


class SnapshotTest(unittest.TestCase):
    def test_symlinks_are_copied_as_links_and_git_is_left_out(self):
        with tempfile.TemporaryDirectory() as tmp:
            tree, copy = Path(tmp) / "tree", Path(tmp) / "copy"
            (tree / "roles" / "a").mkdir(parents=True)
            (tree / ".git").mkdir()
            (tree / ".git" / "HEAD").write_text("x")
            (tree / "roles" / "a" / "main.yml").write_text("task")
            os.symlink("/etc/shadow", tree / "leak")
            os.symlink("roles", tree / "linked-dir")
            jobs.snapshot(tree, copy)
            self.assertEqual((copy / "roles" / "a" / "main.yml").read_text(), "task")
            self.assertFalse((copy / ".git").exists())
            self.assertTrue((copy / "leak").is_symlink())
            self.assertEqual(os.readlink(copy / "leak"), "/etc/shadow")
            self.assertTrue((copy / "linked-dir").is_symlink())

    def test_a_tree_reached_through_a_link_is_not_copied(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            (root / "elsewhere").mkdir()
            (root / "elsewhere" / "fleet.db").write_text("not the project's")
            (root / "tree").symlink_to(root / "elsewhere")
            with self.assertRaises(Conflict):
                jobs.snapshot(root / "tree", root / "copy")
            (root / "src").mkdir()
            (root / "src" / "sub").symlink_to(root / "elsewhere")
            with self.assertRaises(Conflict):
                jobs.snapshot(root / "src" / "sub" , root / "copy2")
            self.assertFalse((root / "copy" / "fleet.db").exists())

    @unittest.skipIf(os.geteuid() == 0, "root reads everything")
    def test_what_cannot_be_read_is_left_out_and_told_in_the_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            tree, run = Path(tmp) / "tree", Path(tmp) / "run"
            (tree / "logs").mkdir(parents=True)
            (tree / "logs" / "a.log").write_text("x")
            (tree / "reports").mkdir()
            (tree / "reports" / "secret.log").write_text("x")
            (tree / "site.yml").write_text("play")
            # Readable but not searchable: its names are listed, nothing of them is read.
            (tree / "tools").mkdir()
            (tree / "tools" / "x").write_text("x")
            (tree / "logs").chmod(0o000)
            (tree / "reports" / "secret.log").chmod(0o000)
            (tree / "tools").chmod(0o400)
            try:
                skipped = jobs.snapshot(tree, run / "project")
            finally:
                (tree / "logs").chmod(0o700)
                (tree / "tools").chmod(0o700)
            self.assertEqual(skipped, ["logs/", "reports/secret.log", "tools/x"])
            self.assertEqual((run / "project" / "site.yml").read_text(), "play")
            self.assertFalse((run / "project" / "reports" / "secret.log").exists())
            self.assertEqual((run / "stdout.log").read_text().splitlines(), [
                "fleet: 3 paths of the project were left out of this run:"
                " the service account cannot read them",
                "  logs/", "  reports/secret.log", "  tools/x"])
            # The collections of a project are told apart from the project.
            (tree / "logs").chmod(0o000)
            try:
                jobs.snapshot(tree, Path(tmp) / "c" / "collections", "collections")
            finally:
                (tree / "logs").chmod(0o700)
            self.assertEqual((Path(tmp) / "c" / "stdout.log").read_text().splitlines()[0],
                             "fleet: 2 paths of the collections were left out of this run:"
                             " the service account cannot read them")
            # Nothing is said of a project read whole.
            (tree / "reports" / "secret.log").chmod(0o600)
            self.assertEqual(jobs.snapshot(tree, Path(tmp) / "whole" / "project"), [])
            self.assertFalse((Path(tmp) / "whole" / "stdout.log").exists())

    def test_oversized_project_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            tree = Path(tmp) / "tree"
            tree.mkdir()
            for index in range(5):
                (tree / f"f{index}").write_text("x")
            with mock.patch.object(jobs, "MAX_PROJECT_FILES", 3), self.assertRaises(Conflict):
                jobs.snapshot(tree, Path(tmp) / "copy")


class RunnerPhase2Test(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.run = Path(self.tmp.name) / "run"
        self.runtime = Path(self.tmp.name) / "runtime"
        (self.run / "project" / "roles").mkdir(parents=True)
        self.runtime.mkdir()
        self.addCleanup(self.tmp.cleanup)

    def test_project_config_is_filtered(self):
        (self.run / "project" / "ansible.cfg").write_text(
            "[defaults]\n"
            "collections_path = .:/usr/share/evil:../outside\n"
            "roles_path = roles:/etc\n"
            "vault_password_file = .vault-pass\n"
            "callback_plugins = /tmp/x\n"
            "host_key_checking = False\n"
            "inventory = hosts\n"
            "gathering = smart\n"
            "[ssh_connection]\n"
            "pipelining = True\n"
            "ssh_args = -o StrictHostKeyChecking=no\n"
            "[privilege_escalation]\n"
            "become = True\n"
        )
        text, collections = runner.generate_config(self.run / "project")
        project = str((self.run / "project").resolve())
        self.assertEqual(collections, [project])
        self.assertIn(f"roles_path = {project}/roles\n", text)
        self.assertIn("gathering = smart", text)
        self.assertIn("pipelining = True", text)
        self.assertIn("become = True", text)
        for forbidden in ("vault_password_file", "callback_plugins", "host_key_checking",
                          "ssh_args", "inventory", "/usr/share/evil", "/etc", "outside"):
            self.assertNotIn(forbidden, text)

    def test_continuation_lines_do_not_smuggle_sections_or_keys(self):
        (self.run / "project" / "ansible.cfg").write_text(
            "[defaults]\n"
            "timeout = 10\n"
            "  [ssh_connection]\n"
            "  ssh_args = -o ProxyCommand=x\n"
            "  [defaults]\n"
            "  callback_plugins = /somewhere\n"
            "roles_path = roles\n  :/etc\n"
            "gathering = smart\n"
        )
        text, _collections = runner.generate_config(self.run / "project")
        self.assertIn("gathering = smart", text)
        for forbidden in ("timeout", "ssh_connection", "ProxyCommand", "callback_plugins",
                          "roles_path", "/etc"):
            self.assertNotIn(forbidden, text)

    def test_missing_or_broken_project_config_gives_an_empty_one(self):
        self.assertEqual(runner.generate_config(self.run / "project"), ("[defaults]\n", []))
        (self.run / "project" / "ansible.cfg").write_text("not an ini file [[[")
        self.assertEqual(runner.generate_config(self.run / "project"), ("[defaults]\n", []))

    def test_sync_commands_cannot_be_given_options_or_local_transports(self):
        spec = {"kind": "sync", "url": "https://example.org/a.git", "ref": "main"}
        commands, env = runner.build_sync(spec, self.run, self.runtime, None)
        fetch = commands[1]
        self.assertEqual(fetch[-3:], ["--", "https://example.org/a.git", "main"])
        self.assertIn("--no-recurse-submodules", fetch)
        self.assertEqual(env["GIT_ALLOW_PROTOCOL"], "https:ssh")
        self.assertEqual(env["GIT_CONFIG_GLOBAL"], "/dev/null")
        self.assertIn("StrictHostKeyChecking=yes", env["GIT_SSH_COMMAND"])
        for command in commands:
            self.assertIn("core.hooksPath=/dev/null", command)
        for bad in ({"url": "file:///x"}, {"url": "--upload-pack=x"}, {"ref": "--x"}, {"ref": None}):
            with self.assertRaises(BadRequest, msg=bad):
                runner.build_sync({**spec, **bad}, self.run, self.runtime, None)

    def test_sync_report_names_the_reference_and_the_commit(self):
        spec = {"kind": "sync", "url": "https://example.org/a.git", "ref": "main"}
        report = runner.build_sync_report(spec, self.run)
        self.assertEqual(report[-1], "--format=Fetched main: revision %H%n%cd  %s")
        self.assertIn(str(self.run / "checkout"), report)
        self.assertIn("core.hooksPath=/dev/null", report)
        with self.assertRaises(BadRequest):
            runner.build_sync_report({**spec, "ref": "--x"}, self.run)

    def test_sync_token_is_read_by_a_helper_never_put_in_argv_or_env(self):
        creds = Path(self.tmp.name) / "creds"
        creds.mkdir()
        (creds / "fleet_git_token").write_text("s3cret-token")
        spec = {"kind": "sync", "url": "https://example.org/a.git", "ref": "main", "user": "deploy"}
        commands, env = runner.build_sync(spec, self.run, self.runtime, creds)
        self.assertNotIn("s3cret-token", json.dumps([commands, env]))
        self.assertEqual(env["GIT_ASKPASS"], "/usr/libexec/cockpit-fleet/fleet-askpass")
        self.assertEqual(env["FLEET_ASKPASS_USER"], "deploy")
        self.assertEqual(env["FLEET_ASKPASS_FILE"], str(creds / "fleet_git_token"))
        # Not handed to a host a redirect names; without a token, redirects are followed.
        for command in commands:
            self.assertIn("http.followRedirects=false", command)
        commands, _env = runner.build_sync(spec, self.run, self.runtime, None)
        self.assertNotIn("http.followRedirects=false", commands[1])
        # Nothing executable is written to the scratch directory: it is noexec.
        self.assertEqual([p.name for p in self.runtime.iterdir() if p.is_file()], [])

    def test_inventory_listing_command(self):
        (self.run / "inventory").mkdir()
        (self.run / "inventory" / "hosts.yml").write_text("")
        spec = {"kind": "inventory", "inventory": "hosts.yml", "inventory_source": "managed"}
        argv = runner.build_inventory_argv(spec, self.run, self.runtime, None)
        self.assertEqual(argv[:3], ["/usr/bin/ansible-inventory", "--inventory",
                                    str((self.run / "inventory" / "hosts.yml").resolve())])
        # The listing holds the variables, vaulted ones decrypted: never on disk.
        self.assertEqual(argv[-2:], ["--output", str(self.runtime / runner.LISTING)])
        with self.assertRaises(BadRequest):
            runner.build_inventory_argv({**spec, "inventory": "../project/x"}, self.run,
                                        self.runtime, None)

    def test_groups_nested_deep_and_shared_are_read_at_once(self):
        # Each layer's two groups both have the next layer's two as children:
        # 2**40 paths to the host at the bottom.
        listing = {"all": {"children": ["g0a", "g0b"]}, "_meta": {"hostvars": {}}}
        for layer in range(40):
            children = [f"g{layer + 1}a", f"g{layer + 1}b"] if layer < 39 else []
            for side in "ab":
                listing[f"g{layer}{side}"] = {"children": children}
        listing["g39a"]["hosts"] = ["pc1"]
        listing["g20b"]["children"] = [*listing["g20b"]["children"], "g0a"]  # a cycle
        started = time.monotonic()
        hosts = jobs.parse_inventory(listing)
        self.assertLess(time.monotonic() - started, 5)
        self.assertEqual([host["name"] for host in hosts], ["pc1"])
        self.assertEqual(len(hosts[0]["groups"]), 79)  # all but g39b, beside it

    def test_inventory_listing_reduced(self):
        listing = {
            "_meta": {"hostvars": {
                "pc1": {"ansible_host": "10.0.0.1", "ansible_port": 2222,
                        "ansible_connection": "ssh", "ansible_password": "secret"},
                "pc2": {"license_key": "secret"}}},
            "all": {"children": ["ungrouped", "lab"], "vars": {"token": "secret"}},
            "lab": {"hosts": ["pc1", "pc2"], "vars": {"key": "secret"}},
            "ungrouped": {"hosts": ["solo"]},
        }
        reduced = runner.listing_hosts(listing)
        self.assertNotIn("secret", json.dumps(reduced))
        self.assertEqual(reduced["_meta"]["hostvars"]["pc1"],
                         {"ansible_host": "10.0.0.1", "ansible_port": 2222,
                          "ansible_connection": "ssh"})
        self.assertEqual(reduced["lab"], {"hosts": ["pc1", "pc2"]})
        self.assertEqual(jobs.parse_inventory(reduced), jobs.parse_inventory(listing))
        odd = runner.listing_hosts({"_meta": {"hostvars": {"pc3": "secret"}}})
        self.assertEqual(odd, {"_meta": {"hostvars": {}}})
        with self.assertRaises(ValueError):
            runner.listing_hosts([])


if __name__ == "__main__":
    unittest.main()


class FleetRunErrorTest(unittest.TestCase):
    """What fleet-run keeps of an error that stopped a run is masked."""

    def test_the_error_kept_in_result_json_is_masked(self):
        import importlib.machinery
        import importlib.util
        source = Path(__file__).resolve().parents[1] / "libexec" / "fleet-run"
        loader = importlib.machinery.SourceFileLoader("fleet_run_under_test", str(source))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        module = importlib.util.module_from_spec(spec)
        # Nothing written beside it: backend/libexec is installed as it is.
        with mock.patch.object(sys, "dont_write_bytecode", True):
            loader.exec_module(module)
        with tempfile.TemporaryDirectory() as root:
            runs = Path(root) / "runs"
            (runs / "r-0123456789ab").mkdir(parents=True)
            (runs / "r-0123456789ab" / "spec.json").write_text('{"kind": "playbook"}')

            def failing(*_args):
                raise ValueError("cannot read hunter2 back")

            with mock.patch.object(module, "RUNS_DIR", runs), \
                    mock.patch.object(module, "run_job", failing), \
                    mock.patch.object(module.runner, "secret_values", lambda _d: [b"hunter2"]), \
                    mock.patch.object(module.runner, "usage", lambda: {}), \
                    mock.patch.object(module.signal, "signal"), \
                    mock.patch.dict(os.environ, {"RUNTIME_DIRECTORY": root,
                                                 "CREDENTIALS_DIRECTORY": root}), \
                    mock.patch.object(sys, "stdout", io.TextIOWrapper(io.BytesIO())):
                self.assertEqual(module.main(["fleet-run", "r-0123456789ab"]), 2)
            result = json.loads((runs / "r-0123456789ab" / "result.json").read_text())
            log = (runs / "r-0123456789ab" / "stdout.log").read_bytes()
        self.assertEqual(result["error"], "cannot read ******** back")
        self.assertNotIn(b"hunter2", log)


class LastStatsTest(unittest.TestCase):
    def test_the_stats_of_many_hosts_are_read_whole(self):
        hosts = {f"host{n:05}.lab.example": {"ok": 12, "changed": 3, "failures": 0,
                                              "unreachable": 0, "skipped": 4}
                 for n in range(5000)}
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            line = json.dumps({"event": "stats", "hosts": hosts, "artifacts": {"a": 1}})
            self.assertGreater(len(line), 256 * 1024)
            (directory / "events.jsonl").write_text('{"event": "x"}\n' * 3 + line + "\n")
            self.assertEqual(len(jobs._stats(directory)), 5000)
            self.assertEqual(jobs._artifacts(directory), '{"a": 1}')

    def test_the_last_line(self):
        for data, last in ((b"", b""), (b"\n", b""), (b"a", b"a"), (b"a\nbb\n", b"bb"),
                           (b"a\n" + b"b" * 10 + b"\n", b"b" * 10), (b"x" * 25, b"x" * 25)):
            self.assertEqual(jobs._last_line(io.BytesIO(data), chunk=4), last, data)
        with mock.patch.object(jobs, "MAX_STATS_LINE", 8):
            self.assertEqual(jobs._last_line(io.BytesIO(b"a\n" + b"y" * 20), chunk=4), b"")
