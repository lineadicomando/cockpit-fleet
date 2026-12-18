"""The module lineadicomando.fleet.processes on Linux, on a /proc of files and
on the real one."""

import importlib.util
import os
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

MODULE = (Path(__file__).resolve().parents[2] / "collection/ansible_collections/lineadicomando/fleet"
          / "plugins/modules/processes.py")

# The module imports Ansible, which the tests do not require.
try:
    _spec = importlib.util.spec_from_file_location("fleet_processes_module", MODULE)
    processes = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(processes)
except ImportError:
    processes = None


def write_process(proc: Path, pid: int, name: str, ppid: int, ticks: int, command: str,
                  state: str = "S", uid: int = 0, start: int = 100):
    folder = proc / str(pid)
    folder.mkdir(exist_ok=True)
    fields = [state, str(ppid)] + ["0"] * 9 + [str(ticks), "0"] + ["0"] * 6 + [str(start)]
    (folder / "stat").write_text(f"{pid} ({name}) {' '.join(fields)} 0 0\n")
    (folder / "cmdline").write_bytes(command.replace(" ", "\0").encode() + b"\0")
    (folder / "status").write_text(f"Name:\t{name}\nUid:\t{uid}\t{uid}\t{uid}\t{uid}\n"
                                   "VmRSS:\t    2048 kB\n")


@unittest.skipIf(processes is None, "ansible is not installed")
class FakeProcTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.proc = Path(self.tmp.name)
        (self.proc / "stat").write_text("cpu 1 2 3\nbtime 1700000000\n")
        self.tree = [
            (1, "systemd", 0, 10, "/sbin/init"),
            (10, "sshd", 1, 10, "sshd: tester"),
            # A task that seems stuck: its shell, its module, what it runs.
            (20, "sh", 10, 0, "/bin/sh -c /usr/bin/python3 && sleep 0"),
            (21, "python3", 20, 5, "/usr/bin/python3"),
            (22, "apt-get", 21, 0, "apt-get install -y x"),
            # This module, through become.
            (30, "sh", 10, 0, "/bin/sh -c sudo -u root /bin/sh -c 'echo BECOME-SUCCESS-abc ; /usr/bin/python3' && sleep 0"),
            (31, "sudo", 30, 0, "sudo -u root /bin/sh -c echo BECOME-SUCCESS-abc"),
            (32, "sh", 31, 0, "/bin/sh -c echo BECOME-SUCCESS-abc ; /usr/bin/python3"),
            (33, "python3", 32, 0, "/usr/bin/python3"),
            (40, "Web (Content)", 1, 0, "firefox -contentproc"),
            # A controller that manages itself: its ssh carries the same marks.
            (41, "ssh", 1, 0, "ssh -C 127.0.0.1 /bin/sh -c '/usr/bin/python3 && sleep 0'"),
            (42, "sleep", 1, 0, "/bin/sleep 0"),
        ]
        for pid, name, ppid, ticks, command in self.tree:
            write_process(self.proc, pid, name, ppid, ticks, command)

    def run_module(self, **params):
        def sleep(_seconds):
            # CPU used meanwhile: apt-get one second of one CPU, firefox half.
            ticks = os.sysconf("SC_CLK_TCK")
            write_process(self.proc, 22, "apt-get", 21, ticks, "apt-get install -y x", state="D")
            write_process(self.proc, 40, "Web (Content)", 1, ticks // 2, "firefox -contentproc",
                          uid=os.getuid())
        return processes.list_processes(str(self.proc), interval=1.0, own=33, sleep=sleep,
                                        **params)

    def test_the_busiest_first_with_every_field(self):
        found, matched = self.run_module(limit=2)
        self.assertEqual(matched, len(self.tree))
        self.assertEqual([row["pid"] for row in found], [22, 40])
        apt = found[0]
        ticks = os.sysconf("SC_CLK_TCK")
        self.assertEqual((apt["ppid"], apt["name"], apt["user"], apt["state"], apt["memory"],
                          apt["command"], apt["cpu_seconds"], apt["started"]),
                         (21, "apt-get", "root", "disk", 2048 * 1024, "apt-get install -y x",
                          1.0, round(1700000000 + 100 / ticks, 2)))
        self.assertTrue(99 <= apt["cpu"] <= 100, apt["cpu"])
        self.assertEqual(found[1]["name"], "Web (Content)")

    def test_the_tasks_of_ansible_less_this_module(self):
        found, matched = self.run_module(ansible=True)
        self.assertEqual(sorted(row["pid"] for row in found), [20, 21, 22])
        self.assertEqual(matched, 3)

    def test_by_name_and_under_a_process(self):
        self.assertEqual([row["pid"] for row in self.run_module(name="CONTENT")[0]], [40])
        self.assertEqual(sorted(row["pid"] for row in self.run_module(pid=30)[0]), [30, 31, 32, 33])
        self.assertEqual([row["pid"] for row in self.run_module(pid=20, name="apt")[0]], [22])
        self.assertEqual(self.run_module(pid=999), ([], 0))

    def test_a_process_gone_or_hidden_is_left_out_or_null(self):
        (self.proc / "21" / "cmdline").write_bytes(b"")
        (self.proc / "99").mkdir()
        found = {row["pid"]: row for row in self.run_module(limit=200)[0]}
        self.assertNotIn(99, found)
        self.assertIsNone(found[21]["command"])

    def test_a_long_command_line_is_cut(self):
        write_process(self.proc, 50, "x", 1, 0, "y" * 5000)
        self.assertEqual(len(self.run_module(name="x", limit=200)[0][0]["command"]), 1024)


@unittest.skipIf(processes is None or not os.path.exists("/proc/self/stat"), "no /proc")
class RealProcTest(unittest.TestCase):
    def test_a_marked_shell_and_its_child_are_found(self):
        shell = subprocess.Popen(["/bin/sh", "-c", "sleep 30 && sleep 0"])
        self.addCleanup(shell.wait)
        self.addCleanup(shell.kill)
        # The module stands for a sibling: the shell is not its own.
        module = subprocess.Popen(["/bin/sleep", "30"])
        self.addCleanup(module.wait)
        self.addCleanup(module.kill)
        time.sleep(0.2)
        found, _ = processes.list_processes("/proc", ansible=True, limit=200, interval=0.1,
                                            own=module.pid)
        self.assertNotIn(module.pid, [row["pid"] for row in found])
        ours = {row["pid"]: row for row in found if row["pid"] == shell.pid or row["ppid"] == shell.pid}
        self.assertIn(shell.pid, ours)
        self.assertEqual(ours[shell.pid]["user"], __import__("pwd").getpwuid(os.getuid()).pw_name)
        self.assertTrue(any(row["name"] == "sleep" for row in ours.values()), ours)
        self.assertAlmostEqual(ours[shell.pid]["started"], time.time(), delta=5)


if __name__ == "__main__":
    unittest.main()
