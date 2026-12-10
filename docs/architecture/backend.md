# The backend interface

`fleetctl COMMAND < params.json` is the only way the web console talks to the
backend. The command is a name from a registry (`cli.py`); parameters are a
JSON object on stdin; the answer is one JSON object, `{"ok": true, "data": …}`
or `{"ok": false, "error": {"code", "message"}}`. The exit status is 0
whenever an answer was written, so a failed exit means the backend was not
reached (a command that streams writes its error on stderr and exits 1).

The input is at most 1 MB (`cli.MAX_INPUT`) but for commands that declare
their own `max_input`: `file.write`, `doc.write`, `doc.render` (about 2 MB),
`config.import` (8 MB), and about 67 MB (50 MB in base64) for
`project.upload`, `inventory.create`, `file.change`, `file.import`,
`file.push`. Commands that move files of any size declare `stream=`
([The store](store.md)): `store.put` and `doc.put` read their parameters on
the first line and the bytes after; `store.read`, `store.archive`,
`doc.get`, `backup.read` and `archive.read` write the bytes instead of an
answer and take their path(s) in argv; `store.sftp` speaks SFTP on its input and output.

- **Who is calling.** fleetctl runs only as the service account, so it is
  always reached through sudo, which sets `SUDO_UID` beyond the caller's
  reach. Only plain ASCII digits are read as an account; anything else
  `int()` would take gives no role. Without `SUDO_UID` the caller is the
  account itself (the units of the scheduler, of a run's end, of
  notifications): `system`, an administrator (`auth.py`).
- **Roles.** `cockpit-fleet-viewer`, `-operator`, `-admin`; the highest group
  wins; root is an administrator. Every command declares its least role,
  checked in one place before the handler runs.
- **Rights.** A group that adds one thing to any role, or stands alone:
  `cockpit-fleet-approver` gives `approve` ([Approvals](approvals.md)). A
  command naming a right besides its role allows either. A call made for an
  agent has no right.
- **Audit.** Commands that change something, and every refusal (by role, by
  the ceiling of agents, or by the command itself, such as approving one's
  own launch), go to the `audit` table and the journal (`journalctl -t
  cockpit-fleet`; `FLEET_USER`, `FLEET_COMMAND`, `FLEET_OUTCOME`, and
  `FLEET_VIA` for a call made for an agent). `audit.list` (admin) reads the
  table newest first, filtered by user, command or area, outcome, calls for
  an agent, and an object named in the parameters (`instr`: a scan, no
  index). Each record comes with the objects its parameters name (`id`,
  `..._id`, `..._ids`; ten at most), kind and name from `objects.names`:
  names are not stored, so a deleted object shows its identifier only.
  Parameters marked secret (`redact=`) are replaced before storing, and so
  is a value typed where a secret was expected (a survey's secret answer in
  clear rather than a ticket, or a default for it): the refusing error
  carries the value, and the record masks it wherever it appears.
  Identifiers and the limit are kept whole, other values cut at 200
  characters. An agent's call to a command that is not a tool
  (`tool=False`) is refused here too, not only by `fleet-mcp`.
  `fleet-secret`, as root, cannot write the database: it logs to the
  journal only.
- **Database.** SQLite in WAL mode at `/var/lib/cockpit-fleet/fleet.db`, mode
  0600. Migrations (`db.MIGRATIONS`, append-only) are applied under a lock on
  connect, with foreign keys off so that a table others refer to can be
  rebuilt; a database from a newer version is refused. The lock is taken
  only when there is something to migrate, so that a read does not wait for
  a writer. Locks are waited for 30 s (`BUSY_TIMEOUT`): the checkpoint of
  the last connection that closes keeps out who opens for as long as its
  fsync takes, seconds on a busy disk. The kinds of projects and of runs
  are checked by the commands, not the schema. SQLite is the
  distribution's: 3.46 on Debian 13 (CI's), newer on Fedora 44; a
  migration that uses JSON functions is tested on 3.46 too (its
  `json_extract` cannot read a path from `json_each.fullkey` for a key
  with a `"`: read `value` instead, as migration 48 does).
- **Configuration.** `/etc/cockpit-fleet/config.toml`, root-owned. A missing
  file means defaults; an unknown key is an error, so a typo cannot leave a
  limit at its default. `config.show` (admin) gives the values in force.

An administrator of the machine in no role group is refused by sudo. With
Cockpit's administrative access on, the frontend retries as root and gets
the admin role; the audit trail then shows `root`, not the person.

How a command is added: [adding.md](adding.md). The declared
parameters check the input before the handler runs (an unknown one is
refused) and describe the command as JSON Schema to an agent. A command
with several forms (a project of one kind or another) declares the
parameters of all and refuses those that mean nothing in the form asked.
