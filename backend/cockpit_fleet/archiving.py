"""The archive of old rows: runs, state changes and audit records past their
retention ([archive]) leave the database as one gzipped JSON Lines file per
table and month, in a directory of the state directory that only
administrators read.

A month goes once all of it is past its retention, so a file is written once
and never changed. It is written to a temporary name, synced and read back;
then its rows are deleted and the file renamed in one transaction, with an
audit record naming it. Should the process stop between the rename and the
commit, the next tick finds the file and the rows: it deletes the rows the
file holds, and writes those it does not into a file of its own (`-2`).
"""

import calendar
import gzip
import hashlib
import json
import os
import re
import shutil
import sqlite3
import time
import traceback
from collections.abc import Callable, Iterator
from dataclasses import dataclass

from . import audit, jobs, journal, paths
from .cli import Context, Str, Values, command
from .errors import BadRequest, NotFound

DAY = 86400
NAME_RE = re.compile(r"(audit|state_changes|runs)-(\d{4})-(\d{2})(?:-(\d{1,4}))?\.jsonl\.gz")
# Ids deleted in one statement at most.
_CHUNK = 500
_JSON_COLUMNS = ("options", "stats", "artifacts")


@dataclass(frozen=True)
class Table:
    name: str
    time: str  # the column a row's month is taken from
    where: str  # which rows go at all
    days: Callable  # its retention from the configuration; 0 keeps the rows
    rows: Callable  # (conn, start, end) -> rows as they are written


def _audit_rows(conn: sqlite3.Connection, start: float, end: float) -> Iterator[dict]:
    for row in conn.execute("SELECT * FROM audit WHERE ts >= ? AND ts < ? ORDER BY id",
                            (start, end)):
        yield dict(row)


def _state_rows(conn: sqlite3.Connection, start: float, end: float) -> Iterator[dict]:
    # Their host and check by name: their ids mean nothing once deleted.
    for row in conn.execute(
            "SELECT s.*, h.name AS host, c.name AS \"check\" FROM state_changes s"
            " LEFT JOIN hosts h ON h.id = s.host_id LEFT JOIN checks c ON c.id = s.check_id"
            " WHERE s.ts >= ? AND s.ts < ? ORDER BY s.id", (start, end)):
        yield dict(row)


# Check cycles have their own retention, network scans are kept until deleted;
# a run that has not ended waits, and goes into a file of its own (-2) once
# its month is archived.
_NOT_ARCHIVED = "('check', 'netscan')"
_RUNS_WHERE = f"kind NOT IN {_NOT_ARCHIVED} AND finished_at IS NOT NULL"


def _run_rows(conn: sqlite3.Connection, start: float, end: float) -> Iterator[dict]:
    for row in conn.execute(
            "SELECT r.*, t.name AS template, p.name AS project, i.name AS inventory,"  # noqa: S608
            " s.name AS schedule, w.name AS workflow FROM runs r"
            " LEFT JOIN templates t ON t.id = r.template_id"
            " LEFT JOIN projects p ON p.id = r.project_id"
            " LEFT JOIN inventories i ON i.id = r.inventory_id"
            " LEFT JOIN schedules s ON s.id = r.schedule_id"
            " LEFT JOIN workflows w ON w.id = r.workflow_id"
            f" WHERE r.created_at >= ? AND r.created_at < ? AND r.kind NOT IN {_NOT_ARCHIVED}"
            " AND r.finished_at IS NOT NULL"
            " ORDER BY r.created_at, r.id", (start, end)):
        run = dict(row)
        for key in _JSON_COLUMNS:
            if isinstance(run.get(key), str):
                try:
                    run[key] = json.loads(run[key])
                except ValueError:
                    pass
        approval = conn.execute("SELECT * FROM approvals WHERE run_id = ?",
                                (run["id"],)).fetchone()
        if approval is not None:
            run["approval"] = {key: approval[key] for key in approval.keys() if key != "run_id"}
        yield run


def _runs_days(config) -> int:
    # A run whose output is kept for ever stays; one is not archived before
    # its output is deleted.
    if not config.archive_runs_days or not config.runs_keep_days:
        return 0
    return max(config.archive_runs_days, config.runs_keep_days)


TABLES = (
    Table("audit", "ts", "1", lambda config: config.archive_audit_days, _audit_rows),
    Table("state_changes", "ts", "1", lambda config: config.archive_state_changes_days,
          _state_rows),
    Table("runs", "created_at", _RUNS_WHERE, _runs_days, _run_rows),
)


def _month(ts: float) -> tuple[str, float, float]:
    """The UTC month TS falls in: its name and bounds."""
    moment = time.gmtime(ts)
    year, month = moment.tm_year, moment.tm_mon
    start = calendar.timegm((year, month, 1, 0, 0, 0))
    after = (year + month // 12, month % 12 + 1)
    return f"{year:04d}-{month:02d}", start, calendar.timegm((*after, 1, 0, 0, 0))


def _files_of(table: str, month: str) -> list[str]:
    try:
        names = os.listdir(paths.ARCHIVE_DIR)
    except FileNotFoundError:
        return []
    out = []
    for name in names:
        found = NAME_RE.fullmatch(name)
        if found and found.group(1) == table and f"{found.group(2)}-{found.group(3)}" == month:
            out.append(name)
    return sorted(out)


def _ids_in(name: str) -> set:
    with gzip.open(paths.ARCHIVE_DIR / name, "rt", encoding="utf-8") as source:
        return {json.loads(line)["id"] for line in source if line.strip()}


def _sync_dir() -> None:
    fd = os.open(paths.ARCHIVE_DIR, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _write(path, rows: list[dict]) -> str:
    """Write ROWS to PATH, synced; read it back; its sha256."""
    with open(path, "xb") as raw:
        with gzip.GzipFile(fileobj=raw, mode="wb", mtime=0, filename="") as out:
            for row in rows:
                out.write((json.dumps(row, ensure_ascii=False, default=str) + "\n").encode())
        raw.flush()
        os.fsync(raw.fileno())
    digest = hashlib.sha256()
    count = 0
    with open(path, "rb") as raw:
        while chunk := raw.read(1 << 20):
            digest.update(chunk)
    with gzip.open(path, "rt", encoding="utf-8") as source:
        for line in source:
            json.loads(line)
            count += 1
    if count != len(rows):
        raise OSError(f"{path} holds {count} rows of {len(rows)}")
    return digest.hexdigest()


def _archive_month(ctx: Context, table: Table, month: str, start: float, end: float) -> dict:
    conn = ctx.conn
    rows = list(table.rows(conn, start, end))
    archived: set = set()
    for name in _files_of(table.name, month):
        archived |= _ids_in(name)
    fresh = [row for row in rows if row["id"] not in archived]
    paths.ARCHIVE_DIR.mkdir(mode=0o700, exist_ok=True)
    name = digest = tmp = None
    if fresh:
        taken = _files_of(table.name, month)
        name = f"{table.name}-{month}.jsonl.gz"
        serial = 1
        while name in taken:
            serial += 1
            name = f"{table.name}-{month}-{serial}.jsonl.gz"
        tmp = paths.ARCHIVE_DIR / f".{name}.tmp"
        tmp.unlink(missing_ok=True)
        try:
            digest = _write(tmp, fresh)
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
    ids = [row["id"] for row in rows]
    conn.execute("BEGIN IMMEDIATE")
    try:
        for index in range(0, len(ids), _CHUNK):
            chunk = ids[index:index + _CHUNK]
            conn.execute(f"DELETE FROM {table.name} WHERE id IN"  # noqa: S608
                         f" ({', '.join('?' * len(chunk))})", chunk)
        if name is not None:
            audit.record(conn, ctx.caller, "archive.write",
                         {"path": name, "table": table.name, "month": month,
                          "rows": len(fresh), "until": end, "sha256": digest}, "ok")
            os.replace(tmp, paths.ARCHIVE_DIR / name)
            _sync_dir()
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        if tmp is not None:
            tmp.unlink(missing_ok=True)
        raise
    if table.name == "runs":
        for run_id in ids:
            shutil.rmtree(jobs.run_dir(run_id), ignore_errors=True)
    return {"month": month, "rows": len(fresh), "deleted": len(ids), "file": name}


def archive_due(ctx: Context, now: float) -> dict:
    """For each table, its oldest month when all of it is past its
    retention: one month a table at each tick."""
    out = {}
    for table in TABLES:
        days = table.days(ctx.config)
        if not days:
            continue
        oldest = ctx.conn.execute(
            f"SELECT min({table.time}) FROM {table.name} WHERE {table.where}"  # noqa: S608
        ).fetchone()[0]
        if oldest is None:
            continue
        month, start, end = _month(oldest)
        if end > now - days * DAY:
            continue
        try:
            out[table.name] = _archive_month(ctx, table, month, start, end)
        except Exception:  # noqa: BLE001  (one table must not hold up the others)
            journal.send(f"archive: {table.name} of {month} failed", 3,
                         FLEET_TRACEBACK=traceback.format_exc())
    return out


def _check_name(name: str) -> str:
    if not NAME_RE.fullmatch(name):
        raise BadRequest(f"not a file of the archive: {name}")
    return name


@command("archive.list", role="admin")
def archive_list(ctx: Context, params: Values) -> dict:
    """The files of the archive of old runs, state changes and audit records,
    one per table and month, with their size; and how many days each table
    keeps its rows before they are archived (0: never archived)."""
    files = []
    try:
        entries = list(os.scandir(paths.ARCHIVE_DIR))
    except FileNotFoundError:
        entries = []
    for entry in entries:
        found = NAME_RE.fullmatch(entry.name)
        if not found or not entry.is_file(follow_symlinks=False):
            continue
        status = entry.stat(follow_symlinks=False)
        files.append({"path": entry.name, "table": found.group(1),
                      "month": f"{found.group(2)}-{found.group(3)}",
                      "bytes": status.st_size, "modified": status.st_mtime})
    files.sort(key=lambda item: (item["table"], item["month"], item["path"]))
    return {"files": files, "bytes": sum(item["bytes"] for item in files),
            "days": {table.name: table.days(ctx.config) for table in TABLES}}


@command("archive.read", role="admin", mutating=True, tool=False, stream="out", params={
    "path": Str("The name of a file of the archive", required=True),
})
def archive_read(ctx: Context, params: Values) -> dict:
    """The bytes of a file of the archive, written out as they are, not in an
    answer; in the audit trail, as a copy of the file."""
    name = _check_name(params["path"])
    try:
        fd = os.open(paths.ARCHIVE_DIR / name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    except FileNotFoundError:
        raise NotFound(f"no such file in the archive: {name}") from None
    ctx.output = os.fdopen(fd, "rb")
    return {"path": name, "size": os.fstat(fd).st_size}


@command("archive.delete", role="admin", mutating=True, tool=False, params={
    "path": Str("The name of a file of the archive", required=True),
})
def archive_delete(ctx: Context, params: Values) -> dict:
    """Delete a file of the archive, and the rows it holds with it: nothing
    else keeps them."""
    name = _check_name(params["path"])
    try:
        os.unlink(paths.ARCHIVE_DIR / name)
    except FileNotFoundError:
        raise NotFound(f"no such file in the archive: {name}") from None
    return {"path": name, "deleted": True}
