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
| Runs, state changes, audit | always | a network scan until an administrator deletes it (`netscan.delete`, [The network](network.md)) |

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

Not to be confused with maintenance windows (`maintenance.*` commands,
table `maintenances`), which belong to [Checks](checks.md).
