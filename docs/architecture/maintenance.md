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
| The outcome of the last integrity check | until the next one | `integrity.json`, rewritten (below) |
| Backups of the controller | the last `[backup] keep` (7; 0 makes none) | deleted once a newer one is written (below) |
| A network scan | its row and hosts until an administrator deletes it; its output as other runs | `netscan.delete`, [The network](network.md) |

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

**Compacting on request** (`system.vacuum`, administrators, audited; not a
tool of agents; "Compact" beside the database in the system's health,
`fleet system vacuum`). `VACUUM` rewrites the file whole: every free page
given back at once, after a large deletion, and a database made before
`auto_vacuum` (or above 64 MB) made incremental. Measured (5 December) on
942 MB with half its rows deleted: 2.7 s, down to 467 MB. It takes the
scheduler's lock (a tick under way: "try again"), so no tick plans or
launches meanwhile; runs going on are not refused, since checks keep some
going nearly always: one ending meanwhile waits on the database's lock
(30 s) and, past it, is taken up by the next tick. It needs room for a new
copy and then for every page again in the write-ahead log: twice what the
database holds and 64 MB, checked first on the disk of the database
(`statvfs`), where its copy is written (`PRAGMA temp_store_directory`,
deprecated but kept; SQLite's default would be `/var/tmp`, and
`SQLITE_TMPDIR` is read once, before the backend could set it). The
write-ahead log is emptied afterwards.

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
read | delete` for the same from a shell. The controller's own backups
leave the directory out; the copy by hand of [backup.md](../backup.md)
includes it.

## Integrity

A database damaged by a disk, a power cut or a copy taken while it was
written is better found by the controller than by the first query that
fails. SQLite checks its own file: `PRAGMA quick_check` reads every page
and checks the structure of each b-tree, `integrity_check` also that each
index holds the rows of its table. Measured on a file of 942 MB in cache
(5 December): 0.65 s for the first, 5.5 s for the second.

**When** (`integrity.py`). `quick_check` once a day, at the first tick
24 hours after the last check, an hour while the last found it damaged, so
that a restored one says so soon (`integrity_due` in `maintenance.tidy`); in
WAL mode it is a read, and runs go on writing meanwhile. `integrity_check`
only when an administrator asks (`system.integrity`, audited; "Full
check" in the System tab, `fleet system integrity`): on a database of
some GB it would hold the tick, which runs every minute, for most of a
minute.

**What is kept.** The last outcome in `/var/lib/cockpit-fleet/integrity.json`,
not in the database, which may refuse the write when it is damaged: when,
which check, how long, whether sound, the first 20 lines SQLite gives
otherwise, and whether it was told. Written to a temporary name and
renamed. A database found damaged is also written to the journal
(priority critical) at each check.

**Shown and told.** The system's health shows it beside the database's
size (`system.health`, `database.integrity`): when it was checked and its
outcome; a damaged one as an alert with its lines and the way back
([backup.md](../backup.md)), and on the Overview among what is to be done.
A notification rule for everything can ask for the event `damaged`
(`notify.DATABASE_EVENTS`; not for an inventory: it is the controller's):
told once, and again only after a check found the database sound between.

## Backups

`docs/backup.md` said how to copy the controller by hand; few do it
daily. The controller now does it itself (`backups.py`, `backup_due` in
`maintenance.tidy`, after the integrity check).

**What.** One `cockpit-fleet-YYYYMMDD-HHMMSS.tar.gz` laid out as the file
system, so that `tar -C / -xzf` puts it back: the database, copied with
SQLite's backup API (consistent while runs write) into a temporary file
and checked with `quick_check` before it goes in; `projects/`,
`inventories/`, `documents/`, `documents.git/`; the files of
`/etc/cockpit-fleet` but `secrets/` (of no use on another machine, by
design). Not the store, the output of runs nor the archive: they may be
large, and backup.md says how to copy them. On the controller of a
developer (5 December) the database was 23 MB, projects 6 MB, inventories
3 MB: seconds, so in the tick.

**Where.** `/var/backups/cockpit-fleet/`, fixed: the scheduler's unit has
`ProtectSystem=strict` and lists it among `ReadWritePaths`, which a path of
`config.toml` could not be. Made by `tmpfiles.d`, `0700` for the service
account; files `0600`. Runs share that account, so their unit makes the
directory inaccessible (`InaccessiblePaths`; `sandbox.sh` tries to list
it), as the tmpfs over the state directory hides the database. Another
disk is mounted there, or the files are copied elsewhere. A purge of the
package leaves them.

**When.** At the first tick from `[backup] hour` (3, local time) each day,
and at the first tick after installation; again an hour after one that
failed, not at each tick. While the last integrity check finds the
database damaged a backup fails on purpose (those kept stay as they are):
in the journal, told as `backup_failed` once, tried again each hour. The new file is written under a temporary name, read
back whole, then renamed; only then are those beyond `[backup] keep`
deleted, oldest first. Its outcome is kept in `backup.json` of the state
directory, and in the audit trail (`backup.write`).

**Seen.** The system's health shows the last outcome to everyone; the
System tab lists the files to administrators (`backup.list`), downloads
each (`backup.read`, streamed and audited like `archive.read`) and makes
one now (`backup.now`). One that fails goes to the journal and to the rules
for everything that ask for `backup_failed` (`notify.DATABASE_EVENTS`),
told once until one is made again. Nothing restores from the interface:
a restore stops the controller first ([backup.md](../backup.md)).

Not to be confused with maintenance windows (`maintenance.*` commands,
table `maintenances`), which belong to [Checks](checks.md).
