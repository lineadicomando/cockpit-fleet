import importlib.util
import unittest
from pathlib import Path

PLUGIN = (Path(__file__).resolve().parents[2] / "collection/ansible_collections/lineadicomando/fleet"
          / "plugins/callback/events.py")

# The plugin imports Ansible, which the tests do not require.
try:
    _spec = importlib.util.spec_from_file_location("fleet_events_callback", PLUGIN)
    events = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(events)
except ImportError:
    events = None


@unittest.skipIf(events is None, "ansible is not installed")
class MaskTest(unittest.TestCase):
    def test_secrets_are_masked_in_values_at_any_depth_not_in_field_names(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "fleet_become_password").write_text("hunter2\n")
            (Path(tmp) / "fleet_survey_0").write_text('host\nwith "quotes"\nabc\n')
            (Path(tmp) / "other").write_text("not-a-secret\n")
            secrets = events.read_secrets(tmp)
        self.assertEqual(secrets, ['with "quotes"', "hunter2", "host"])
        event = {"host": "web01", "result": {"msg": 'pw hunter2 with "quotes"', "n": 3,
                                             "list": ["hunter2", {"hunter2": "abc not-a-secret"}]}}
        self.assertEqual({key: events.mask(value, secrets) for key, value in event.items()}, {
            "host": "web01", "result": {"msg": "pw ******** ********", "n": 3,
                                        "list": ["********", {"********": "abc not-a-secret"}]}})
        self.assertEqual(events.read_secrets(None), [])


@unittest.skipIf(events is None, "ansible is not installed")
class UnifiedDiffTest(unittest.TestCase):
    def test_before_and_after_become_a_unified_diff(self):
        text = events.unified_diff({"before": "a\nb\n", "after": "a\nc", "before_header": "/etc/x",
                                    "after_header": "/etc/x"})
        self.assertEqual(text, "--- before: /etc/x\n+++ after: /etc/x\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n"
                               "\\ No newline at end of file\n")

    def test_nothing_changed_is_no_diff(self):
        self.assertEqual(events.unified_diff({"before": "a\n", "after": "a\n"}), "")
        self.assertEqual(events.unified_diff([]), "")
        self.assertEqual(events.unified_diff(["not a diff", 3]), "")

    def test_structures_are_compared_as_json(self):
        text = events.unified_diff([{"before": {"state": "absent"}, "after": {"state": "present"}}])
        self.assertIn('-    "state": "absent"\n+    "state": "present"\n', text)
        self.assertTrue(text.startswith("--- before\n+++ after\n"))

    def test_a_file_that_did_not_exist(self):
        text = events.unified_diff({"before": None, "after": "new\n"})
        self.assertIn("@@ -0,0 +1 @@\n+new\n", text)

    def test_prepared_diffs_and_skipped_ones(self):
        text = events.unified_diff([{"prepared": "-x\n+y"}, {"dst_larger": 104448}, {"src_binary": True}])
        self.assertEqual(text, "-x\n+y\ndiff skipped: destination file size is greater than 104448\n"
                               "diff skipped: source file appears to be binary\n")

    def test_the_whole_text_is_compared_before_any_cut(self):
        before = "".join(f"line {n}\n" for n in range(5000))
        text = events.unified_diff({"before": before, "after": before.replace("line 4990\n", "changed\n")})
        self.assertIn("-line 4990\n+changed\n", text)
        self.assertLess(len(text), 400)


@unittest.skipIf(events is None, "ansible is not installed")
class StatsTest(unittest.TestCase):
    def emitted(self, custom):
        import io
        import json

        class Stats:
            processed = {"a": 1}

            def summarize(self, host):
                return {"ok": 1}

        stats = Stats()
        stats.custom = custom
        plugin = events.CallbackModule()
        plugin._out = io.StringIO()
        plugin.v2_playbook_on_stats(stats)
        return json.loads(plugin._out.getvalue())

    def test_what_set_stats_set_for_the_run_goes_with_the_stats(self):
        event = self.emitted({"_run": {"version": "1.2"}, "a": {"per_host": True}})
        self.assertEqual((event["event"], event["hosts"], event["artifacts"]),
                         ("stats", {"a": {"ok": 1}}, {"version": "1.2"}))
        self.assertNotIn("artifacts", self.emitted({}))


@unittest.skipIf(events is None, "ansible is not installed")
class RunnerStartTest(unittest.TestCase):
    def test_a_host_starting_a_task_is_not_an_outcome(self):
        import io
        import json

        class Host:
            def get_name(self):
                return "web01"

        class Task:
            _uuid = "t1"

        plugin = events.CallbackModule()
        plugin._out = io.StringIO()
        plugin.v2_runner_on_start(Host(), Task())
        event = json.loads(plugin._out.getvalue())
        self.assertEqual((event["event"], event["host"], event["task_uuid"]),
                         ("runner_start", "web01", "t1"))
        self.assertIsInstance(event["ts"], float)


@unittest.skipIf(events is None, "ansible is not installed")
class TrimTest(unittest.TestCase):
    def test_a_secret_across_the_cut_is_masked_whole(self):
        plugin = events.CallbackModule()
        plugin._secrets = ["hunter2-secret"]
        plugin._max_string = 10
        self.assertEqual(plugin._trim("abcdefhunter2-secret"), "abcdef****…")
        self.assertNotIn("hunt", plugin._trim(["xxxxxxxhunter2-secret"])[0])


@unittest.skipIf(events is None, "ansible is not installed")
class OutputTest(unittest.TestCase):
    def test_output_that_is_not_utf8_is_written_replaced_not_lost(self):
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "events.jsonl"
            plugin = events.CallbackModule()
            plugin._secrets = []
            plugin._out = events.open_events(path)
            # How Ansible carries the byte 0xe8 of a file in Latin-1.
            plugin._emit("host_ok", host="web01", result={"stdout": "caff\udce8"})
            plugin._out.close()
            [line] = path.read_text(encoding="utf-8").splitlines()
        self.assertEqual(json.loads(line)["result"]["stdout"], "caff?")
