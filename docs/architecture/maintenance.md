# Maintenance

Every retention is applied in `maintenance.tidy`, at each `scheduler.tick`
after the checks; it also runs the store's digests and the refresh of its
sources. Only the outbox of notifications is pruned by its own delivery
(90 days). A step that fails is written to the journal and does not stop
the others.

| What | Kept | How |
|---|---|---|
| Check cycles | `[checks] keep_days` (7) | row and directory deleted, with what the cycle found |
| What check cycles took (`cycles`, `cycle_lag`) | 30 days | deleted |
| Output of other runs | `[runs] keep_days` (90; 0 keeps it) | directory deleted, 500 a tick at most; the row stays with its outcome and `pruned_at` |
| Directories of `runs/` with no run | a day | deleted; looked through once an hour (a stamp file) |
| Store uploads not resumed | 7 days | deleted (`storage.digest_pending`) |
| Farms of the store of runs not running | a day | deleted (`storage.digest_pending`) |
| What a download that ended short brought | 7 days | deleted (`storage.refresh_due`) |
| CMDB changes | 365 days | deleted |
| Metrics | `[metrics]` (14, 90, 730 days) | deleted, see [Time series](time-series.md) |
| Runs, state changes, audit | `[archive]` (365 days; 0 keeps them) | archived, then deleted (below) |
| A network scan | until an administrator deletes it | `netscan.delete`, [The network](network.md) |

A run whose output was deleted says so in its page, in `fleet log` and in
`fleet result`: its status, rc and outcome per host stay in its row.

**Giving space back** (`maintenance.vacuum`). Deleted rows leave free pages
that new rows reuse, so at a steady state the file stops growing; giving
pages back matters after a large deletion (a shorter retention, a check
removed). A database is created with `auto_vacuum = INCREMENTAL`; the tick
gives back up to 32 MB of free pages at a time, only when they are at least
a quarter of the file (and 256 pages), so as not to shrink a file that will
grow again at once. A database made before is rewritten once by `VACUUM`
if below 64 MB; a larger one is left as it is. The scheduler's unit has a
private `/tmp`, where `VACUUM` writes its copy.

## The archive

Rows of runs, state changes and the audit trail grow without end: on a
controller in use for 40 days (4 December) about 5 MB, against 7.6 MB of check cycles that their own retention keeps
steady. Space is not the reason yet; a filter of the audit scanning it
whole, and larger fleets, are. Deleting the audit trail is not acceptable;
moving its old rows out of the database is.

**Where.** `/var/lib/cockpit-fleet/archive/`, written by the tick alone,
read by administrators alone. Not the store: every viewer reads it and
every run gets it (`fleet_store`), while the audit trail is an
administrator's (`audit.list`); an operator could move or delete an
archive there. Inside the state directory, it is hidden from runs by the
tmpfs over it like the database.

**What, when** (`archiving.py`, `archive_due` in the tick). `[archive]
audit_days`, `state_changes_days`, `runs_days` (365 each; 0 keeps the rows,
as before). A run is not archived before its output is deleted: never
when `[runs] keep_days` is 0, after the longer of the two otherwise. A month is archived once all of it is older than
its retention, so each file is written once and never changed: rows stay
in the database up to a month past their retention. A month is taken
by its rows' time (`ts`, a run's `created_at`), UTC. Runs: those ended,
not checks (their own retention) nor network scans (kept until deleted,
their hosts cascade); a run's approval goes into its record, the
directory of its output (already gone after `[runs] keep_days`) with it.
A run that had not ended when its month went is archived later, alone in a
file `runs-MONTH-2.jsonl.gz`.

**Format.** One file per table and month,
`audit-2026-10.jsonl.gz`: a JSON object per row, read with `zcat | jq`,
independent of the schema (which migrations change). The ids a row holds
are joined to names where they would mean nothing once deleted (a state
change's host and check, a run's template and inventory). Written to a
temporary name, synced, read back and counted; then, in one transaction,
the rows are deleted, an audit record (`archive.write`) names the file,
its rows, the end of the month, its sha256, and the file is renamed. A
month that fails is left whole in the database, written to the journal and
tried at the next tick. Stopped between the rename and the commit, the
next tick finds the file beside its rows: it deletes the rows the file
holds and writes the others, if any, to a file `-2`. One month per table
at a tick.

**Seen and deleted by administrators.** The System tab shows the archive
(`archive.list`, `ArchiveSection.tsx`) below the system's health: its
size and files, how long each table keeps its rows, each file by month
and content; each file downloaded (`archive.read`, streamed like
`store.read`) or deleted (`archive.delete`, confirmed, audited). There is
no limit and nothing deletes an archive by itself. `fleet archive list |
read | delete` for the same from a shell. Backups include the directory
([backup.md](../backup.md)).

Not to be confused with maintenance windows (`maintenance.*` commands,
table `maintenances`), which belong to [Checks](checks.md).
