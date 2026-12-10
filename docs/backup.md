# Backup and restore

What a controller keeps, what to copy, and how to put it back. Every
command here runs as root.

## What there is

| What | Where | In a backup |
|---|---|---|
| The database: projects, inventories, credentials (without their secrets), templates, schedules, workflows, checks and their states, time series (for `[metrics]` `raw_days`, `hourly_days`, `daily_days`), notifications, the history of runs, the audit log | `/var/lib/cockpit-fleet/fleet.db` (with `-wal` and `-shm` beside it) | yes, copied as below |
| Projects written in the interface (a git repository each, with their history), uploaded archives, collections installed for projects, checkouts of git projects | `/var/lib/cockpit-fleet/projects/` | yes; git projects and their collections can also be fetched again |
| Inventories written in the interface (their files, a git repository each, with their history) | `/var/lib/cockpit-fleet/inventories/` | yes |
| The store: files that playbooks copy to nodes, what runs fetched | `/var/lib/cockpit-fleet/store/` (what each file is and who put it there is in the database) | if its files cannot be downloaded again; it may be large. `store-uploads/` and `store-farms/` beside it are not needed |
| Documents: texts and their attachments, and the history of the texts | `/var/lib/cockpit-fleet/documents/` and `documents.git/` beside it (where each attachment came from is in the database) | yes, the two together; `documents-uploads/` is not needed |
| Old runs, state changes and audit records, out of the database after `[archive]` (a gzipped JSON Lines file per table and month) | `/var/lib/cockpit-fleet/archive/` | yes: nothing else holds them |
| The output and events of runs | `/var/lib/cockpit-fleet/runs/` | if the output of past runs matters; it is deleted after `[runs] keep_days` anyway (check cycles after `[checks] keep_days`) |
| The configuration | `/etc/cockpit-fleet/config.toml` | yes |
| Starters of your own: projects, inventories and playbooks offered when one is created | `/etc/cockpit-fleet/starters/` | yes, if you made some |
| What the assistant is told on this controller: its instructions and skills ([chat.md](chat.md)) | `/etc/cockpit-fleet/assistant.md`, `/etc/cockpit-fleet/skills/` | yes, if you wrote them |
| Local projects | the directories of `[projects] local_roots` | with the rest of the machine's data |
| Files of projects extracted by administrators, and the record of them | `[projects] extract_dir` (`~/fleet`) and `~/.local/state/cockpit-fleet/extracted.json` in each home | with the homes; they can be extracted again |
| The assistant: each user's login to the model, conversations and attachments; conversations at a terminal | `~/.claude` and `~/.local/state/cockpit-fleet/assistant` in each home | with the homes, if they matter; a login can be made again |
| The assistant's programs ([chat.md](chat.md)) | `/opt/cockpit-fleet-agent` | no: the playbook installs them again |
| Secrets, encrypted | `/etc/cockpit-fleet/secrets/` | only for this same machine (below) |

The rest of `/var/lib/cockpit-fleet` (`cache/`, locks, stamps) is made
again by itself.

## Secrets

Secrets are encrypted with the host key of this machine
(`/var/lib/systemd/credential.secret`) and, when it has one, its TPM. A copy
of `/etc/cockpit-fleet/secrets/` restores them on this machine, as long as
that key and that TPM are the same: after a deleted file, or a disk
restored with the rest of the system. On another machine, or on this one
reinstalled, the copy is useless, and that is the point: a backup that
leaks gives away no secret.

So keep the secrets themselves where you keep passwords, and after a
restore elsewhere type them again: in **Credentials** for keys, passwords
and vault passwords, in **Notifications** for the token of each channel,
and in **Variables** for the secret variables of each set. The list of
credentials says which secrets each one should have and which are missing.

## The backups the controller makes

Once a day, at `[backup] hour` (3, local time), the scheduler writes a
backup into `/var/backups/cockpit-fleet/` and keeps the last `[backup]
keep` (7; 0 makes none); the first comes at the first tick after the
package is installed. One `cockpit-fleet-YYYYMMDD-HHMMSS.tar.gz` holds:

- the database, copied with SQLite's backup and checked before it goes in;
- projects, inventories, documents (with `documents.git`);
- the files of `/etc/cockpit-fleet` but `secrets/`.

Not the store, the output of runs nor the archive: copy those as below
if you need them. A backup is not made while the last integrity check
found the database damaged (the ones kept are better than a copy of the
damage), nor are old ones deleted until a new one is written and read
back. One that fails is in the system's health, in the journal, and told
to the notification rules for everything that ask for "Backup failed"
(`backup_failed`); it is tried again an hour later.

The System tab lists them for administrators, downloads each and makes
one now ("Back up now"); at a terminal `fleet backup list`, `fleet backup
now` and `fleet backup read --path NAME --output FILE`. They are on the
controller's own disk: copy them to another machine (`rsync` from
`/var/backups/cockpit-fleet/`, as root), or mount another disk there. A
purge of the package leaves them.

## Copying the database

To copy it by hand, or more often than once a day:

The database is in WAL mode and may be written at any time (the scheduler
ticks every minute). Copy it with SQLite's backup, which gives a consistent
copy while the controller works, and do it as the service account: a file
of the database created by root would lock the service out of it.

```sh
install -d -o cockpit-fleet -g cockpit-fleet -m 0700 /var/backups/cockpit-fleet
sudo -u cockpit-fleet python3 -c '
import sqlite3
source = sqlite3.connect("/var/lib/cockpit-fleet/fleet.db")
target = sqlite3.connect("/var/backups/cockpit-fleet/fleet.db")
source.backup(target)
target.close()
'
```

Then copy that file, the projects, the inventories, the documents and the
configuration where backups go:

```sh
tar -C / -czf /root/cockpit-fleet-$(date +%F).tar.gz \
    var/backups/cockpit-fleet/fleet.db var/lib/cockpit-fleet/projects \
    var/lib/cockpit-fleet/inventories var/lib/cockpit-fleet/documents \
    $(test -d /var/lib/cockpit-fleet/archive && echo var/lib/cockpit-fleet/archive) \
    var/lib/cockpit-fleet/documents.git etc/cockpit-fleet/config.toml \
    $(test -d /etc/cockpit-fleet/starters && echo etc/cockpit-fleet/starters) \
    $(test -f /etc/cockpit-fleet/assistant.md && echo etc/cockpit-fleet/assistant.md) \
    $(test -d /etc/cockpit-fleet/skills && echo etc/cockpit-fleet/skills)
```

Add `etc/cockpit-fleet/secrets` for a restore on this same machine,
`var/lib/cockpit-fleet/store` for files that cannot be downloaded again
(the database says what each is, so copy the two together), and
`var/lib/cockpit-fleet/runs` to keep the output of past runs.

## A damaged database

The scheduler checks the database once a day (SQLite's `quick_check`); an
administrator asks for a full check (`integrity_check`, which also
compares each index with its table) with "Full check" in the System tab,
or `fleet system integrity`. A damaged one is shown in the System tab
with what SQLite found, on the Overview, in the journal (`journalctl -t
cockpit-fleet -p crit`), and told to the notification rules for
everything that ask for "Database damaged" (`damaged`).

Then restore the last backup (below). A copy made by SQLite's backup from
a damaged database may be damaged too: check the copy before restoring it.

```sh
python3 -c 'import sqlite3; print(sqlite3.connect("/var/backups/cockpit-fleet/fleet.db").execute("PRAGMA integrity_check").fetchall())'
```

`[('ok',)]` is a sound copy.

## Restoring

1. Install the package, the same version or a newer one: an older database
   is brought up to date when the backend first opens it, a newer one is
   refused.
2. Stop what may write, and wait for runs to end:

   ```sh
   systemctl stop cockpit-fleet-scheduler.timer cockpit-fleet-notify.path
   systemctl list-units 'cockpit-fleet-run@*'      # until there is none
   ```

3. From a backup the controller made, put it back as it is:

   ```sh
   rm -f /var/lib/cockpit-fleet/fleet.db-wal /var/lib/cockpit-fleet/fleet.db-shm
   tar -C / -xzf /var/backups/cockpit-fleet/cockpit-fleet-20261205-030000.tar.gz
   chown -R cockpit-fleet:cockpit-fleet /var/lib/cockpit-fleet
   ```

   From a copy made by hand, put the files back, owned by the service
   account:

   ```sh
   tar -C / -xzf /root/cockpit-fleet-2026-10-25.tar.gz
   rm -f /var/lib/cockpit-fleet/fleet.db-wal /var/lib/cockpit-fleet/fleet.db-shm
   install -o cockpit-fleet -g cockpit-fleet -m 0600 \
       /var/backups/cockpit-fleet/fleet.db /var/lib/cockpit-fleet/fleet.db
   chown -R cockpit-fleet:cockpit-fleet /var/lib/cockpit-fleet
   ```

   The secrets, if restored on the same machine, stay root's:
   `chown -R root:cockpit-fleet /etc/cockpit-fleet/secrets`, files `0640`.

4. Start again, and look:

   ```sh
   systemctl start cockpit-fleet-scheduler.timer cockpit-fleet-notify.path
   fleet selfcheck
   fleet system integrity
   ```

   The System tab shows the same. Runs that were running when the copy was
   made end at the first tick with the error "the run ended without a
   result". Runs still queued start then, if their directory came back
   with the rest; cancel them in **Runs** first if they should not. A run
   whose directory was not restored keeps its outcome, without output.

5. Elsewhere, type the secrets again (above), and trust the host keys
   again only if the nodes changed: the trusted keys are in the database.

## Moving a configuration without its history

**System**, "Export", writes one JSON document with the credentials (names,
users, vault identifiers, never a secret), projects, inventories, host keys,
sets of variables (the names of their secret variables, not their values),
templates, workflows, schedules, checks, channels and rules, each named by
its name. "Import" on another controller creates what it does not have yet,
leaves alone what has the same name, and reports each item. It carries no
files of a project (written in the interface, an uploaded archive; those
of an inventory written in the interface are in it), no store, no
document, no run, no state of a check, no audit log, and no secret: set
them afterwards. At a terminal: `fleet config export --json > fleet.json` (without `--json` it
prints the document for reading), and `fleet config import --document
@fleet.json`.
