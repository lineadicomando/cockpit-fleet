# SPDX-License-Identifier: LGPL-2.1-or-later
# It runs on the nodes, with Python 3.6 or later: nothing newer is used.

DOCUMENTATION = r"""
module: processes
short_description: The processes running on the node
description:
  - Lists the node's processes with their parent, user, state, CPU, memory,
    start and command line, the busiest first. Read from C(/proc).
  - The same module exists for Windows, M(lineadicomando.fleet.win_processes),
    with the same parameters and the same results; the action of the same
    name as this module chooses between the two by the shell of the host.
  - It changes nothing. Without become, another user's command line may be
    hidden (a C(/proc) mounted with C(hidepid)): then it is null.
options:
  name:
    description: Only processes whose name holds this, in any case.
    type: str
  pid:
    description: Only this process and its descendants.
    type: int
  ansible:
    description:
      - Only the processes of Ansible's tasks running on the node and their
        descendants, less this module's own: what a task that seems stuck
        is doing.
    type: bool
    default: false
  limit:
    description: How many processes to return, from 1 to 200.
    type: int
    default: 20
  interval:
    description: Seconds over which CPU is measured, from 0.1 to 5.
    type: float
    default: 1.0
author:
  - Alessandro Gagliano
"""

EXAMPLES = r"""
- name: What Ansible's tasks are doing on pc101
  lineadicomando.fleet.processes:
    ansible: true
"""

RETURN = r"""
processes:
  description: "The processes, the busiest first: C(pid), C(ppid), C(name), C(user),
    C(state) (null on Windows), C(cpu) (percent of one CPU), C(cpu_seconds),
    C(memory) (resident bytes), C(started) (seconds since the epoch), C(command)
    (at most 1024 characters, null when hidden)."
  type: list
  returned: always
matched:
  description: How many processes matched, before the limit.
  type: int
  returned: always
"""

import os
import pwd
import time

from ansible.module_utils.basic import AnsibleModule

MAX_LIMIT = 200
MAX_COMMAND = 1024
# What a shell of Ansible's carries on its line: a module copied to the node,
# a become; and the end of every command Ansible sends.
ANSIBLE_MARKS = ("AnsiballZ_", "BECOME-SUCCESS-")
ANSIBLE_END = "&& sleep 0"
# The shells Ansible may start them with; not its ssh on a controller that
# manages itself, whose line carries the same marks.
SHELLS = ("sh", "bash", "dash", "ash", "ksh", "zsh")
STATES = {"R": "running", "S": "sleeping", "D": "disk", "Z": "zombie", "T": "stopped",
          "t": "traced", "I": "idle", "X": "dead", "P": "parked", "W": "paging"}


def read_stat(proc, pid):
    """name, state, ppid, CPU ticks and start ticks of a process, or None."""
    try:
        with open(os.path.join(proc, str(pid), "stat"), "rb") as handle:
            data = handle.read().decode("utf-8", "replace")
    except OSError:
        return None
    # The name is between parentheses and may hold any of them.
    open_at, close_at = data.find("("), data.rfind(")")
    if open_at < 0 or close_at < open_at:
        return None
    fields = data[close_at + 2:].split()
    try:
        return {"name": data[open_at + 1:close_at], "state": fields[0], "ppid": int(fields[1]),
                "ticks": int(fields[11]) + int(fields[12]), "start": int(fields[19])}
    except (IndexError, ValueError):
        return None


def read_command(proc, pid):
    try:
        with open(os.path.join(proc, str(pid), "cmdline"), "rb") as handle:
            data = handle.read(MAX_COMMAND * 4)
    except OSError:
        return None
    if not data:
        return None
    return data.rstrip(b"\0").replace(b"\0", b" ").decode("utf-8", "replace")[:MAX_COMMAND]


def read_status(proc, pid):
    """uid and resident pages of a process, from its status."""
    uid, rss = None, 0
    try:
        with open(os.path.join(proc, str(pid), "status")) as handle:
            for line in handle:
                if line.startswith("Uid:"):
                    uid = int(line.split()[1])
                elif line.startswith("VmRSS:"):
                    rss = int(line.split()[1]) * 1024
    except (OSError, ValueError, IndexError):
        pass
    return uid, rss


def boot_time(proc):
    try:
        with open(os.path.join(proc, "stat")) as handle:
            for line in handle:
                if line.startswith("btime "):
                    return int(line.split()[1])
    except (OSError, ValueError):
        pass
    return None


def pids(proc):
    return [int(entry) for entry in os.listdir(proc) if entry.isdigit()]


def snapshot(proc):
    found = {}
    for pid in pids(proc):
        stat = read_stat(proc, pid)
        if stat is not None:
            found[pid] = stat
    return found


def descendants(parents, roots):
    """roots and every process under them, by a map pid -> ppid."""
    children = {}
    for pid, ppid in parents.items():
        children.setdefault(ppid, []).append(pid)
    found, todo = set(), list(roots)
    while todo:
        pid = todo.pop()
        if pid in found:
            continue
        found.add(pid)
        todo.extend(children.get(pid, ()))
    return found


def ancestors(parents, pid):
    found = set()
    while pid and pid not in found:
        found.add(pid)
        pid = parents.get(pid)
    return found


def ansible_shell(command):
    words = (command or "").split(" ", 2)
    if len(words) < 3 or os.path.basename(words[0]) not in SHELLS or words[1] != "-c":
        return False
    return command.endswith(ANSIBLE_END) or any(mark in command for mark in ANSIBLE_MARKS)


def ansible_processes(parents, commands, own):
    """The processes of Ansible's tasks, less those of this module: own is
    its pid, whose shell and whose descendants are left out."""
    mine = ancestors(parents, own) | descendants(parents, [own])
    roots = [pid for pid, command in commands.items() if ansible_shell(command)]
    # The shell of this module is an ancestor of it: its subtree is its own.
    mine |= descendants(parents, [pid for pid in roots if pid in mine])
    return descendants(parents, roots) - mine


def user_name(uid, names):
    if uid is None:
        return None
    if uid not in names:
        try:
            names[uid] = pwd.getpwuid(uid).pw_name
        except KeyError:
            names[uid] = str(uid)
    return names[uid]


def list_processes(proc, name=None, pid=None, ansible=False, limit=20, interval=1.0, own=None,
                   sleep=time.sleep):
    first = snapshot(proc)
    started = time.time()
    sleep(interval)
    second = snapshot(proc)
    elapsed = max(time.time() - started, interval) or 1.0
    ticks = os.sysconf("SC_CLK_TCK")
    boot = boot_time(proc)
    parents = {key: stat["ppid"] for key, stat in second.items()}
    chosen = set(second)
    if pid is not None:
        chosen &= descendants(parents, [pid])
    commands = {}
    if ansible:
        commands = {key: read_command(proc, key) for key in second}
        chosen &= ansible_processes(parents, commands, os.getpid() if own is None else own)
    if name:
        wanted = name.lower()
        chosen = {key for key in chosen if wanted in second[key]["name"].lower()}
    rows = []
    for key in chosen:
        stat = second[key]
        before = first.get(key)
        used = stat["ticks"] - before["ticks"] if before and before["start"] == stat["start"] \
            else stat["ticks"]
        rows.append((round(100.0 * used / ticks / elapsed, 1), key))
    rows.sort(key=lambda row: (-row[0], row[1]))
    names = {}
    result = []
    for cpu, key in rows[:limit]:
        stat = second[key]
        uid, rss = read_status(proc, key)
        result.append({
            "pid": key, "ppid": stat["ppid"], "name": stat["name"], "user": user_name(uid, names),
            "state": STATES.get(stat["state"], stat["state"]), "cpu": cpu,
            "cpu_seconds": round(stat["ticks"] / ticks, 2), "memory": rss,
            "started": round(boot + stat["start"] / ticks, 2) if boot is not None else None,
            "command": commands[key] if key in commands else read_command(proc, key),
        })
    return result, len(rows)


def main():
    module = AnsibleModule(
        argument_spec={
            "name": {"type": "str"},
            "pid": {"type": "int"},
            "ansible": {"type": "bool", "default": False},
            "limit": {"type": "int", "default": 20},
            "interval": {"type": "float", "default": 1.0},
        },
        supports_check_mode=True,
    )
    params = module.params
    if not 1 <= params["limit"] <= MAX_LIMIT:
        module.fail_json(msg="limit must be from 1 to %d" % MAX_LIMIT)
    if not 0.1 <= params["interval"] <= 5:
        module.fail_json(msg="interval must be from 0.1 to 5 seconds")
    try:
        found, matched = list_processes("/proc", name=params["name"], pid=params["pid"],
                                        ansible=params["ansible"], limit=params["limit"],
                                        interval=params["interval"])
    except OSError as error:
        module.fail_json(msg="cannot read /proc: %s" % error)
    module.exit_json(changed=False, processes=found, matched=matched)


if __name__ == "__main__":
    main()
