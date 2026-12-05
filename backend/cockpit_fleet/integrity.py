"""Whether the database is sound, as SQLite checks its own file: a quick
check once a day at the tick, a full one when an administrator asks. The
last outcome is kept in a file of the state directory, not in the database,
which may refuse the write when it is damaged; a damaged one is written to
the journal at each check and told, once, to the rules that ask for it.
"""

import json
import os
import socket
import sqlite3
import time

from . import journal, notify, paths, store
from .cli import Context, Values, command

DAY = 86400
# A damaged database is checked again sooner: once restored, it says so soon.
_AGAIN = 3600
# The lines of what SQLite finds wrong that are kept and shown.
LINES = 20
_PRAGMAS = {"quick": "quick_check", "full": "integrity_check"}


def read() -> dict | None:
    """The outcome of the last check, or None before the first."""
    try:
        return json.loads(paths.INTEGRITY_FILE.read_text())
    except (OSError, ValueError):
        return None


def _write(outcome: dict) -> None:
    temporary = paths.INTEGRITY_FILE.with_name(f".{paths.INTEGRITY_FILE.name}.tmp")
    temporary.write_text(json.dumps(outcome))
    os.replace(temporary, paths.INTEGRITY_FILE)


def check(ctx: Context, mode: str) -> dict:
    """Check the database (MODE quick or full), keep the outcome, and say
    when it is damaged."""
    started = time.monotonic()
    try:
        rows = ctx.conn.execute(f"PRAGMA {_PRAGMAS[mode]}({LINES})").fetchall()
        lines = [line for row in rows for line in str(row[0]).splitlines()]
    except sqlite3.DatabaseError as error:  # a file too damaged to be read through
        lines = [str(error)]
    sound = lines == ["ok"]
    # Without the heading SQLite puts before what it found in a database.
    lines = ([line for line in lines if not line.startswith("*** in database")] or lines)[:LINES]
    before = read()
    outcome = {"checked_at": store.now(), "mode": mode, "sound": sound,
               "seconds": round(time.monotonic() - started, 2),
               "errors": [] if sound else lines,
               # Told once, until a check finds it sound again.
               "told": bool(not sound and before and not before["sound"] and before.get("told"))}
    if not sound:
        journal.send(f"integrity: the database is damaged: {lines[0]}", 2,
                     FLEET_INTEGRITY_ERRORS="\n".join(lines))
        if not outcome["told"]:
            try:
                notify.system_event(ctx, "damaged", {
                    "event": "damaged", "title": f"{paths.DATABASE} on {socket.gethostname()}",
                    "summary": "; ".join(lines[:3]), "since": outcome["checked_at"],
                    "page": "system"}, "")
                outcome["told"] = True
            except sqlite3.Error:  # the outbox is in the same file: tried at the next check
                pass
    _write(outcome)
    return outcome


def integrity_due(ctx: Context, now: float) -> dict | None:
    """The tick's quick check, once a day; once an hour while the last found
    the database damaged."""
    last = read()
    if last and now - last["checked_at"] < (DAY if last["sound"] else _AGAIN):
        return None
    return check(ctx, "quick")


@command("system.integrity", role="admin", mutating=True, agent="run")
def system_integrity(ctx: Context, params: Values) -> dict:
    """Check the whole database now, as SQLite's integrity_check does: every
    page, every b-tree, and every index against its table. It reads the
    whole file: seconds for a GB. The outcome is kept and shown in the
    system's health; the tick makes a quicker check of its own once a day."""
    return check(ctx, "full")
