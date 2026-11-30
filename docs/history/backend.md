# The backend interface: history

Archive: what was tried, measured and found while building the backend;
not needed to work on it.

**"database is locked" on a busy disk** (30 November). While a run built an
8 GiB image on the disk of the database (Btrfs), pages failed with "cannot
open the database: database is locked"; the calls that failed had lasted
5.0 to 5.3 s, the wait of that time. Two causes, each reproduced on a
scratch database:

- `migrate()` took the write lock (`BEGIN IMMEDIATE`) at every opening,
  the schema current or not, so a read failed while a writer held it; a
  plain read beside the same writer took no time.
- With fsync slowed to 4 s (`LD_PRELOAD`), an opening failed while another
  process closed the last connection, whose checkpoint keeps others out;
  with 30 s of wait it succeeded after 7.8 s. Not taking the lock was not
  enough for this one.

Found in the same journal: opening an earlier conversation of the assistant
asked `draft.list` once for each item replayed (125 calls in 5 s).
