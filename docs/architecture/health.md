# System health

`system.health` (viewer, `health.py`) says how the controller keeps up,
read only from what is already kept: watching the checks includes knowing
whether their results are fresh. The System tab shows it above the
installation checks (`selfcheck`), read again every 30 s.

- For each group of cycles the enabled checks make (by inventory: the
  checks that go together, each slow kind, each check of the user;
  [Checks](checks.md), "Cycles"):
  - its shortest interval;
  - from `cycles`, over the last day (`WINDOW`): cycles ended and not
    successful, median and longest duration, the highest memory peak
    against the budget of one cycle, due times skipped (those of cycles
    under way included);
  - the delay of `cycle_lag`, and the reason of `cycle_faults` when its
    cycles cannot be prepared;
  - the forks and hosts per cycle the planner would choose now
    (`checks.size()`, measured or as configured).
- The memory budget, `[checks] memory_mb` as configured and the cycles
  that may share it, and `[checks] late_after`.
- The queue of each lane of the dispatch (`jobs.lanes()`, those
  `dispatch()` uses): running against its limit, waiting, longest wait.
- The database: size and free bytes from SQLite's counts (`PRAGMA
  page_count`, `freelist_count`, `page_size`, as `maintenance.vacuum()`
  reads them), the size of the write-ahead log, and whether free pages are
  given back. Never `count(*)`: the metric tables reach millions of rows.
  Then the outcome of its last integrity check (`integrity.json`,
  [Maintenance](maintenance.md), "Integrity") and of its last backup
  (`backup.json`, "Backups"), or none before the first.

The page puts the worst first for each group (`keeping` in
`src/lib/health.ts`): cannot be prepared; falling behind; skipped, or a
cycle longer than the interval; slow (a median cycle over half the
interval, which is what sizing aims at); over its memory; cycles not
successful.
