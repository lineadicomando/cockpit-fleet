"""Checks: the hosts of the inventories, the checks applied to their groups,
and the state of each check on each host.

The tick of the scheduler plans a cycle: what is due, grouped by inventory,
credential and become, in shards of hosts, each shard one job of the kind
"check" whose playbook runs every check of a host in one task. When the job
ends, reconcile() hands its events to ingest(), which turns the results into
states: soft until a problem has been seen max_attempts times, then hard,
and a hard change is what notifications are about.

The slow kinds (the CMDB, updates, compliance) go in cycles of their own,
with a longer time limit; what they collect beyond a state is kept by cmdb.
"""

import fcntl
import json
import math
import os
import shutil
import statistics
import traceback
from collections import defaultdict
from contextlib import contextmanager
from pathlib import Path

from . import catalog, cmdb, jobs, journal, metrics, notify, paths, runner, store, variables
from .catalog import COMPLIANCE, CRITICAL, OK, OWN_KINDS, PLAYBOOK, STATE_NAMES, UNKNOWN, WARNING
from .cli import Bool, Choice, Context, Id, Int, Obj, Str, Strs, Values, command
from .errors import BadRequest, Conflict, FleetError
from .resources import credential_of_kind, place_inventory
from .validators import check_group, check_inventory_host, check_relative_path

# Raw states kept to tell whether a check flaps, how many it takes before
# that is said (a problem and its recovery are not flapping), and the share
# of changes among them that starts and ends it.
_HISTORY = 20
_FLAP_MIN = 10
_FLAP_START = 0.5
_FLAP_END = 0.25
# Inventories with checks are listed again this often, for hosts that came or went.
REFRESH = 3600
# Check cycles are kept this long, then removed with their directory.
# What a cycle took is kept longer, without its run, and the planner sizes
# the next cycles of the same checks on the last few.
KEEP_MEASURES = 30 * 86400
MEASURED = 20
# A check due this little after a tick goes with it: the next time is counted
# from when its cycle was planned, on the tick, and the timer is this precise.
SLACK = 10
# A result is stale when the check is due again for longer than its interval,
# and never for less than this: its cycles are late, cannot start or fail.
STALE_AFTER = 300
# The same in SQL, of check_states s joined with checks c, now as a parameter.
_STALE_SQL = ("s.checked_at IS NOT NULL AND s.next_at IS NOT NULL"
              f" AND ? - s.next_at > max(c.interval, {STALE_AFTER})")


def is_stale(checked_at: float | None, next_at: float | None, interval: int,
             now: float) -> bool:
    """Whether a result is older than its check promises (see STALE_AFTER)."""
    return (checked_at is not None and next_at is not None
            and now - next_at > max(interval, STALE_AFTER))


# --- the host registry ----------------------------------------------------------------

def sync_hosts(ctx: Context, inventory_id: str | None, listing: list[dict]) -> None:
    """Bring the hosts of an inventory in line with what its job listed."""
    if inventory_id is None:
        return
    conn = ctx.conn
    row = conn.execute("SELECT starter FROM inventories WHERE id = ?", (inventory_id,)).fetchone()
    if row is not None and row["starter"]:
        listing = []  # a starter's hosts are no nodes: kept out of hosts, CMDB and checks
    now = store.now()
    existing = {row["name"]: row["id"] for row in conn.execute(
        "SELECT id, name FROM hosts WHERE inventory_id = ?", (inventory_id,))}
    names = set()
    for host in listing:
        name = host["name"]
        names.add(name)
        values = {"address": host.get("address", ""), "groups": json.dumps(host.get("groups", []))}
        if name in existing:
            store.update(conn, "hosts", existing[name], values, "host")
        else:
            store.insert(conn, "hosts", {"id": store.new_id("h"), "inventory_id": inventory_id,
                                         "name": name, "created_at": now, **values}, "host")
    for name, host_id in existing.items():
        if name not in names:
            conn.execute("DELETE FROM hosts WHERE id = ?", (host_id,))
    sync_states(ctx)


def _members(host_group: str, groups: list[str]) -> bool:
    return host_group == "all" or host_group in groups


def sync_states(ctx: Context) -> None:
    """One state for each check on each host of its group, and no other."""
    conn = ctx.conn
    now = store.now()
    hosts = defaultdict(list)
    for row in conn.execute("SELECT id, inventory_id, groups FROM hosts"):
        hosts[row["inventory_id"]].append((row["id"], store.loads(row["groups"], [])))
    for check in conn.execute("SELECT id, inventory_id, host_group FROM checks").fetchall():
        wanted = {host_id for host_id, groups in hosts[check["inventory_id"]]
                  if _members(check["host_group"], groups)}
        have = {row["host_id"] for row in conn.execute(
            "SELECT host_id FROM check_states WHERE check_id = ?", (check["id"],))}
        for host_id in wanted - have:
            conn.execute("INSERT INTO check_states (host_id, check_id, next_at) VALUES (?, ?, ?)",
                         (host_id, check["id"], now))
        for host_id in have - wanted:
            conn.execute("DELETE FROM check_states WHERE host_id = ? AND check_id = ?",
                         (host_id, check["id"]))


# --- the state engine ---------------------------------------------------------------

def _flapping(history: list[int], was: bool) -> bool:
    if len(history) < _FLAP_MIN:
        return False
    changes = sum(1 for before, after in zip(history, history[1:], strict=False)
                  if before != after)
    share = changes / (len(history) - 1)
    if share >= _FLAP_START:
        return True
    return was and share > _FLAP_END


def apply(ctx: Context, row, state: int, summary: str, metrics: list, details: dict,
          now: float, suppressed: bool = False, since: float | None = None,
          at_once: bool = False) -> None:
    """Record one result of a check on a host. row is its state joined with
    the check (interval, retry_interval, max_attempts).

    A problem is soft until it has been seen max_attempts times in a row,
    and is checked again at the retry interval meanwhile; a recovery is hard
    at once. A result suppressed because the host could not be reached
    changes neither the hard state nor the count. A problem at_once is hard
    at once: one that lasts a single cycle, such as a change of hardware.
    """
    hard, kind, attempt = row["hard_state"], row["state_type"], row["attempt"]
    if suppressed:
        pass
    elif state == OK:
        hard, kind, attempt = OK, "hard", 0
    elif (hard != OK and kind == "hard") or at_once:
        # Already a problem: a change between problems is hard at once.
        hard, kind, attempt = state, "hard", row["max_attempts"]
    else:
        attempt = min(attempt + 1, row["max_attempts"])
        if attempt >= row["max_attempts"]:
            hard, kind = state, "hard"
        else:
            kind = "soft"

    history = store.loads(row["history"], [])
    if not suppressed:
        history = [*history, state][-_HISTORY:]
    flapping = _flapping(history, bool(row["flapping"]))
    values = {
        "state": state, "hard_state": hard, "state_type": kind, "attempt": attempt,
        "summary": summary[:1000], "metrics": json.dumps(metrics),
        "details": json.dumps(details, ensure_ascii=False, default=str),
        "checked_at": now, "run_id": None, "skipped": 0, "history": json.dumps(history),
        "flapping": int(flapping),
        # From when the cycle was planned, so that it keeps to the ticks.
        "next_at": (since or now) + (row["retry_interval"] if kind == "soft"
                                     else row["interval"]),
    }
    if hard != row["hard_state"]:
        values["changed_at"] = now
    if hard == OK:
        values.update(ack_by="", ack_at=None, ack_comment="")
    if state != row["state"] or hard != row["hard_state"] or kind != row["state_type"]:
        ctx.conn.execute(
            "INSERT INTO state_changes (host_id, check_id, ts, state, state_type, summary,"
            " hard_state) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (row["host_id"], row["check_id"], now, state, kind, summary[:500], hard))
    marks = ", ".join(f"{column} = ?" for column in values)
    ctx.conn.execute(f"UPDATE check_states SET {marks} WHERE host_id = ? AND check_id = ?",  # noqa: S608
                     (*values.values(), row["host_id"], row["check_id"]))


# The state of a check on a host that cannot be reached, when it is expected,
# as a PC switched off: no problem, told about to nobody, counted apart as
# "unreachable". That of every check but reachability (it could not run), and
# that of a reachability check whose hosts may be off: all but those that say
# down_is_problem (a server), whose hosts not reached are critical problems.
# Over checks c and hosts h.
OFF = ("coalesce(h.reachable, 1) = 0 AND (c.kind != 'reachability'"
       " OR coalesce(json_extract(c.params, '$.down_is_problem'), 0) = 0)")


def down_is_problem(kind: str, params) -> bool:
    """Whether a check says that a host it does not reach is a problem."""
    if kind != "reachability":
        return False
    found = store.loads(params, {}) if isinstance(params, str) else params or {}
    return found.get("down_is_problem") is True


def is_off(kind: str, params, reachable) -> bool:
    """OFF, of a check's kind and parameters and the host's reachable."""
    return reachable == 0 and not down_is_problem(kind, params)


_STATE_ROW = (
    "SELECT s.*, c.interval, c.retry_interval, c.max_attempts, c.kind, c.thresholds,"
    " c.name AS check_name FROM check_states s JOIN checks c ON c.id = s.check_id")


def judge(kind: str, own_thresholds: dict, result: dict, host_time: object,
          received: object) -> tuple[int, str, list, dict]:
    """The state of one result a node sent, with the thresholds applied."""
    state = catalog.clean_state(result.get("state"))
    summary = catalog.clean_text(result.get("summary"), 500)
    metrics = catalog.clean_metrics(result.get("metrics"))
    details = catalog.clean_details(result.get("details"))
    if kind == "clock":
        node = catalog.finite(host_time)
        here = catalog.finite(received)
        if node is None or here is None:
            return UNKNOWN, "the node did not say its time", [], details
        offset = round(abs(node - here), 2)
        metrics = [{"name": "offset", "value": offset, "unit": "s"}]
        details = {"node_time": node, "received": here}
        summary = f"{offset} s from the controller"
    found, crossed = catalog.evaluate(metrics, catalog.effective_thresholds(kind, own_thresholds))
    if crossed:
        summary = "; ".join(crossed) + (f" ({summary})" if summary else "")
    return catalog.worst(state, found), summary, metrics, details


def _events(directory) -> dict[str, dict]:
    """What each host answered in a cycle: its last result event."""
    found: dict[str, dict] = {}
    try:
        with jobs.open_run_file(directory, "events.jsonl", "r", encoding="utf-8",
                                errors="replace") as source:
            for line in source:
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                if isinstance(event, dict) and event.get("event") in (
                        "host_ok", "host_failed", "host_unreachable"):
                    found[str(event.get("host"))] = event
    except OSError:
        pass
    return found


def _playbook_events(directory, check_id: str) -> dict[str, dict]:
    """What each host answered to a playbook of the user, in the shape the
    catalog's task gives: the last fleet_result of the host, unless a task
    failed on it or it could not be reached."""
    found: dict[str, dict] = {}
    try:
        with jobs.open_run_file(directory, "events.jsonl", "r", encoding="utf-8",
                                errors="replace") as source:
            lines = source.readlines()
    except OSError:
        return found
    for line in lines:
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        kind, host = event.get("event"), str(event.get("host"))
        result = event.get("result") if isinstance(event.get("result"), dict) else {}
        if kind == "host_unreachable" or (kind == "host_failed" and not event.get("ignored")):
            if found.get(host, {}).get("event") not in ("host_unreachable", "host_failed"):
                found[host] = {"event": kind, "ts": event.get("ts"), "result": result}
        elif kind == "host_ok" and isinstance(result.get("fleet_result"), dict):
            if found.get(host, {}).get("event") in ("host_unreachable", "host_failed"):
                continue
            answer = {**result["fleet_result"], "id": check_id}
            found[host] = {"event": "host_ok", "ts": event.get("ts"),
                           "result": {"fleet_results": [answer]}}
        elif kind == "host_ok" and host not in found:
            found[host] = {"event": "host_ok", "ts": event.get("ts"), "result": {}}
    return found


def _compliance_events(directory, check_id: str) -> dict[str, dict]:
    """What each host answered to a compliance playbook run in --check --diff:
    the tasks that would change something, with their diffs, unless a task
    failed on it or it could not be reached."""
    found: dict[str, dict] = {}
    tasks: dict[str, str] = {}
    items: dict[tuple, list[str]] = defaultdict(list)
    try:
        with jobs.open_run_file(directory, "events.jsonl", "r", encoding="utf-8",
                                errors="replace") as source:
            lines = source.readlines()
    except OSError:
        return found
    for line in lines:
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        kind, host = event.get("event"), str(event.get("host"))
        uuid = str(event.get("task_uuid", ""))
        if kind == "task_start":
            tasks[uuid] = catalog.clean_text(event.get("task"), 200)
            continue
        if kind not in ("host_ok", "host_skipped", "host_failed", "host_unreachable",
                        "item_ok"):
            continue
        if found.get(host, {}).get("event") in ("host_unreachable", "host_failed"):
            continue
        diff = event.get("diff") if isinstance(event.get("diff"), str) else ""
        diff = "".join(char for char in diff[:64 * 1024] if ord(char) >= 32 or char in "\t\n")
        if kind == "item_ok":
            if event.get("changed") is True and diff:
                items[(host, uuid)].append(diff)
            continue
        result = event.get("result") if isinstance(event.get("result"), dict) else {}
        if kind == "host_unreachable" or (kind == "host_failed" and not event.get("ignored")):
            found[host] = {"event": kind, "ts": event.get("ts"), "result": result}
            continue
        entry = found.setdefault(host, {"event": "host_ok", "ts": event.get("ts"),
                                        "changes": []})
        if kind == "host_ok" and event.get("changed") is True:
            text = "\n".join([*items.pop((host, uuid), []), diff]).strip("\n")
            entry["changes"].append({"task": tasks.get(uuid, ""), "diff": text})
    for entry in found.values():
        if entry["event"] != "host_ok":
            continue
        changes = entry["changes"]
        count = len(changes)
        summary = (f"{count} task{'s' if count != 1 else ''} would change"
                   if count else "compliant: nothing would change")
        entry["result"] = {"fleet_results": [{
            "id": check_id, "state": OK, "summary": summary,
            "metrics": [{"name": "changed", "value": count, "unit": ""}],
            "details": {"tasks": [change["task"] for change in changes][:100]}}]}
    return found


def ingest(ctx: Context, run, directory, error: str = "") -> None:
    """Turn what a check cycle left into states. Only the checks planned for
    a host in this cycle are taken, and the host is the one Ansible names in
    the event, never one that a node writes."""
    conn = ctx.conn
    now = store.now()
    since = run["created_at"]
    try:
        spec = json.loads(jobs.read_run_file(directory, "spec.json", 16 * 1024 * 1024))
        if not isinstance(spec, dict):
            raise ValueError("spec.json must contain an object")
        plan = runner.check_plan(spec.get("plan"))
    except (OSError, ValueError, BadRequest):
        # The run can write its own directory, so the plan is believed only
        # as far as its shape: every state of the cycle is then freed below.
        spec, plan = {}, {}
        error = error or "the plan of the cycle could not be read back"
    if spec.get("playbook"):
        ids = {entry.get("id") for entries in plan.values() for entry in entries}
        read = _compliance_events if spec.get("compliance") else _playbook_events
        events = read(directory, next(iter(ids))) if len(ids) == 1 else {}
    else:
        events = _events(directory)
    hosts = {row["name"]: row for row in conn.execute(
        "SELECT id, name FROM hosts WHERE inventory_id = ?", (run["inventory_id"],))}
    # What the cycle found, host by host, for its page: the states keep only the latest.
    outcome: list[dict] = []

    def found(row, host: str, state: int, summary: str) -> None:
        outcome.append({"host": host, "check_id": row["check_id"], "state": STATE_NAMES[state],
                        "summary": summary})

    for name, entries in plan.items():
        host = hosts.get(name)
        if host is None:
            continue
        rows = {row["check_id"]: row for row in conn.execute(
            _STATE_ROW + " WHERE s.host_id = ? AND s.run_id = ?", (host["id"], run["id"]))}
        event = events.get(name)
        status = event["event"] if event else ""
        result = event.get("result", {}) if event else {}
        if not isinstance(result, dict):
            result = {}
        if status == "host_ok":
            info = result.get("fleet_host") if isinstance(result.get("fleet_host"), dict) else {}
            if info:
                facts = {key: catalog.clean_text(info.get(key), 200) for key in
                         ("platform", "os", "os_id", "os_version", "kernel", "arch")}
                conn.execute("UPDATE hosts SET platform = ?, os = ?, facts = ?, facts_at = ?,"
                             " reachable = 1 WHERE id = ?",
                             (facts["platform"], facts["os"], json.dumps(facts), now, host["id"]))
            else:
                # A playbook of the user says nothing of what the host is.
                conn.execute("UPDATE hosts SET reachable = 1 WHERE id = ?", (host["id"],))
            given = result.get("fleet_results")
            answers = {item["id"]: item for item in (given if isinstance(given, list) else [])
                       if isinstance(item, dict) and isinstance(item.get("id"), str)}
        else:
            conn.execute("UPDATE hosts SET reachable = ? WHERE id = ?",
                         (0 if status == "host_unreachable" else 1 if status else None,
                          host["id"]))
            answers = {}
        message = catalog.clean_text(result.get("msg"), 500) or error or "no result for this host"
        for entry in entries:
            row = rows.get(entry.get("id"))
            if row is None:
                continue  # changed or removed while the cycle ran
            if status == "host_ok" and entry["id"] in answers:
                answer = answers[entry["id"]]
                state, summary, values, details = judge(
                    row["kind"], store.loads(row["thresholds"], {}), answer, info.get("time"),
                    event.get("ts"))
                changed = _keep(ctx, row, host["id"], answer, event, now)
                if changed:
                    state = catalog.worst(state, WARNING)
                    summary = "hardware changed: " + "; ".join(changed)[:400] + \
                        (f" ({summary})" if summary else "")
                apply(ctx, row, state, summary, values, details, now, since=since,
                      at_once=bool(changed))
                found(row, name, state, summary)
                metrics.record(ctx, host["id"], row["check_id"], values,
                               metrics.when(event.get("ts"), since, now))
            elif status == "host_ok":
                missing = ("the playbook gave no result: it ends with"
                           " lineadicomando.fleet.fleet_result" if row["kind"] == PLAYBOOK
                           else "the node sent no result for this check")
                apply(ctx, row, UNKNOWN, missing, [], {}, now, since=since)
                found(row, name, UNKNOWN, missing)
            elif status == "host_unreachable":
                if row["kind"] == "reachability":
                    apply(ctx, row, CRITICAL, f"unreachable: {message}", [], {}, now,
                          since=since)
                    found(row, name, CRITICAL, f"unreachable: {message}")
                else:
                    apply(ctx, row, UNKNOWN, "the host is unreachable", [], {}, now,
                          suppressed=True, since=since)
                    found(row, name, UNKNOWN, "the host is unreachable")
            else:
                apply(ctx, row, UNKNOWN, message, [], {}, now, since=since)
                found(row, name, UNKNOWN, message)
    # Whatever this cycle held and did not answer is free for the next one.
    names = {row["id"]: name for name, row in hosts.items()}
    for row in conn.execute(_STATE_ROW + " WHERE s.run_id = ?", (run["id"],)).fetchall():
        summary = error or "the cycle ended without a result"
        apply(ctx, row, UNKNOWN, summary, [], {}, now)
        found(row, names.get(row["host_id"], ""), UNKNOWN, summary)
    _write_outcome(directory, outcome)
    notify_states(ctx, now)


OUTCOME_FILE = "outcome.json"


def _write_outcome(directory, outcome: list[dict]) -> None:
    """Keep what a cycle found beside it, until it is pruned. The run wrote
    its own directory, so a file of that name there is replaced, never
    followed; one that cannot be replaced leaves the cycle without it."""
    try:
        dir_fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    except OSError:
        return
    try:
        try:
            os.unlink(OUTCOME_FILE, dir_fd=dir_fd)
        except FileNotFoundError:
            pass
        fd = os.open(OUTCOME_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
                     | os.O_CLOEXEC, 0o600, dir_fd=dir_fd)
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump({"results": outcome}, out)
    except OSError as error:
        journal.send(f"checks: the outcome of a cycle was not kept: {error}", 4)
    finally:
        os.close(dir_fd)


def _keep(ctx: Context, row, host_id: str, answer: dict, event: dict, now: float) -> list[str]:
    """Keep what a slow kind collected beyond its state; returns what changed
    of the hardware, if anything."""
    if row["kind"] == "cmdb" and isinstance(answer.get("cmdb"), dict):
        return cmdb.store_cmdb(ctx, host_id, answer["cmdb"], now)
    if row["kind"] == "updates" and isinstance(answer.get("updates"), dict):
        cmdb.store_updates(ctx, host_id, answer["updates"], now)
    elif row["kind"] == COMPLIANCE:
        cmdb.store_drift(ctx, host_id, row["check_id"], event.get("changes", []), now)
    return []


# --- sizing -------------------------------------------------------------------------

def record_cycle(ctx: Context, run, result: dict, status: str) -> None:
    """Keep what a cycle took: its time, its hosts and forks, the peak of its
    memory and its processor time, which fleet-run read from the unit."""
    options = store.loads(run["options"], {})
    if not run["inventory_id"] or not run["started_at"] or "forks" not in options:
        return

    def count(value, high: int) -> int | None:
        # Written in the run's directory, so believed only as far as its shape.
        return value if type(value) is int and 0 <= value <= high else None

    usage = result.get("usage") if isinstance(result.get("usage"), dict) else {}
    now = store.now()
    finished = result.get("finished_at")
    if not isinstance(finished, (int, float)) or not run["started_at"] <= finished <= now:
        finished = now
    group = str(options.get("group", ""))
    skipped = count(options.get("skipped"), 10**9) or 0
    ctx.conn.execute(
        "INSERT OR REPLACE INTO cycles (run_id, inventory_id, grp, slow, status, started_at,"
        " finished_at, hosts, checks, forks, memory_peak, cpu_usec, skipped)"
        " SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM inventories WHERE id = ?",
        (run["id"], group, 1 if options.get("slow") else 0, status,
         run["started_at"], finished, count(options.get("hosts"), 10**6) or 0,
         count(options.get("checks"), 10**7) or 0, count(options.get("forks"), 1000) or 1,
         count(usage.get("memory_peak"), 2**50), count(usage.get("cpu_usec"), 2**60),
         skipped, run["inventory_id"]))
    if not skipped:
        caught_up(ctx, run["inventory_id"], group, run, finished)


def _memory_total(meminfo: Path = Path("/proc/meminfo")) -> int:
    try:
        for line in meminfo.read_text().splitlines():
            if line.startswith("MemTotal:"):
                return int(line.split()[1]) * 1024
    except (OSError, ValueError, IndexError):
        pass
    return 0


def memory_budget(ctx: Context) -> int:
    """The bytes one check cycle may take: [checks] memory_mb, or half the
    controller's memory, shared by the cycles that may run at once (as many
    in the lane of the slow kinds as in the other)."""
    total = ctx.config.checks_memory_mb * 1024 * 1024 or _memory_total() // 2
    return total // (2 * ctx.config.checks_max_concurrent)


def _memory_line(points: list[tuple[int, int]]) -> tuple[float, float]:
    """The memory of a cycle as a base plus so much per fork, fitted to what
    cycles took; with one number of forks only, all of it per fork."""
    if len({forks for forks, _ in points}) > 1:
        mean_x = statistics.fmean(forks for forks, _ in points)
        mean_y = statistics.fmean(peak for _, peak in points)
        spread = sum((forks - mean_x) ** 2 for forks, _ in points)
        slope = sum((forks - mean_x) * (peak - mean_y) for forks, peak in points) / spread
        base = mean_y - slope * mean_x
        if slope > 0 and base >= 0:
            return base, slope
    return 0.0, statistics.median(peak / forks for forks, peak in points)


def size(history: list[dict], forks: int, shard_size: int, budget: int,
         target: float) -> dict:
    """Forks and hosts for the next cycle of a group, from its last cycles.

    forks and shard_size are the most there may be. Forks are as many as fit
    in budget, at the memory each took; a shard is as many hosts as those
    forks get through in target seconds, at the time each host took a fork,
    and never fewer than the forks. With nothing measured, the most.
    """
    out: dict = {"forks": forks, "shard_size": shard_size, "basis": "configured"}
    used = [(min(row["forks"], row["hosts"]), row) for row in history
            if row["hosts"] > 0 and row["forks"] > 0]
    if not used:
        return out
    out["basis"] = "measured"
    memory = [(width, row["memory_peak"]) for width, row in used if row["memory_peak"]]
    if memory and budget > 0:
        base, per_fork = _memory_line(memory)
        out["memory_base"], out["memory_per_fork"] = int(base), int(per_fork)
        if per_fork > 0:
            forks = max(1, min(forks, int((budget - base) // per_fork)))
    per_host = statistics.median(
        max(row["finished_at"] - row["started_at"], 0) * width / row["hosts"]
        for width, row in used)
    out["seconds_per_host"] = round(per_host, 2)
    if per_host > 0 and target > 0:
        shard_size = max(min(forks, shard_size), min(shard_size, int(target * forks / per_host)))
    out.update(forks=forks, shard_size=shard_size)
    return out


def recent_cycles(ctx: Context, inventory_id: str, group: str) -> list[dict]:
    rows = ctx.conn.execute(
        "SELECT hosts, forks, started_at, finished_at, memory_peak FROM cycles"
        " WHERE inventory_id = ? AND grp = ? AND status = 'successful'"
        " ORDER BY finished_at DESC LIMIT ?", (inventory_id, group, MEASURED)).fetchall()
    return [dict(row) for row in rows]


def shards(names: list[str], size: int) -> list[list[str]]:
    """Cut the hosts in as few shards of at most size as there can be, of
    sizes as even as they can be: 51 hosts by 50 are 26 and 25, not 50 and 1."""
    if not names:
        return []
    count = math.ceil(len(names) / size)
    width = math.ceil(len(names) / count)
    return [names[start:start + width] for start in range(0, len(names), width)]


# --- planning ---------------------------------------------------------------------

def _queue_cycle(ctx: Context, inventory, credential_id: str | None, become: bool,
                 plan: dict[str, list[dict]], check=None, group: str = "",
                 forks: int | None = None) -> str:
    """Prepare and queue one check cycle; returns its run. With check, a
    check of the user: its playbook, from its project. A cycle of a slow
    kind has a longer time limit and a lane of the dispatch of its own."""
    project = None
    if check is not None:
        project = store.fetch(ctx.conn, "projects", check["project_id"], "project")
    elif inventory["kind"] == "file":
        project = store.fetch(ctx.conn, "projects", inventory["project_id"], "project")
    kinds = {entry["check"] for entries in plan.values() for entry in entries}
    slow = any(catalog.slow(kind) for kind in kinds)
    spec: dict = {"kind": "check", "plan": plan,
                  "timeout": ctx.config.checks_slow_timeout if slow
                  else ctx.config.checks_timeout,
                  "forks": min(forks or ctx.config.checks_forks, ctx.config.checks_forks,
                               ctx.config.max_forks), "become": become,
                  "vaults": []}
    if check is not None:
        spec["playbook"] = check["playbook"]
        if check["kind"] == COMPLIANCE:
            spec["compliance"] = True
    run_id = store.new_id("r")
    directory = jobs.create_dir(run_id)
    try:
        if project:
            jobs.snapshot(jobs.project_tree(project, ctx.config), directory / "project")
            jobs.place_collections(project, directory, required=check is not None)
        else:
            (directory / "project").mkdir(mode=0o700)
        spec.update(place_inventory(ctx, inventory, directory,
                                    project["id"] if check is not None else None))
        if credential_id:
            machine = store.fetch(ctx.conn, "credentials", credential_id, "credential")
            spec["user"] = machine["username"]
            jobs.add_secret(directory, credential_id, "private_key", "private_key")
            jobs.add_secret(directory, credential_id, "key_passphrase", "key_passphrase")
            jobs.add_secret(directory, credential_id, "password", "connection_password")
            jobs.add_secret(directory, credential_id, "become_password", "become_password")
        if inventory["vault_credential_id"]:
            vault = store.fetch(ctx.conn, "credentials", inventory["vault_credential_id"],
                                "credential")
            jobs.add_secret(directory, vault["id"], "vault_password", "vault_password_0")
            spec["vaults"].append({"file": "vault_password_0", "id": vault["vault_id"]})
        # The sets of the inventory, so that what its files refer to is there.
        effective = variables.of_inventory(ctx.conn, inventory["id"])
        spec["extra_vars"] = effective.variables
        spec["secret_vars"] = effective.place_secrets(directory)
        jobs.write_known_hosts(ctx.conn, directory)
    except BaseException:
        shutil.rmtree(directory, ignore_errors=True)
        raise
    count = len(plan)
    what = check["name"] if check is not None else inventory["name"]
    jobs.queue(ctx, {"id": run_id, "kind": "check",
                     "title": f"{what}: {count} host{'s' if count != 1 else ''}",
                     "inventory_id": inventory["id"],
                     "project_id": project["id"] if project else None,
                     "options": json.dumps({"hosts": count, "slow": slow,
                                            "checks": sum(len(e) for e in plan.values()),
                                            # Which checks it holds, for the page of each.
                                            "check_ids": sorted({entry["id"]
                                                                 for entries in plan.values()
                                                                 for entry in entries}),
                                            "group": group, "forks": spec["forks"]})},
               spec, directory)
    return run_id


def group_of(kind: str, check_id: str) -> str:
    """The cycles a check goes in, within its inventory: a check of the user
    alone, a slow kind with its own kind only, the rest together ('')."""
    return check_id if kind in OWN_KINDS else kind if catalog.slow(kind) else ""


def count_skips(ctx: Context, now: float) -> dict[tuple[str, str], int]:
    """Count the due times of the states that a cycle still holds: each is
    skipped, since a slow cycle is never doubled, and counted once. Returns,
    per inventory and group, the due times newly skipped (the most of any
    one state, so that a hundred hosts behind by one cycle are one)."""
    conn = ctx.conn
    # The cycle answers the due time it was queued for; the next is an
    # interval after that, as apply() counts it.
    rows = conn.execute(
        "SELECT s.host_id, s.check_id, s.run_id, s.skipped, c.kind, c.interval, h.inventory_id,"
        " r.created_at FROM check_states s JOIN checks c ON c.id = s.check_id"
        " JOIN hosts h ON h.id = s.host_id JOIN runs r ON r.id = s.run_id"
        " WHERE c.enabled = 1 AND r.created_at + c.interval <= ?", (now + SLACK,)).fetchall()
    per_run: dict[str, int] = defaultdict(int)
    per_group: dict[tuple[str, str], int] = defaultdict(int)
    for row in rows:
        missed = int((now + SLACK - row["created_at"]) // max(row["interval"], 1))
        new = missed - row["skipped"]
        if new <= 0:
            continue
        conn.execute("UPDATE check_states SET skipped = ? WHERE host_id = ? AND check_id = ?",
                     (missed, row["host_id"], row["check_id"]))
        per_run[row["run_id"]] += new
        key = (row["inventory_id"], group_of(row["kind"], row["check_id"]))
        per_group[key] = max(per_group[key], new)
    for run_id, new in per_run.items():
        conn.execute("UPDATE runs SET options = json_set(options, '$.skipped',"
                     " coalesce(json_extract(options, '$.skipped'), 0) + ?) WHERE id = ?",
                     (new, run_id))
    for (inventory_id, group), new in per_group.items():
        conn.execute(
            "INSERT INTO cycle_lag (inventory_id, grp, streak, since, skipped_at)"
            " VALUES (?, ?, ?, ?, ?) ON CONFLICT (inventory_id, grp) DO UPDATE SET"
            " streak = streak + excluded.streak, skipped_at = excluded.skipped_at",
            (inventory_id, group, new, now, now))
        journal.send(f"checks: a cycle of {_group_name(ctx, inventory_id, group)} has not"
                     f" ended when due again, {new} due time{'s' if new != 1 else ''} skipped", 4,
                     FLEET_INVENTORY=inventory_id, FLEET_GROUP=group, FLEET_SKIPPED=str(new))
    tell_late(ctx, now)
    return dict(per_group)


@contextmanager
def scheduler_lock():
    """The lock the tick holds while it plans and collects: taken without
    waiting, as the tick does, so a caller is told to try again rather than
    wait for a cycle to be planned."""
    descriptor = os.open(paths.SCHEDULER_LOCK, os.O_RDWR | os.O_CREAT, 0o600)
    try:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Conflict("the scheduler is planning a cycle: try again") from None
        yield
    finally:
        os.close(descriptor)


def plan(ctx: Context, now: float) -> list[str]:
    """Queue a cycle for what is due; returns the runs queued."""
    conn = ctx.conn
    # A state held by a cycle that is no longer queued or running is free again.
    conn.execute("UPDATE check_states SET run_id = NULL, skipped = 0 WHERE run_id IS NOT NULL"
                 " AND run_id NOT IN (SELECT id FROM runs WHERE status IN ('queued', 'running'))")
    count_skips(ctx, now)
    rows = conn.execute(
        "SELECT s.host_id, s.check_id, h.name AS host, h.inventory_id, c.kind, c.params,"
        # The check's credential, else its inventory's.
        " coalesce(c.machine_credential_id, i.machine_credential_id) AS machine_credential_id,"
        " c.become, c.interval FROM check_states s"
        " JOIN hosts h ON h.id = s.host_id JOIN checks c ON c.id = s.check_id"
        " JOIN inventories i ON i.id = c.inventory_id"
        " WHERE c.enabled = 1 AND s.run_id IS NULL AND (s.next_at IS NULL OR s.next_at <= ?)"
        " ORDER BY s.next_at, h.name", (now + SLACK,)).fetchall()
    paused = paused_hosts(ctx, now)
    groups: dict[tuple, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    for row in rows:
        if row["host_id"] in paused:
            # Due as soon as the window ends, and never stale while it lasts.
            conn.execute("UPDATE check_states SET next_at = ? WHERE host_id = ? AND check_id = ?",
                         (now, row["host_id"], row["check_id"]))
            continue
        try:
            check_inventory_host(row["host"])
        except BadRequest:
            state = conn.execute(_STATE_ROW + " WHERE s.host_id = ? AND s.check_id = ?",
                                 (row["host_id"], row["check_id"])).fetchone()
            apply(ctx, state, UNKNOWN, "a host by this name cannot be checked", [], {}, now)
            continue
        own = group_of(row["kind"], row["check_id"]) or None
        key = (row["inventory_id"], row["machine_credential_id"], bool(row["become"]), own)
        groups[key][row["host"]].append(row)
    queued = []
    # Per inventory and group: why a cycle could not be prepared, or None.
    faults: dict[tuple[str, str], str | None] = {}
    budget = memory_budget(ctx)
    ceiling = min(ctx.config.checks_forks, ctx.config.max_forks)
    for (inventory_id, credential_id, become, own), by_host in groups.items():
        inventory = store.fetch(conn, "inventories", inventory_id, "inventory")
        check = store.fetch(conn, "checks", own, "check") \
            if own and own not in catalog.KINDS else None
        # A cycle should end within half the shortest interval of what it checks.
        target = min(row["interval"] for entries in by_host.values() for row in entries) / 2
        sizing = size(recent_cycles(ctx, inventory_id, own or ""), ceiling,
                      ctx.config.checks_shard_size, budget, target)
        for names in shards(sorted(by_host), sizing["shard_size"]):
            shard = {name: by_host[name] for name in names}
            cycle_plan = {name: [{"id": row["check_id"], "check": row["kind"],
                                  "params": store.loads(row["params"], {})} for row in entries]
                          for name, entries in shard.items()}
            held = [(row["host_id"], row["check_id"]) for entries in shard.values()
                    for row in entries]
            try:
                run_id = _queue_cycle(ctx, inventory, credential_id, become, cycle_plan, check,
                                      own or "", sizing["forks"])
            except (FleetError, OSError) as failure:
                faults[(inventory_id, own or "")] = str(failure)
                for host_id, check_id in held:
                    row = conn.execute(_STATE_ROW + " WHERE s.host_id = ? AND s.check_id = ?",
                                       (host_id, check_id)).fetchone()
                    apply(ctx, row, UNKNOWN, f"the cycle could not be prepared: {failure}", [],
                          {}, now)
                continue
            faults.setdefault((inventory_id, own or ""), None)
            conn.executemany(
                "UPDATE check_states SET run_id = ? WHERE host_id = ? AND check_id = ?",
                [(run_id, host_id, check_id) for host_id, check_id in held])
            queued.append(run_id)
    tell_faults(ctx, faults, now)
    return queued


def _fault_payload(ctx: Context, event: str, inventory_id: str, group: str, since: float,
                   summary: str) -> dict:
    return {"event": event, "title": f"check cycles of {_group_name(ctx, inventory_id, group)}",
            "summary": summary, "inventory_id": inventory_id, "group": group,
            "since": since, "page": "system"}


def tell_faults(ctx: Context, faults: dict[tuple[str, str], str | None], now: float) -> None:
    """Tell once that the cycles of a group cannot be prepared, and once that
    they can again. Each such cycle leaves its checks unknown, which is not
    a problem of the nodes, so without this nobody would hear of it."""
    for (inventory_id, group), reason in faults.items():
        row = ctx.conn.execute("SELECT * FROM cycle_faults WHERE inventory_id = ? AND grp = ?",
                               (inventory_id, group)).fetchone()
        name = _group_name(ctx, inventory_id, group)
        if reason is not None and row is None:
            ctx.conn.execute("INSERT INTO cycle_faults (inventory_id, grp, reason, since)"
                             " VALUES (?, ?, ?, ?)", (inventory_id, group, reason[:1000], now))
            journal.send(f"checks: a cycle of {name} could not be prepared: {reason}", 3,
                         FLEET_INVENTORY=inventory_id, FLEET_GROUP=group)
            notify.system_event(ctx, "unprepared", _fault_payload(
                ctx, "unprepared", inventory_id, group, now,
                f"its cycles could not be prepared, and its checks are left unknown: {reason}"),
                inventory_id)
        elif reason is not None and row["reason"] != reason[:1000]:
            ctx.conn.execute("UPDATE cycle_faults SET reason = ? WHERE inventory_id = ?"
                             " AND grp = ?", (reason[:1000], inventory_id, group))
        elif reason is None and row is not None:
            ctx.conn.execute("DELETE FROM cycle_faults WHERE inventory_id = ? AND grp = ?",
                             (inventory_id, group))
            journal.send(f"checks: the cycles of {name} are prepared again", 5,
                         FLEET_INVENTORY=inventory_id, FLEET_GROUP=group)
            notify.system_event(ctx, "prepared", _fault_payload(
                ctx, "prepared", inventory_id, group, row["since"],
                "a cycle was prepared and queued again"), inventory_id)


def _refresh_inventories(ctx: Context, now: float) -> None:
    """List again, now and then, the inventories that checks use."""
    rows = ctx.conn.execute(
        "SELECT i.* FROM inventories i WHERE i.id IN (SELECT inventory_id FROM checks"
        " WHERE enabled = 1) AND (i.parsed_at IS NULL OR i.parsed_at < ?) AND NOT EXISTS"
        " (SELECT 1 FROM runs r WHERE r.kind = 'inventory' AND r.inventory_id = i.id"
        " AND r.status IN ('queued', 'running'))", (now - REFRESH,)).fetchall()
    from .resources import queue_parse
    for inventory in rows:
        try:
            queue_parse(ctx, inventory, start=False)
        except (FleetError, OSError) as failure:
            store.update(ctx.conn, "inventories", inventory["id"],
                         {"parse_error": str(failure), "parsed_at": now}, "inventory")


def prune_cycles(ctx: Context, now: float) -> int:
    """Delete the check cycles past [checks] keep_days, with their directory:
    their results are in the states. What they took goes after a month."""
    rows = ctx.conn.execute("SELECT id FROM runs WHERE kind = 'check' AND finished_at < ?",
                            (now - ctx.config.checks_keep_days * 86400,)).fetchall()
    for row in rows:
        shutil.rmtree(jobs.run_dir(row["id"]), ignore_errors=True)
        ctx.conn.execute("DELETE FROM runs WHERE id = ?", (row["id"],))
    ctx.conn.execute("DELETE FROM cycles WHERE finished_at < ?", (now - KEEP_MEASURES,))
    # A group that skipped nothing for a month is gone, or was never seen to end.
    ctx.conn.execute("DELETE FROM cycle_lag WHERE skipped_at < ?", (now - KEEP_MEASURES,))
    return len(rows)


def cycle(ctx: Context) -> dict:
    """What the tick does for checks, after the schedules."""
    now = store.now()
    out: dict = {}
    for name, step in (("resume", resume_checks), ("refresh", _refresh_inventories),
                       ("notify", notify_states)):
        try:
            step(ctx, now)
        except Exception:  # noqa: BLE001  (one step must not keep the others from running)
            journal.send(f"checks: {name} failed", 3, FLEET_TRACEBACK=traceback.format_exc())
    try:
        out["queued"] = plan(ctx, now)
    except Exception:  # noqa: BLE001
        journal.send("checks: planning failed", 3, FLEET_TRACEBACK=traceback.format_exc())
    jobs.dispatch(ctx)
    return out


# --- notifications --------------------------------------------------------------------

def turn_on(ctx: Context, check_id: str, now: float) -> None:
    """Turn a check on, and make its hosts due at once: results from before
    it was turned off are not passed off as current, nor called stale."""
    ctx.conn.execute("UPDATE checks SET enabled = 1, resume_at = NULL, disabled_by = '',"
                     " disabled_at = NULL, disabled_note = '', updated_at = ? WHERE id = ?",
                     (now, check_id))
    ctx.conn.execute("UPDATE check_states SET next_at = ? WHERE check_id = ? AND run_id IS NULL",
                     (now, check_id))


def resume_checks(ctx: Context, now: float) -> None:
    """Turn on again the checks turned off until now (check.disable)."""
    for row in ctx.conn.execute("SELECT id, name FROM checks WHERE enabled = 0"
                                " AND resume_at IS NOT NULL AND resume_at <= ?",
                                (now,)).fetchall():
        turn_on(ctx, row["id"], now)
        journal.send(f"checks: {row['name']} turned on again, as planned", 5,
                     FLEET_CHECK=row["id"])


def paused_hosts(ctx: Context, now: float) -> set[str]:
    """The hosts in a maintenance window that pauses their checks."""
    out: set[str] = set()
    for window in ctx.conn.execute(
            "SELECT inventory_id, host_id, host_group FROM maintenances WHERE pause_checks = 1"
            " AND starts_at <= ? AND ends_at > ?", (now, now)).fetchall():
        if window["host_id"] is not None:
            out.add(window["host_id"])
            continue
        for host in ctx.conn.execute("SELECT id, groups FROM hosts WHERE inventory_id = ?",
                                     (window["inventory_id"],)):
            if _members(window["host_group"], store.loads(host["groups"], [])):
                out.add(host["id"])
    return out


def in_maintenance(ctx: Context, host, now: float) -> bool:
    groups = store.loads(host["groups"], [])
    for row in ctx.conn.execute(
            "SELECT host_id, host_group FROM maintenances WHERE inventory_id = ?"
            " AND starts_at <= ? AND ends_at > ?", (host["inventory_id"], now, now)):
        if row["host_id"] == host["id"] or (
                row["host_id"] is None and _members(row["host_group"], groups)):
            return True
    return False


def notify_states(ctx: Context, now: float) -> int:
    """Tell what a hard state changed to, once nothing holds it back: a
    problem, a recovery from a problem told about, a problem nobody has
    acknowledged after the reminder interval."""
    conn = ctx.conn
    reminder = ctx.config.checks_reminder_hours * 3600
    rows = conn.execute(
        "SELECT s.*, c.name AS check_name, c.kind, c.params AS check_params, h.name AS host,"
        " h.inventory_id, h.groups, h.reachable, h.id AS hid, i.name AS inventory"
        " FROM check_states s"
        " JOIN checks c ON c.id = s.check_id JOIN hosts h ON h.id = s.host_id"
        " JOIN inventories i ON i.id = h.inventory_id"
        " WHERE c.enabled = 1 AND s.state_type = 'hard' AND (s.hard_state != s.notified_state"
        " OR (s.hard_state != 0 AND ? > 0 AND s.ack_by = '' AND s.notified_at < ?))",
        (reminder, now - reminder)).fetchall()
    told = 0
    for row in rows:
        if row["kind"] == "reachability" and not down_is_problem(row["kind"],
                                                                 row["check_params"]):
            # Its hosts may be off: nothing of it is told. A problem told
            # before it said so ends without a recovery.
            if row["hard_state"] == OK and row["notified_state"] != OK:
                conn.execute("UPDATE check_states SET notified_state = 0 WHERE host_id = ?"
                             " AND check_id = ?", (row["host_id"], row["check_id"]))
            continue
        if row["flapping"] or is_off(row["kind"], row["check_params"], row["reachable"]):
            continue
        if in_maintenance(ctx, {"id": row["hid"], "inventory_id": row["inventory_id"],
                                "groups": row["groups"]}, now):
            continue
        if row["hard_state"] != row["notified_state"]:
            event = "recovery" if row["hard_state"] == OK else "problem"
        else:
            event = "reminder"
        # Claimed first, on what was read: of two callers that read the row
        # together, the second finds it taken and tells nothing.
        claimed = conn.execute(
            "UPDATE check_states SET notified_state = ?, notified_at = ? WHERE host_id = ?"
            " AND check_id = ? AND notified_state = ? AND notified_at IS ?",
            (row["hard_state"], now, row["host_id"], row["check_id"], row["notified_state"],
             row["notified_at"])).rowcount
        if not claimed:
            continue
        payload = {
            "event": event, "title": f"{row['check_name']} on {row['host']}",
            "state": STATE_NAMES[row["hard_state"]], "summary": row["summary"][:500],
            "host": row["host"], "check": row["check_name"], "inventory": row["inventory"],
            "host_id": row["hid"], "since": row["changed_at"],
        }
        told += notify.check_event(ctx, event, payload, row["hid"], row["check_id"],
                                   row["inventory_id"], store.loads(row["groups"], []))
    return told


def _group_name(ctx: Context, inventory_id: str, group: str) -> str:
    """The inventory and, but for the checks that go together, what the cycles
    of the group run: the kind, or the name of a check of the user."""
    row = ctx.conn.execute("SELECT name FROM inventories WHERE id = ?",
                           (inventory_id,)).fetchone()
    name = row["name"] if row else inventory_id
    if not group:
        return name
    if group in catalog.KINDS:
        return f"{name}, {group}"
    check = ctx.conn.execute("SELECT name FROM checks WHERE id = ?", (group,)).fetchone()
    return f"{name}, {check['name'] if check else group}"


def _lag_payload(ctx: Context, event: str, row, now: float, summary: str) -> dict:
    return {"event": event, "title": f"check cycles of {_group_name(ctx, row['inventory_id'],
                                                                    row['grp'])}",
            "summary": summary, "inventory_id": row["inventory_id"], "group": row["grp"],
            "since": row["since"], "page": "system"}


def tell_late(ctx: Context, now: float) -> int:
    """Tell, once, about the groups that skipped [checks] late_after due
    times in a row."""
    rows = ctx.conn.execute("SELECT * FROM cycle_lag WHERE told = 0 AND streak >= ?",
                            (ctx.config.checks_late_after,)).fetchall()
    told = 0
    for row in rows:
        summary = (f"{row['streak']} due times skipped in a row: its cycles have not ended"
                   " when due again")
        told += notify.system_event(ctx, "late", _lag_payload(ctx, "late", row, now, summary),
                                    row["inventory_id"])
        ctx.conn.execute("UPDATE cycle_lag SET told = 1 WHERE inventory_id = ? AND grp = ?",
                         (row["inventory_id"], row["grp"]))
    return told


def caught_up(ctx: Context, inventory_id: str, group: str, run, finished: float) -> None:
    """A cycle of the group ended with nothing skipped: unless another of its
    cycles is still behind, the group is on time again, and a delay told
    about is told to be over."""
    row = ctx.conn.execute("SELECT * FROM cycle_lag WHERE inventory_id = ? AND grp = ?",
                           (inventory_id, group)).fetchone()
    if row is None:
        return
    behind = ctx.conn.execute(
        "SELECT 1 FROM check_states s JOIN runs r ON r.id = s.run_id WHERE s.skipped > 0"
        " AND r.inventory_id = ? AND coalesce(json_extract(r.options, '$.group'), '') = ?"
        " LIMIT 1", (inventory_id, group)).fetchone()
    if behind:
        return
    ctx.conn.execute("DELETE FROM cycle_lag WHERE inventory_id = ? AND grp = ?",
                     (inventory_id, group))
    journal.send(f"checks: the cycles of {_group_name(ctx, inventory_id, group)} are on time"
                 " again", 5, FLEET_INVENTORY=inventory_id, FLEET_GROUP=group)
    if row["told"]:
        took = max(finished - (run["started_at"] or finished), 0)
        summary = (f"a cycle ended with nothing skipped, in {round(took)} s, after"
                   f" {row['streak']} due times skipped")
        notify.system_event(ctx, "caught_up",
                            _lag_payload(ctx, "caught_up", row, finished, summary),
                            inventory_id)


# --- commands: checks -----------------------------------------------------------------

def state_counts(ctx: Context, where: str, args: tuple) -> dict:
    """The checks turned on, one per host, by last state; those OFF apart
    (unreachable), as the counters of the Overview."""
    counts = {"ok": 0, "warning": 0, "critical": 0, "unknown": 0, "pending": 0,
              "unreachable": 0}
    for row in ctx.conn.execute(
            f"SELECT s.state, ({OFF}) AS off, count(*) AS n FROM check_states s"  # noqa: S608
            f" JOIN checks c ON c.id = s.check_id"
            f" JOIN hosts h ON h.id = s.host_id WHERE c.enabled = 1 AND {where}"
            " GROUP BY s.state, off", args):
        key = ("unreachable" if row["off"] else "pending" if row["state"] is None
               else STATE_NAMES[row["state"]])
        counts[key] += row["n"]
    return counts


def hard_counts(ctx: Context, where: str, args: tuple) -> tuple[dict, int]:
    """The checks turned on, one per host, by hard state: a problem not
    confirmed yet counts as what it was, so that the problems counted are
    the open ones (OPEN_PROBLEM). Those OFF are counted apart, as expected;
    those that never ran are pending. With how many hosts they are on."""
    counts = dict.fromkeys(("ok", "warning", "critical", "unknown", "pending", "unreachable"), 0)
    hosts = set()
    for host_id, state, hard, off in ctx.conn.execute(
            f"SELECT s.host_id, s.state, s.hard_state, ({OFF}) FROM check_states s"  # noqa: S608
            " JOIN checks c ON c.id = s.check_id JOIN hosts h ON h.id = s.host_id"
            f" WHERE c.enabled = 1 AND {where}", args):
        hosts.add(host_id)
        key = ("unreachable" if off else "pending" if state is None
               else STATE_NAMES[hard])
        counts[key] += 1
    return counts, len(hosts)


def _cycles(conn) -> tuple[dict, set]:
    """The last cycle of each check, by its id, and the checks a cycle holds now."""
    last: dict[str, dict] = {}
    for run in conn.execute("SELECT id, status, created_at, started_at, finished_at, options"
                            " FROM runs WHERE kind = 'check' ORDER BY rowid DESC"):
        for check_id in store.loads(run["options"], {}).get("check_ids", []):
            last.setdefault(check_id, {key: run[key] for key in
                                       ("id", "status", "created_at", "started_at",
                                        "finished_at")})
    held = {row[0] for row in conn.execute(
        "SELECT DISTINCT s.check_id FROM check_states s JOIN runs r ON r.id = s.run_id"
        " WHERE r.status IN ('queued', 'running')")}
    return last, held


def _check(ctx: Context, row, cycles: tuple[dict, set] | None = None) -> dict:
    last, held = cycles if cycles is not None else _cycles(ctx.conn)
    data = {key: row[key] for key in ("id", "name", "kind", "inventory_id", "interval",
                                      "retry_interval", "max_attempts", "machine_credential_id",
                                      "project_id", "playbook", "created_by", "created_at",
                                      "updated_at")}
    data.update(group=row["host_group"], params=store.loads(row["params"], {}),
                thresholds=store.loads(row["thresholds"], {}), become=bool(row["become"]),
                enabled=bool(row["enabled"]), resume_at=row["resume_at"],
                disabled_by=row["disabled_by"], disabled_at=row["disabled_at"],
                disabled_note=row["disabled_note"],
                effective_thresholds=catalog.effective_thresholds(
                    row["kind"], store.loads(row["thresholds"], {})),
                states=state_counts(ctx, "s.check_id = ?", (row["id"],)))
    # How many of its results are stale: its hosts are not being checked.
    data["stale"] = ctx.conn.execute(
        f"SELECT count(*) FROM check_states s JOIN checks c ON c.id = s.check_id"  # noqa: S608
        f" WHERE s.check_id = ? AND c.enabled = 1 AND {_STALE_SQL}",
        (row["id"], store.now())).fetchone()[0]
    inventory = ctx.conn.execute("SELECT name FROM inventories WHERE id = ?",
                                 (row["inventory_id"],)).fetchone()
    data["inventory"] = inventory["name"] if inventory else ""
    # Whether a cycle holds it now, and its last cycle (queued, running or ended).
    data["checking"] = row["id"] in held
    data["last_cycle"] = last.get(row["id"])
    return data


@command("check.catalog", role="viewer")
def check_catalog(ctx: Context, params: Values) -> dict:
    """The kinds of check there are: what each takes, measures and its default thresholds."""
    return {"catalog": catalog.catalog()}


@command("check.list", role="viewer")
def check_list(ctx: Context, params: Values) -> dict:
    """The checks configured, with how many of their hosts are in each state,
    how many results are stale (due again for longer than the interval, at
    least 5 minutes), whether a cycle is checking them now and their last
    cycle."""
    jobs.reconcile(ctx)
    rows = ctx.conn.execute("SELECT * FROM checks ORDER BY name COLLATE NOCASE").fetchall()
    cycles = _cycles(ctx.conn)
    return {"checks": [_check(ctx, row, cycles) for row in rows]}


@command("check.get", role="viewer",
         params={
             "id": Id(),
         })
def check_get(ctx: Context, params: Values) -> dict:
    """One check as check.list gives it, with its state on each of its hosts
    and the last changes of state on them, newest first. Its cycles: run.list
    with check_id."""
    jobs.reconcile(ctx)
    row = store.fetch(ctx.conn, "checks", params["id"], "check")
    changes = ctx.conn.execute(
        "SELECT x.*, h.name AS host FROM state_changes x JOIN hosts h ON h.id = x.host_id"
        " WHERE x.check_id = ? ORDER BY x.ts DESC, x.id DESC LIMIT 200", (row["id"],)).fetchall()
    return {**_check(ctx, row), "hosts": _states(ctx, " AND s.check_id = ?", (row["id"],)),
            "changes": [{"host_id": change["host_id"], "host": change["host"],
                         "ts": change["ts"], "state": STATE_NAMES[change["state"]],
                         "state_type": change["state_type"], "summary": change["summary"]}
                        for change in changes]}


_CHECK_PARAMS = {
    "name": Str(required=True, max_length=200),
    "inventory_id": Id("The inventory whose hosts are checked"),
    "group": Str("A group of the inventory, or all", default="all", max_length=128),
    "interval": Int(60, 7 * 86400, "Seconds between two checks", default=300),
    "retry_interval": Int(30, 86400, "Seconds between two checks while a problem is soft",
                          default=60),
    "max_attempts": Int(1, 10, "Times a problem is seen before it is hard and told about",
                        default=3),
    "params": Obj("The parameters of the kind, as check.catalog lists them"),
    "thresholds": Obj("By metric, {warning, critical}, either null; in place of the defaults"),
    "machine_credential_id": Id("How to connect; left out, the machine credential of the"
                                " inventory, if it has one", required=False),
    "become": Bool(),
    "enabled": Bool(default=True),
    "project_id": Id("For a check of the kind playbook or compliance: the project of the"
                     " playbook", required=False),
    "playbook": Str("For a check of the kind playbook: its path in the project, a playbook"
                    " that ends with lineadicomando.fleet.fleet_result; for one of the kind"
                    " compliance, a playbook run in --check --diff", max_length=1024),
}


def _playbook_values(ctx: Context, params: Values, kind: str, inventory) -> dict:
    """Where the playbook of a check of the user is; nothing for the catalog."""
    if kind not in OWN_KINDS:
        params.unused("project_id", "playbook")
        return {"project_id": None, "playbook": ""}
    project = store.usable(store.fetch(ctx.conn, "projects", params.need("project_id"),
                                       "project"), "project")
    path = str(check_relative_path(params.need("playbook"), "playbook"))
    return {"project_id": project["id"], "playbook": path}


def _check_values(ctx: Context, params: Values, kind: str) -> dict:
    inventory = store.usable(store.fetch(ctx.conn, "inventories", params["inventory_id"],
                                         "inventory"), "inventory")
    where = _playbook_values(ctx, params, kind, inventory)
    group = check_group(params["group"].strip())
    if group != "all" and inventory["parsed_at"] is not None and not inventory["parse_error"]:
        known = {name for host in store.loads(inventory["hosts"], []) for name in host["groups"]}
        if group not in known:
            raise Conflict(f"the inventory {inventory['name']} has no group {group}")
    return {
        "name": store.check_name(params["name"]), "inventory_id": inventory["id"],
        "host_group": group, "interval": params["interval"],
        "retry_interval": min(params["retry_interval"], params["interval"]),
        "max_attempts": params["max_attempts"],
        "params": json.dumps(catalog.check_params(kind, params["params"])),
        "thresholds": json.dumps(catalog.check_thresholds(kind, params["thresholds"])),
        "machine_credential_id": credential_of_kind(ctx, params["machine_credential_id"],
                                                    "machine"),
        "become": int(params["become"]), "enabled": int(params["enabled"]),
        "updated_at": store.now(), **where,
    }


def _after_change(ctx: Context, inventory_id: str) -> None:
    """New hosts are listed first; then every host of the group has a state."""
    inventory = store.fetch(ctx.conn, "inventories", inventory_id, "inventory")
    if inventory["parsed_at"] is None and not ctx.conn.execute(
            "SELECT 1 FROM runs WHERE kind = 'inventory' AND inventory_id = ?"
            " AND status IN ('queued', 'running')", (inventory_id,)).fetchone():
        from .resources import queue_parse
        queue_parse(ctx, inventory)
    sync_states(ctx)


@command("check.create", role="admin", mutating=True,
         params={"kind": Choice((*catalog.KINDS, *OWN_KINDS)), **_CHECK_PARAMS})
def check_create(ctx: Context, params: Values) -> dict:
    """Apply a check to a group of an inventory: one of the catalog, a
    playbook of a project that ends with lineadicomando.fleet.fleet_result,
    or one of the kind compliance, a playbook run in --check --diff whose
    hosts are non-compliant when a task would change something. Its hosts
    are checked from the next tick of the scheduler."""
    values = _check_values(ctx, params, params["kind"])
    if not values["enabled"]:
        values.update(disabled_by=ctx.caller.user, disabled_at=store.now())
    check_id = store.new_id("k")
    store.insert(ctx.conn, "checks", {"id": check_id, "kind": params["kind"],
                                      "created_by": ctx.caller.user, "created_at": store.now(),
                                      **values}, "check")
    _after_change(ctx, values["inventory_id"])
    return _check(ctx, store.fetch(ctx.conn, "checks", check_id, "check"))


@command("check.update", role="admin", mutating=True, params={"id": Id(), **_CHECK_PARAMS})
def check_update(ctx: Context, params: Values) -> dict:
    """Change a check; its kind stays. New thresholds apply from the next result."""
    row = store.fetch(ctx.conn, "checks", params["id"], "check")
    values = _check_values(ctx, params, row["kind"])
    if row["enabled"] and not values["enabled"]:
        values.update(disabled_by=ctx.caller.user, disabled_at=store.now())
    store.update(ctx.conn, "checks", row["id"], values, "check")
    if values["enabled"] and not row["enabled"]:
        turn_on(ctx, row["id"], store.now())
    elif values["interval"] < row["interval"]:
        ctx.conn.execute("UPDATE check_states SET next_at = min(next_at, ?) WHERE check_id = ?",
                         (store.now() + values["interval"], row["id"]))
    _after_change(ctx, values["inventory_id"])
    # A reachability check that now says its hosts not reached are problems
    # tells about those down at once.
    notify_states(ctx, store.now())
    return _check(ctx, store.fetch(ctx.conn, "checks", row["id"], "check"))


@command("check.delete", role="admin", mutating=True, agent="code",
         params={
             "id": Id(),
         })
def check_delete(ctx: Context, params: Values) -> dict:
    """Delete a check, with its states and their history."""
    store.delete(ctx.conn, "checks", params["id"], "check")
    return {}


@command("check.run", role="operator", mutating=True,
         params={
             "id": Id("The check"),
             "host_id": Id("Only this host", required=False),
         })
def check_run(ctx: Context, params: Values) -> dict:
    """Check now, without waiting for the interval: on every host of the
    check, or on one."""
    row = store.fetch(ctx.conn, "checks", params["id"], "check")
    if not row["enabled"]:
        raise Conflict("this check is turned off")
    now = store.now()
    if params["host_id"] and params["host_id"] in paused_hosts(ctx, now):
        raise Conflict("this host is in a maintenance window that pauses its checks")
    # Under the lock of the tick: planned twice, a state's first cycle is lost.
    with scheduler_lock():
        cursor = ctx.conn.execute(
            "UPDATE check_states SET next_at = ? WHERE check_id = ?"
            " AND (? IS NULL OR host_id = ?) AND run_id IS NULL",
            (now, row["id"], params["host_id"], params["host_id"]))
        if params["host_id"] and cursor.rowcount == 0:
            raise Conflict("this host is not checked by this check, or is being checked now")
        queued = plan(ctx, now)
        jobs.dispatch(ctx)
    # runs: every cycle the planning queued; cycles: those that hold this check.
    mine = [run_id for run_id in queued if row["id"] in store.loads(
        store.fetch(ctx.conn, "runs", run_id, "run")["options"], {}).get("check_ids", [])]
    return {"runs": queued, "cycles": mine}


# A check turned off for a while comes back by itself within this.
RESUME_WITHIN = 90 * 86400


def _named_checks(ctx: Context, ids: list[str]) -> list:
    """The checks named, each once; none changed unless all exist."""
    if not ids:
        raise BadRequest("name at least one check")
    return [store.fetch(ctx.conn, "checks", check_id, "check")
            for check_id in dict.fromkeys(ids)]


@command("check.disable", role="operator", mutating=True,
         params={
             "ids": Strs("The checks", max_items=1000),
             "resume_at": Int(0, 2**40, "When they are turned on again by themselves, in"
                                        " seconds since the epoch, at most 90 days ahead;"
                                        " left out, they stay off until turned on"),
             "comment": Str("Why", default="", max_length=500),
         })
def check_disable(ctx: Context, params: Values) -> dict:
    """Turn checks off, for instance while their hosts are switched off for a
    holiday: they are not run, and their states are neither shown nor told
    about. With resume_at, the tick turns them on again then. To keep the
    checks of some hosts from running in a time to come: maintenance.create
    with pause_checks."""
    rows = _named_checks(ctx, params["ids"])
    now = store.now()
    resume = params["resume_at"]
    if resume is not None and not now < resume <= now + RESUME_WITHIN:
        raise BadRequest("resume_at must be later than now and at most 90 days ahead")
    ctx.conn.executemany(
        "UPDATE checks SET enabled = 0, resume_at = ?, disabled_by = ?, disabled_at = ?,"
        " disabled_note = ?, updated_at = ? WHERE id = ?",
        [(resume, ctx.caller.user, now, params["comment"].strip(), now, row["id"])
         for row in rows])
    return {"ids": [row["id"] for row in rows]}


@command("check.enable", role="operator", mutating=True,
         params={
             "ids": Strs("The checks", max_items=1000),
         })
def check_enable(ctx: Context, params: Values) -> dict:
    """Turn checks on again: their hosts are checked at the next tick."""
    rows = _named_checks(ctx, params["ids"])
    now = store.now()
    for row in rows:
        if not row["enabled"]:
            turn_on(ctx, row["id"], now)
    return {"ids": [row["id"] for row in rows]}


@command("check.cycle", role="viewer",
         params={
             "id": Id("A check cycle: a run of the kind check"),
         })
def check_cycle(ctx: Context, params: Values) -> dict:
    """What one check cycle found, host by host and check by check: the state
    and the summary each got, as they were judged then. Empty while the cycle
    runs, and for one that ended before this was kept."""
    run = store.fetch(ctx.conn, "runs", params["id"], "run")
    if run["kind"] != "check":
        raise BadRequest("this run is not a check cycle")
    try:
        data = json.loads(jobs.read_run_file(jobs.run_dir(run["id"]), OUTCOME_FILE,
                                             16 * 1024 * 1024))
    except (OSError, ValueError):
        data = {}
    given = data.get("results") if isinstance(data, dict) else None
    names = {row["id"]: row["name"] for row in ctx.conn.execute("SELECT id, name FROM checks")}
    results = []
    # Written by fleetctl, never by the run; still checked for its shape.
    for item in given if isinstance(given, list) else []:
        if not isinstance(item, dict) or item.get("state") not in STATE_NAMES:
            continue
        results.append({"host": str(item.get("host", ""))[:255],
                        "check_id": str(item.get("check_id", ""))[:64],
                        "check": names.get(item.get("check_id"), ""),
                        "state": item["state"], "summary": str(item.get("summary", ""))[:500]})
    return {"run_id": run["id"], "status": run["status"], "results": results}


# --- commands: hosts and states ---------------------------------------------------------

def _state(row, now: float, maintenance: bool, paused: bool = False) -> dict:
    return {
        "host_id": row["host_id"], "check_id": row["check_id"], "host": row["host"],
        "check": row["check_name"], "kind": row["kind"], "inventory_id": row["inventory_id"],
        "state": None if row["state"] is None else STATE_NAMES[row["state"]],
        "hard_state": STATE_NAMES[row["hard_state"]], "state_type": row["state_type"],
        "attempt": row["attempt"], "max_attempts": row["max_attempts"],
        "summary": row["summary"], "metrics": store.loads(row["metrics"], []),
        "details": store.loads(row["details"], {}), "checked_at": row["checked_at"],
        "changed_at": row["changed_at"], "next_at": row["next_at"],
        "running": row["run_id"] is not None, "flapping": bool(row["flapping"]),
        "acknowledged": bool(row["ack_by"]), "ack_by": row["ack_by"], "ack_at": row["ack_at"],
        "ack_comment": row["ack_comment"], "in_maintenance": maintenance, "paused": paused,
        "suppressed": is_off(row["kind"], row["check_params"], row["reachable"]),
        "open_problem": is_open_problem(row),
        "stale": is_stale(row["checked_at"], row["next_at"], row["check_interval"], now),
    }


# An open problem: a confirmed (hard) state that is not ok, of a check that is
# on, that is not OFF. Over check_states s, checks c, hosts h.
OPEN_PROBLEM = f"c.enabled = 1 AND NOT ({OFF}) AND s.hard_state != 0"
# What the list of problems shows: the open ones, and those not confirmed yet
# (soft). A result kept while the host could not be reached leaves the state
# hard and ok: once another cycle reaches the host, it is no problem either.
LISTED_PROBLEM = (f"c.enabled = 1 AND NOT ({OFF})"
                  " AND (s.hard_state != 0"
                  " OR (s.state_type = 'soft' AND coalesce(s.state, 0) != 0))")


def is_open_problem(row) -> bool:
    """OPEN_PROBLEM, of a row of _STATES_QUERY (whose checks are on)."""
    return row["hard_state"] != 0 and not is_off(row["kind"], row["check_params"],
                                                 row["reachable"])


_STATES_QUERY = (
    "SELECT s.*, c.name AS check_name, c.kind, c.max_attempts, c.interval AS check_interval,"
    " c.params AS check_params,"
    " h.name AS host,"
    " h.inventory_id, h.groups, h.reachable FROM check_states s"
    " JOIN checks c ON c.id = s.check_id JOIN hosts h ON h.id = s.host_id WHERE c.enabled = 1")


def _states(ctx: Context, where: str = "", args: tuple = ()) -> list[dict]:
    now = store.now()
    rows = ctx.conn.execute(f"{_STATES_QUERY} {where}"  # noqa: S608
                            " ORDER BY h.name COLLATE NOCASE, c.name COLLATE NOCASE",
                            args).fetchall()
    windows: dict[str, bool] = {}
    paused = paused_hosts(ctx, now) if rows else set()
    out = []
    for row in rows:
        if row["host_id"] not in windows:
            windows[row["host_id"]] = in_maintenance(
                ctx, {"id": row["host_id"], "inventory_id": row["inventory_id"],
                      "groups": row["groups"]}, now)
        out.append(_state(row, now, windows[row["host_id"]], row["host_id"] in paused))
    return out


@command("state.list", role="viewer",
         params={
             "problems": Bool("Only the problems: open (confirmed, open_problem) or not"
                              " confirmed yet, on hosts not known to be unreachable"),
             "inventory_id": Id(required=False),
             "check_id": Id(required=False),
             "host_id": Id(required=False),
         })
def state_list(ctx: Context, params: Values) -> dict:
    """The state of each check on each host, with counters by hard state
    (those of hosts that cannot be reached apart, as the Overview); stale
    when it is due again for longer than its interval (at least 5 minutes):
    its cycles are late, cannot start or fail."""
    jobs.reconcile(ctx)  # a cycle that ended has results to show
    where, args = [], []
    for column, name in (("h.inventory_id", "inventory_id"), ("s.check_id", "check_id"),
                         ("s.host_id", "host_id")):
        if params[name]:
            where.append(f"{column} = ?")
            args.append(params[name])
    # The counters are those of the whole selection, problems or not, as the
    # Overview counts them: by hard state, those of unreachable hosts apart.
    counts, _hosts = hard_counts(ctx, " AND ".join(where) or "1 = 1", tuple(args))
    if params["problems"]:
        where.append(LISTED_PROBLEM)
    states = _states(ctx, "".join(f" AND {part}" for part in where), tuple(args))
    return {"states": states, "counts": counts}


def _host(row, counts: dict) -> dict:
    data = {key: row[key] for key in ("id", "inventory_id", "name", "address", "platform", "os",
                                      "facts_at", "created_at")}
    data.update(groups=store.loads(row["groups"], []), facts=store.loads(row["facts"], {}),
                reachable=None if row["reachable"] is None else bool(row["reachable"]),
                inventory=row["inventory"], states=counts, checked=bool(row["checked"]))
    return data


@command("host.list", role="viewer",
         params={
             "inventory_id": Id(required=False),
         })
def host_list(ctx: Context, params: Values) -> dict:
    """The hosts of the inventories, with what they are and their checks by
    state; checked when some check that is on looks after it."""
    rows = ctx.conn.execute(
        f"SELECT h.*, i.name AS inventory, {cmdb.CHECKED_HOST} AS checked FROM hosts h"  # noqa: S608
        " JOIN inventories i ON i.id = h.inventory_id"
        " WHERE (? IS NULL OR h.inventory_id = ?) ORDER BY h.name COLLATE NOCASE, i.name",
        (params["inventory_id"], params["inventory_id"])).fetchall()
    counts: dict[str, dict] = defaultdict(lambda: {"ok": 0, "warning": 0, "critical": 0,
                                                  "unknown": 0, "pending": 0, "unreachable": 0})
    for found in ctx.conn.execute(
            f"SELECT s.host_id, s.state, ({OFF}) AS off, count(*) AS n FROM check_states s"  # noqa: S608
            " JOIN checks c ON c.id = s.check_id JOIN hosts h ON h.id = s.host_id"
            " WHERE c.enabled = 1 GROUP BY s.host_id, s.state, off"):
        key = ("unreachable" if found["off"] else "pending" if found["state"] is None
               else STATE_NAMES[found["state"]])
        counts[found["host_id"]][key] += found["n"]
    return {"hosts": [_host(row, counts[row["id"]]) for row in rows]}


@command("host.get", role="viewer",
         params={
             "id": Id(),
         })
def host_get(ctx: Context, params: Values) -> dict:
    """One host: what it is, the state of each of its checks, the last changes."""
    jobs.reconcile(ctx)
    row = ctx.conn.execute(
        f"SELECT h.*, i.name AS inventory, {cmdb.CHECKED_HOST} AS checked FROM hosts h"  # noqa: S608
        " JOIN inventories i ON i.id = h.inventory_id WHERE h.id = ?", (params["id"],)).fetchone()
    if row is None:
        store.fetch(ctx.conn, "hosts", params["id"], "host")
    states = _states(ctx, " AND s.host_id = ?", (row["id"],))
    counts = {"ok": 0, "warning": 0, "critical": 0, "unknown": 0, "pending": 0}
    for state in states:
        counts[state["state"] or "pending"] += 1
    changes = ctx.conn.execute(
        "SELECT x.*, c.name AS check_name FROM state_changes x JOIN checks c ON c.id = x.check_id"
        " WHERE x.host_id = ? ORDER BY x.ts DESC, x.id DESC LIMIT 100", (row["id"],)).fetchall()
    return {**_host(row, counts), "checks": states,
            "changes": [{"check_id": change["check_id"], "check": change["check_name"],
                         "ts": change["ts"], "state": STATE_NAMES[change["state"]],
                         "state_type": change["state_type"], "summary": change["summary"]}
                        for change in changes],
            "in_maintenance": in_maintenance(ctx, row, store.now())}


_STATE_KEY = {"host_id": Id(), "check_id": Id()}


def _state_row(ctx: Context, params: Values):
    row = ctx.conn.execute("SELECT * FROM check_states WHERE host_id = ? AND check_id = ?",
                           (params["host_id"], params["check_id"])).fetchone()
    if row is None:
        store.fetch(ctx.conn, "hosts", params["host_id"], "host")
        store.fetch(ctx.conn, "checks", params["check_id"], "check")
        raise Conflict("this host is not checked by this check")
    return row


@command("state.ack", role="operator", mutating=True,
         params={**_STATE_KEY, "comment": Str(default="", max_length=500)})
def state_ack(ctx: Context, params: Values) -> dict:
    """Acknowledge a problem: someone is on it. No reminder is sent while it
    lasts; it ends when the check is ok again."""
    row = _state_row(ctx, params)
    if row["hard_state"] == OK:
        raise Conflict("there is no problem to acknowledge")
    ctx.conn.execute("UPDATE check_states SET ack_by = ?, ack_at = ?, ack_comment = ?"
                     " WHERE host_id = ? AND check_id = ?",
                     (ctx.caller.user, store.now(), params["comment"].strip(), row["host_id"],
                      row["check_id"]))
    return {}


@command("state.unack", role="operator", mutating=True, params=_STATE_KEY)
def state_unack(ctx: Context, params: Values) -> dict:
    """Take back an acknowledgement."""
    row = _state_row(ctx, params)
    ctx.conn.execute("UPDATE check_states SET ack_by = '', ack_at = NULL, ack_comment = ''"
                     " WHERE host_id = ? AND check_id = ?", (row["host_id"], row["check_id"]))
    return {}


# --- commands: maintenance -------------------------------------------------------------

def _maintenance(ctx: Context, row) -> dict:
    data = {key: row[key] for key in ("id", "inventory_id", "host_id", "starts_at", "ends_at",
                                      "comment", "created_by", "created_at")}
    data.update(group=row["host_group"], pause_checks=bool(row["pause_checks"]))
    host = ctx.conn.execute("SELECT name FROM hosts WHERE id = ?", (row["host_id"],)).fetchone()
    inventory = ctx.conn.execute("SELECT name FROM inventories WHERE id = ?",
                                 (row["inventory_id"],)).fetchone()
    data["host"] = host["name"] if host else ""
    data["inventory"] = inventory["name"] if inventory else ""
    return data


@command("maintenance.list", role="viewer")
def maintenance_list(ctx: Context, params: Values) -> dict:
    """The maintenance windows that are open or to come, and those ended in the last week."""
    rows = ctx.conn.execute("SELECT * FROM maintenances WHERE ends_at > ? ORDER BY starts_at",
                            (store.now() - 7 * 86400,)).fetchall()
    return {"maintenances": [_maintenance(ctx, row) for row in rows], "now": store.now()}


@command("maintenance.create", role="operator", mutating=True,
         params={
             "inventory_id": Id(),
             "host_id": Id("One host, or else a group", required=False),
             "group": Str("A group of the inventory, or all", default="", max_length=128),
             "starts_at": Int(0, 2**40, "When it begins, in seconds since the epoch; now"
                                        " by default"),
             "ends_at": Int(0, 2**40, "When it ends, in seconds since the epoch"),
             "comment": Str(default="", max_length=500),
             "pause_checks": Bool("Also keep their checks from running while it lasts, as for"
                                  " hosts switched off; they are checked again when it ends"),
         })
def maintenance_create(ctx: Context, params: Values) -> dict:
    """Open a maintenance window: nothing about the hosts in it is told while
    it lasts. Their checks still run, unless pause_checks; what is still a
    problem when it ends is told then."""
    inventory = store.usable(store.fetch(ctx.conn, "inventories", params["inventory_id"],
                                         "inventory"), "inventory")
    group = params["group"].strip()
    host_id = params["host_id"]
    if (host_id is None) == (not group):
        raise BadRequest("name either a host or a group")
    if host_id is not None:
        host = store.fetch(ctx.conn, "hosts", host_id, "host")
        if host["inventory_id"] != inventory["id"]:
            raise BadRequest("this host is not in this inventory")
    else:
        check_group(group)
    now = store.now()
    starts = params["starts_at"] if params["starts_at"] is not None else int(now)
    ends = params["ends_at"]
    if ends is None or ends <= max(starts, now):
        raise BadRequest("ends_at must be later than now and than starts_at")
    if ends - starts > 90 * 86400:
        raise BadRequest("a maintenance window lasts at most 90 days")
    maintenance_id = store.new_id("m")
    store.insert(ctx.conn, "maintenances", {
        "id": maintenance_id, "inventory_id": inventory["id"], "host_id": host_id,
        "host_group": group if host_id is None else "", "starts_at": starts, "ends_at": ends,
        "comment": params["comment"].strip(), "pause_checks": int(params["pause_checks"]),
        "created_by": ctx.caller.user, "created_at": now}, "maintenance")
    return _maintenance(ctx, store.fetch(ctx.conn, "maintenances", maintenance_id,
                                         "maintenance"))


@command("maintenance.delete", role="operator", mutating=True,
         params={
             "id": Id(),
         })
def maintenance_delete(ctx: Context, params: Values) -> dict:
    """Close a maintenance window, or take back one to come."""
    row = store.fetch(ctx.conn, "maintenances", params["id"], "maintenance")
    now = store.now()
    if row["starts_at"] <= now < row["ends_at"]:
        # Ended now rather than forgotten: what it held back is told at the next tick.
        ctx.conn.execute("UPDATE maintenances SET ends_at = ? WHERE id = ?", (now, row["id"]))
    else:
        store.delete(ctx.conn, "maintenances", row["id"], "maintenance")
    return {}
