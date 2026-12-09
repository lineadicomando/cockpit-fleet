# The store

Files on the controller that playbooks copy to nodes (`storage.py`):
installers, images, what runs fetched from nodes. Modelled on the store of
`ansible-win_edulab` (roles fill it with `get_url` delegated to the
controller, ISOs are put in by hand, `win_copy` reads it): 61 GB, files of
5 or 6 GB.

```
/var/lib/cockpit-fleet/store/            the tree, files by their own names
/var/lib/cockpit-fleet/store-uploads/    uploads on their way, per user and path
/var/lib/cockpit-fleet/store-farms/      what each running run was given
store_files (database)                   path, size, mtime_ns, inode, sha256, origin, source, updated_by
```

One store for the controller, read by every run, not for secrets
([decisions.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/decisions.md),
"Store"). Viewers list and download; operators and administrators also
upload, move, copy, delete and download from URLs (`store.uploads`,
`store.downloads`, `store.discard` are an operator's). Writes are no tools
for agents (`tool=False`). The tree is on disk; the database keeps what
the disk cannot say: the digest, the origin (`upload`, `run`, `url`, `copy`,
`found` for a file put there by hand) and who. `sync()` brings the rows up to date at
each listing, without digests (a listing answers at once), of at most
20 000 entries and twelve levels (`complete` false beyond, said by the
page). A new or changed file (inode, size or mtime) gets its digest from
the scheduler's tick (`digest_pending`), 40 s at most per tick, a file
begun being finished.

**A run gets the store as hard links.** When a playbook or ad-hoc run
starts (`make_farm` in `dispatch`, not when queued: a run waiting a day
for approval would keep deleted files alive), `fleetctl` makes
`runs/<id>/store/`, the tree again with a hard link to every file, and
notes each one's inode, size and mtime in `store-farms/<id>.json`, out of
the run's reach. The playbook gets it as `fleet_store` (the first
`--extra-vars`, so a template may set its own). A link costs nothing
whatever the size, and the store stays out of the sandbox. The farm is
made under the store's lock, waited for `FARM_LOCK_WAIT` (30 s, below
`jobs._START_GRACE`, past which a starting run is taken for lost): past
it, or on another failure, the run goes on without the store and its
output says so. When the run ends, `_collect` calls `take_farm`:

| In the farm | What happens |
|---|---|
| a link as it was given | nothing |
| a file with another inode at a path that was given (Ansible writes to a temporary name and renames it over the old one) | moved into the store, replacing the file: `rename`, same file system |
| a file at a new path, a new directory | moved in, made |
| a link with another size or mtime (written in place) | the store has it already, through the link: its digest is taken again, the change put down to the run |
| a path that was given and is gone | nothing: a run does not delete from the store |
| a file with other links, a symbolic link, a device, a name the store does not take, a file beyond the limit | left out, counted |

A file already written when it is taken (from a farm, a download, an
upload over SFTP) is checked against `[store] max_gb` alone when it is on
the disk of the store, which a rename does not fill more
(`_room_for_held`); elsewhere, against the free space too.

A file replaced in the store during the run is not taken back from the
farm (its inode is not the one noted); of two runs replacing the same
file, the last to end wins. What was taken is in the run's options
(`store`: paths by kind, 20 each, and counts) and in the audit trail as
`store.intake`, by whoever launched the run; an intake that stops half way
(a full disk) is recorded with status `error`, what moved before it kept.
The farm and its note go when the job ends, not after `[runs] keep_days`,
so it pins no file; the tick drops notes over a day old of runs no longer
running.

Hard, not symbolic, links, which `get_url` refuses to replace. They need the
store and the runs on one file system (mount a volume on
`/var/lib/cockpit-fleet` whole): across two, the run gets no store and its
output says so. They are made only to the account's own files
(`fs.protected_hardlinks`): a file of root put there by hand is left out
of runs, said at the head of the output and marked on the page. How
`get_url`, `copy` and `fetch` behave on the farm, and why not symbolic
links:
[history](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/store.md).

**Uploads.** A file of any size cannot be a parameter (those are held
whole in memory: 1 MiB by default, a bundle at most 50 MB, about
67 MB in base64). The page opens a channel of Cockpit's
bridge spawning `sudo -n -u cockpit-fleet fleetctl store.put` with binary
input, sends the parameters on one line, then the file 64 KiB at a time
from the `File`, keeping at most 16 MB (`WINDOW`, `src/lib/store.ts`)
ahead of what `fleetctl` reports written: with `progress`, `store.put`
writes `{"received": N}` per MiB before its answer. Not Cockpit's
acknowledgements (`send-acks: bytes`), which the bridge sends on
receiving, before the pipe to `fleetctl` takes the bytes, so a fast
network fills the bridge's memory. No message of the page exceeds 64 KiB
(`FRAME`, `frames()` in `fleet.ts`): cockpit-ws 370 closes the session on
a browser message over 128 KiB. `fleetctl` writes a `.part` in
`store-uploads/`, digesting as it receives, refuses more bytes than
declared, checks the digest it was given, and renames the file into the
store under the store's lock. A stopped upload keeps its `.part`, named
after the user and path: `store.uploads` lists them, `store.discard`
drops one, and the page resumes one (`offset`) when the same file goes to
the same path. The tick drops those not resumed for a week.

**Downloads.** The page asks `store.get` (role, existence, size), then has
the browser open a link to an external channel of Cockpit,
`/cockpit/channel/<csrf token>?<base64 of the options>`, which spawns
`fleetctl store.read PATH` and serves its output with the page's
`content-disposition`: the browser saves it as it comes, nothing in the
page's memory. Such a channel has no input, hence the path in argv; a
failing command still answers 200 with no bytes, hence the question
first. A wrong CSRF token is refused (404). At a terminal, `fleet store
put` and `fleet store read` do the same (`fleet help`).

**Over SFTP.** `store.sftp` (`sftp.py`, viewers) is an SFTP version 3
server (OpenSSH's) on `fleetctl`'s stdin and stdout: a command with
`stream="session"` takes no parameters and writes an answer only on
failure, on stderr. A person points an SFTP client at their own SSH login
on the controller with `/usr/bin/fleet store sftp` as the server (WinSCP's
"SFTP server" setting, `sftp -s`, `sshfs -o sftp_server=`); `fleet` hands
its stdin and stdout to `sudo -u cockpit-fleet fleetctl store.sftp`: the
existing sudoers rule, no daemon, no root, no sshd configuration, the
role from the caller's groups (why not OpenSSH's `sftp-server`:
[history](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/store.md)).

The session's root is the store's; paths are made absolute and normalised
before `check_file_path` (`..` stops at the root), and every directory is
opened from its parent with `O_NOFOLLOW`: a link is neither listed nor
followed. A write request from a viewer gets `PERMISSION_DENIED` and an
audit record. A file opened for writing goes to a `.part` among the
uploads (named after the user, `sftp` and the path; its `.json` has `via:
sftp`, so the page does not offer to resume it) and enters the store at
close, under the lock, as `store.put` does: a run never gets half a file.
A name ending in `.filepart` (WinSCP's, renamed afterwards) stays there
at close, visible to its writer only, and enters the store when renamed;
a session ending without a close leaves its file there too, and opening
it again without truncating writes on where it stopped (how WinSCP and
`reput` resume). The tick drops them after a week. A store file opened
for writing without truncating is refused: a write in place would reach
runs before its end. The digest is left to the tick (writes come at
offsets). A time set afterwards (WinSCP keeps the file's) is kept, the
row following it so the file is not taken for one changed by hand;
permissions and owners are accepted and ignored.

Renames are `store.move`'s (`posix-rename@openssh.com` replaces a file,
plain `RENAME` does not), `REMOVE` and `RMDIR` (empty only)
`store.delete`'s, `MKDIR` `store.mkdir`'s: each audited under that name
with `sftp` as its channel, as is each file opened for reading
(`store.read`), and the session itself (`store.sftp`) at its end. It reads
no parameters, so it is never told it comes from an agent: fleet-mcp
offers it to none (not a tool), and input that is not SFTP ends it.
`statvfs@openssh.com` gives what `store.put` would accept: free space less
the gigabyte kept, within `[store] max_gb`. The Store page's "With an SFTP
client" (`SftpAccess`) gives the server to name and the `sftp` line for
the caller at the address the browser reached. What SFTP leaves undone:
[limits.md](../limits.md), "Store".

**Downloads from URLs.** `store.fetch` (operators) queues a `download` job
(`fetch.py`), in a run's sandbox like every job handling what comes from
elsewhere. Its spec holds the URL, the expected digest, the proxy of
`[network]` and the room the store has (`[store] max_gb` and the disk, at
queueing). The job opens the URL with handlers for http and https only
(redirects too) and no proxy from the environment, writes
`download/file` in the run's directory, on disk, digesting as it goes,
and a `progress.json` that `store.downloads` reads (`jobs.read_run_file`).
A dropped connection is taken up with `Range`, five times at most with a
growing pause (`fetch._RETRIES`); a server ignoring `Range` sends it all
again. On success `_collect` (`take_download`) moves the file in as an
upload's (same lock and placing, refused if a file came to its path
meanwhile and replacing was not asked), with the job's digest: `fleetctl`
does not reread gigabytes in a call. Downloads (and large copies) have a
lane of their own in `dispatch` (`[store] max_downloads`, 2), so they hold
no place of the playbooks; `run.cancel` stops one.

**Sources.** A file downloaded from a URL keeps it as its source
(`store_sources`, schema 27): URL, requested digest, the server's
validators (ETag, Last-Modified), how often it is checked (`never`,
`daily`, `weekly`, `monthly`: `store.track`), when last checked and
changed, and the last error. A file replaced by other means (upload, run,
copy, hand) loses its source; a move takes it along; a delete drops it.
`store.refresh` (operators) queues a download with `If-None-Match` and
`If-Modified-Since`: a 304 leaves the file (`unchanged`), anything else
replaces it, the digest telling whether it really changed (`changed_at`).
The tick queues due checks (`refresh_due`) as whoever set the frequency,
audited, one at a time per file, a failure kept on the file. Not
schedules, which launch templates: a source chooses only how often.

A download ending short (failed, canceled) keeps what arrived in its run
directory for a week, with the validators of its version in
`progress.json`; `store.downloads` says how much (`partial`), and
"Resume" is `store.fetch` with `resume`: the bytes move into the new run,
which asks for the rest with `Range` and `If-Range` (a strong ETag, else
Last-Modified; with neither it starts again). A server whose file changed
answers with the whole file, which starts from nothing.

An operator may thus make the controller open a URL, which an
administrator's playbook could already do. The job refuses the
controller's own addresses (loopback, and those of its interfaces from
`/proc/net/fib_trie` and `/proc/net/if_inet6`: the run shares the
machine's network, and Cockpit listens there) and link-local, multicast
and unspecified ones, checked before connecting on every address the name
resolves to, and after on the address the socket is connected to (should
the name resolve otherwise the second time). Through a proxy, the proxy is
what is checked. Other local-network addresses are allowed.

**The page.** The Store page is `FileManager.tsx` (shared with Documents,
which supplies how each change is made, its columns and its panel) over
one `store.list` of the whole tree, indexed by folder in the page: filter
and search by name, sortable columns, more than 50 entries drawn a page at
a time (50 to 500, `PER_PAGE`; it saves drawing, not reading), multiple
selection, move by drag, cut and paste or "Move to…", copy (Ctrl+C, Ctrl
with a drag, "Copy to…"), rename (F2), delete, uploads of files and
folders dropped (`webkitGetAsEntry`, empty folders by `store.mkdir`) or
chosen, names already there asked about once for all (replace, uploads
only; keep both as `name (1).ext`; skip), a menu per entry and at the
pointer, a details panel (digest, origin, `{{ fleet_store }}/path` to
copy). Uploads belong to the plugin, not to the page
(`src/lib/uploads.ts`: a queue for each list, one file at a time), so they
go on while other sections are shown; a link beside the plugin's title
(`UploadsElsewhere.tsx`) then says how far they are or that some failed.
Reloading or closing the tab during uploads asks first. A move shows
before the backend answers and can be undone from the notice. Every drag
action has a key or menu too (WCAG 2.2, 2.5.7). Chrome on Linux gives
`dragover` and `drop` no modifier, so the page tracks Ctrl and Alt from
the keys and `dragstart`. "Refresh" reads the tree, the uploads that
stopped and the downloads again at once. The lists of uploads, downloads and copies stay until closed,
so the page does not move under the pointer.

**Many at once, copies, and a listing that has not changed.** `store.move`
takes `moves` and `store.delete` `paths` beside their single path: under
one lock every source is checked and every target found free before
anything is touched, and a rename failing half way puts back those made:
all or nothing, one audit record.

`store.copy` takes `copies` (path, to). A file is never a hard link to
another in the store (the intake leaves out a file with other links, and a
write in place through one name would change the other): it is copied
with `copy_file_range`, a reflink on XFS and Btrfs (instant; the store
still counts the whole size), a kernel copy on ext4. Up to 1 GiB in all
(`copier.COPY_AT_ONCE`) `fleetctl` copies at once, each file beside the
uploads then placed under the lock as an upload, keeping its source's
digest if the source did not change; a failure removes what the call
made. Above that (tens of seconds on ext4) it queues a `copy` job in the
downloads' lane: the files go as hard links in `runs/<id>/copy/in/N` (so
copied as they were when asked), the job (`copier.py`, sandboxed) copies
them to `copy/out/N` with a `progress.json`, and `_collect`
(`take_copy`) places what it made where the target is still free, the
tick taking the digests. `store.downloads` lists copies beside downloads.

`store.list` answers with a `token`, a digest of what it lists bar the
free space; given back as `since`, the answer is `unchanged` (with the
free space) when nothing changed. The walk is done either way; what is
saved is the answer and the redraw. The page asks every 10 s while shown,
so what a run or a hand put there appears; an answer to a listing the
page has since loaded again is dropped.

**Archives, and paths in a playbook.** `store.archive` (viewers) writes
files and directories of the store as one uncompressed tar (installers
and images do not compress), named from their own name down. It streams
like `store.read`, through an external channel's link, so its paths are
in argv (`fleetctl COMMAND PATH...` for a command declaring `paths`).
Every entry is listed, and every file opened and closed, before the first
byte, so a missing or unreadable path fails while the answer can say so;
then a thread writes the tar into a pipe that `main()` copies out,
reopening each file in turn (one descriptor at a time); a file gone
meanwhile is left out. The page refuses a selection whose link would pass
6000 characters (`ARCHIVE_LINK`) and asks for its folder instead.

The editor of a project completes a store path after `{{ fleet_store }}/`,
a level at a time, from a `store.list` kept for 30 s
(`src/lib/ansible-source.ts`).
