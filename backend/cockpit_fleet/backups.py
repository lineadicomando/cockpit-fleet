"""Backups the controller makes of itself: once a day at the tick, at
[backup] hour, or when an administrator asks; the last [backup] keep of them
are kept in /var/backups/cockpit-fleet.

A backup is one .tar.gz laid out as the file system is, so that
'tar -C / -xzf' puts it back (docs/backup.md): the database, copied with
SQLite's backup (consistent while runs write) and checked before it goes in;
projects, inventories, documents; the files of /etc/cockpit-fleet but the
secrets, which are of no use on another machine. Not the store, the output
of runs nor the archive, which may be large: backup.md says how to copy them.

A database the last integrity check found damaged is not backed up: the
backups kept are better than a copy of the damage. An old backup is deleted
only once a new one is written and read back.
"""

import json
import os
import re
import socket
import sqlite3
import tarfile
import time
from pathlib import Path

from . import audit, integrity, journal, notify, paths, store
from .cli import Context, Str, Values, command
from .errors import NotFound

NAME_RE = re.compile(r"cockpit-fleet-(\d{8}-\d{6})\.tar\.gz")
# A backup that failed is tried again after this long, not at each tick.
_RETRY = 3600
# What goes in beside the database, as the paths of the file system.
_TREES = ("PROJECTS_DIR", "INVENTORIES_DIR", "DOCUMENTS_DIR", "DOCUMENTS_REPO")
_ETC = Path("/etc/cockpit-fleet")


def read_outcome() -> dict | None:
    """The outcome of the last backup tried, or None before the first."""
    try:
        return json.loads(paths.BACKUP_STATE.read_text())
    except (OSError, ValueError):
        return None


def _write_outcome(outcome: dict) -> None:
    temporary = paths.BACKUP_STATE.with_name(f".{paths.BACKUP_STATE.name}.tmp")
    temporary.write_text(json.dumps(outcome))
    os.replace(temporary, paths.BACKUP_STATE)


def _files() -> list[dict]:
    try:
        entries = list(os.scandir(paths.BACKUP_DIR))
    except FileNotFoundError:
        return []
    files = []
    for entry in entries:
        if NAME_RE.fullmatch(entry.name) and entry.is_file(follow_symlinks=False):
            status = entry.stat(follow_symlinks=False)
            files.append({"path": entry.name, "bytes": status.st_size,
                          "modified": status.st_mtime})
    return sorted(files, key=lambda item: item["path"])


def _etc_files() -> list[Path]:
    """The files of /etc/cockpit-fleet a restore needs: all but the secrets."""
    try:
        entries = sorted(_ETC.iterdir())
    except FileNotFoundError:
        return []
    return [entry for entry in entries if entry != paths.SECRETS_DIR]


def _copy_database(ctx: Context, target: Path) -> None:
    target.unlink(missing_ok=True)
    copy = sqlite3.connect(target)
    try:
        ctx.conn.backup(copy)
        found = [row[0] for row in copy.execute("PRAGMA quick_check(5)")]
    finally:
        copy.close()
    if found != ["ok"]:
        raise OSError(f"the copy of the database is not sound: {'; '.join(found)}")


def _make(ctx: Context, now: float) -> dict:
    paths.BACKUP_DIR.mkdir(mode=0o700, exist_ok=True)
    name = f"cockpit-fleet-{time.strftime('%Y%m%d-%H%M%S', time.localtime(now))}.tar.gz"
    partial = paths.BACKUP_DIR / f".{name}.partial"
    database = paths.BACKUP_DIR / ".fleet.db.partial"
    try:
        _copy_database(ctx, database)
        # Read by root and the service account alone, whatever umask the caller has.
        partial.touch(mode=0o600)
        os.chmod(partial, 0o600)
        with tarfile.open(partial, "w:gz") as tar:
            tar.add(database, arcname=str(paths.DATABASE).lstrip("/"), recursive=False)
            for attribute in _TREES:
                tree = getattr(paths, attribute)
                if tree.exists():
                    tar.add(tree, arcname=str(tree).lstrip("/"))
            for entry in _etc_files():
                tar.add(entry, arcname=str(entry).lstrip("/"))
        # Read back: a file the disk did not keep whole is no backup.
        with tarfile.open(partial, "r:gz") as tar:
            members = sum(1 for _ in tar)
        os.replace(partial, paths.BACKUP_DIR / name)
    finally:
        partial.unlink(missing_ok=True)
        database.unlink(missing_ok=True)
    return {"path": name, "bytes": (paths.BACKUP_DIR / name).stat().st_size,
            "members": members}


def _prune(keep: int) -> list[str]:
    files = _files()
    gone = [item["path"] for item in files[:max(len(files) - keep, 0)]]
    for name in gone:
        (paths.BACKUP_DIR / name).unlink(missing_ok=True)
    return gone


def back_up(ctx: Context, now: float, keep: int) -> dict:
    """Make a backup, keep its outcome, delete those beyond KEEP once it is
    written, and say when it failed."""
    started = time.monotonic()
    before = read_outcome()
    outcome: dict = {"at": now, "ok": False, "error": "", "path": "", "bytes": 0}
    checked = integrity.read()
    try:
        if checked and not checked["sound"]:
            raise OSError("the last integrity check found the database damaged:"
                          " the backups kept are left as they are")
        made = _make(ctx, now)
        outcome.update(ok=True, path=made["path"], bytes=made["bytes"],
                       deleted=_prune(keep))
    except (OSError, sqlite3.Error, tarfile.TarError) as error:
        outcome["error"] = str(error)
    outcome["seconds"] = round(time.monotonic() - started, 2)
    # Told once, until a backup is made again.
    outcome["told"] = bool(not outcome["ok"] and before and not before["ok"]
                           and before.get("told"))
    if outcome["ok"]:
        audit.record(ctx.conn, ctx.caller, "backup.write",
                     {"path": outcome["path"], "bytes": outcome["bytes"],
                      "deleted": outcome["deleted"]}, "ok")
    else:
        journal.send(f"backup: failed: {outcome['error']}", 3)
        if not outcome["told"]:
            try:
                notify.system_event(ctx, "backup_failed", {
                    "event": "backup_failed", "title": socket.gethostname(),
                    "summary": outcome["error"], "since": now, "page": "system"}, "")
                outcome["told"] = True
            except sqlite3.Error:
                pass
    _write_outcome(outcome)
    return outcome


def _mark(now: float, hour: int) -> float:
    """The time of the last [backup] hour, local time, at or before NOW."""
    moment = time.localtime(now)
    mark = time.mktime((moment.tm_year, moment.tm_mon, moment.tm_mday, hour, 0, 0, 0, 0, -1))
    if mark > now:
        mark = time.mktime((moment.tm_year, moment.tm_mon, moment.tm_mday - 1, hour, 0, 0,
                            0, 0, -1))
    return mark


def backup_due(ctx: Context, now: float) -> dict | None:
    """The tick's backup: once a day from [backup] hour; a failed one again
    an hour later."""
    keep = ctx.config.backup_keep
    if not keep:
        return None
    last = read_outcome()
    if last and last["at"] >= _mark(now, ctx.config.backup_hour):
        if last["ok"] or now - last["at"] < _RETRY:
            return None
    return back_up(ctx, now, keep)


def _check_name(name: str) -> str:
    if not NAME_RE.fullmatch(name):
        raise NotFound(f"no such backup: {name}")
    return name


@command("backup.list", role="admin")
def backup_list(ctx: Context, params: Values) -> dict:
    """The backups the controller made of itself, oldest first, with their
    size; how many are kept and at which hour a day's is made ([backup];
    keep 0: none); and the outcome of the last one tried."""
    files = _files()
    return {"files": files, "bytes": sum(item["bytes"] for item in files),
            "dir": str(paths.BACKUP_DIR), "hour": ctx.config.backup_hour,
            "keep": ctx.config.backup_keep, "last": read_outcome()}


@command("backup.now", role="admin", mutating=True, agent="run")
def backup_now(ctx: Context, params: Values) -> dict:
    """Make a backup now: the database, projects, inventories, documents and
    the configuration but its secrets, as one .tar.gz; those beyond [backup]
    keep (at least this one) are then deleted. It takes a few seconds for a
    database of some hundred MB."""
    return back_up(ctx, store.now(), max(ctx.config.backup_keep, 1))


@command("backup.read", role="admin", mutating=True, tool=False, stream="out", params={
    "path": Str("The name of a backup", required=True),
})
def backup_read(ctx: Context, params: Values) -> dict:
    """The bytes of a backup, written out as they are, not in an answer; in
    the audit trail, as a copy of the file."""
    name = _check_name(params["path"])
    try:
        fd = os.open(paths.BACKUP_DIR / name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    except FileNotFoundError:
        raise NotFound(f"no such backup: {name}") from None
    ctx.output = os.fdopen(fd, "rb")
    return {"path": name, "size": os.fstat(fd).st_size}
