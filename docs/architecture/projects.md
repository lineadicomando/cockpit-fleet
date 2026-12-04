# Projects

Where the files of a run come from: projects of four kinds, their
collections, their `ansible.cfg`, starters and duplicates. Inventories:
[inventories.md](inventories.md); the page of the files, the editor and
syntax checks: [files.md](files.md); how a run uses them: [Jobs](jobs.md).

**Git projects.** `project.sync` (admin) queues a `sync` job
(`runner.build_sync`): a shallow fetch (`--depth 1`) of one reference into
a directory of its own, `.git` dropped; it replaces the project's tree only
if the fetch succeeded and left a directory, not a link. Hooks off,
submodules not followed, `GIT_ALLOW_PROTOCOL=https:ssh`. A token reaches
git through `fleet-askpass`, which reads it from the credentials
directory: neither argv nor environment; with a token, git follows no
redirect (`http.followRedirects=false`), since the helper answers any
host that asks. A URL that carries a user or a token is refused, and the
userinfo masked in the audit trail and the journal (`errors.hiding`), as
`store.fetch` does for its URL. The job ends by writing the
reference, revision, date and subject it fetched, so a sync that succeeded
has output.
The page links an http(s) URL to the repository's web page (the URL
without `.git`, `repositoryPage` of `lib/projects.ts`), in a tab of its
own; an ssh URL is not linked, its host need not serve the pages.

**Updates.** `project.check` (admin; one project, or every git one) queues
a job of kind `remote`: `git ls-remote` of the reference, with the same
git, environment and credential as a sync, in the sandbox, fetching
nothing. `runner.remote_revision` picks from its lines the commit a fetch
would take (the reference as it is, then under `refs/`, `refs/tags/`,
`refs/heads/`, as `git fetch` tries them; an annotated tag at the commit
it points to). The project keeps it (`remote_revision`,
`remote_checked_at`, `remote_error`), with the time also when it failed;
an answer about a URL or reference changed meanwhile is dropped (the run's
`options` say what was asked), and a change of either clears it. The
page shows "Update available" while it differs from the revision fetched;
a sync sets it to what it fetched. The tick asks the server of each git
project not asked for `[projects] check_updates_hours` (6; 0: never), so
an answer, or a failure, holds for that long. Left out: a reference that
is a commit (never moves), a project a sync or such a job is under way
for. These jobs are not runs anybody follows: kept out of `run.list` and
the Overview while they run, then deleted with their directory once read
(`jobs._forget`); their output is in the journal. Nothing is synced by
itself: an update changes the files runs use, an administrator takes it.

**Local projects.** A directory of the controller under one of `[projects]
local_roots` (none by default), refused (when created and at every use, a
link leading there too) under a directory the units cannot see
(`jobs.HIDDEN_FROM_UNITS`: `/home`, `/root`, `/run/user`, `/tmp`,
`/var/tmp`; the scheduler and `cockpit-fleet-finish@` have `ProtectHome`
and `PrivateTmp`, so a timer's run would fail). Copied for each run
([Jobs](jobs.md)); never written by us, and nothing tells the backend it
changed. How administrators keep such roots: [terminal.md](terminal.md),
"Projects at a terminal". `project.files` (admin) lists the YAML and INI
files and directories of a project of any kind, to pick a playbook or an
inventory.

**Projects written in the interface.** Kind `managed`: no source
elsewhere, files written in the Files page by administrators. The tree is
the work tree of a git repository; every change is one commit (author the
caller, committer the service account): `file.write`, a rename or delete
of a file or directory, or `file.change`, a list of write, move, copy and
delete (`files.MAX_OPERATIONS`, 200) made all or nothing. A run records
the commit it ran.

```
/var/lib/cockpit-fleet/projects/<id>/tree/       the files, what a run copies
/var/lib/cockpit-fleet/projects/<id>/repo.git/   the repository, beside the tree
/var/lib/cockpit-fleet/projects/<id>/lock        one change at a time (flock); a copy for a run shares it
```

The repository is outside the tree, so no path reaches git's configuration
or hooks; a path with a `.git` component (any case) or through a symbolic
link is refused anyway. git runs in `fleetctl`, outside the sandbox, which
is safe because the backend created the repository and wrote everything in
it, git reads no configuration but the repository's, hooks are off, and
paths are literal, never patterns.

A write quotes the SHA-256 of the content it started from (empty for a new
file) and is refused if someone changed it meanwhile; a list may also
quote the revision it was made on. The audit record has the paths, not the
content (`operations[].content`, `operations[].data` redacted).

A list's changes are made one by one, each checked before it touches
anything; if one fails after others were made, `git reset --hard` and
`git clean` restore the last commit. A directory is moved or copied only
if every path it would hold is one the editor takes (twelve levels at
most), a copy only if the project then holds at most 5000 files
(`files.MAX_LISTED`). Git keeps no empty directory, so before each commit
the backend puts an empty `.gitkeep` (`files.KEEP`) in every empty
directory and removes it from one that holds something else: a folder
lasts until deleted, through clones, exports and archives. `file.list`
hides an empty `.gitkeep`; Ansible ignores dot names in inventory and
variable directories.

An inventory that is a file of a project is read again when a change in
the interface or a push touches what it reads: its file or directory, the
directory it is in (`group_vars`, `host_vars`), or an ancestor moved or
deleted. A fetch or an upload reads every inventory of the project again.

**Uploaded projects.** Kind `archive`: a tar (plain, gzip, bzip2, xz) or
zip chosen in the browser, never edited; another archive replaces the
whole tree.

```
browser ── {"id", "filename", "data": base64} on stdin ──▶ fleetctl project.upload
                 │ counts and digests the bytes, writes runs/<id>/archive
                 ▼
cockpit-fleet-run@<id>   unpack: archive → checkout.unpack/ → checkout/
                 ▼
reconcile        checkout/ replaces projects/<id>/tree; revision = SHA-256 of the archive
```

The archive is an ordinary parameter (one way into the backend): the
browser sends the JSON on stdin in pieces of at most 64 KiB (`frames()`
of `fleet.ts`), `fleetctl` holds it whole, hence the bound: `[projects]
max_upload_mb`, 20 by default, at most 50 (`config.MAX_UPLOAD_MB`).
`fleetctl` only counts and digests it; the format is read from the
content, in the sandbox, never from the name. The job does not call
`extract`: `archive.py` reads each member and writes it itself.

| In the archive | What happens |
|---|---|
| a regular file, a directory | written, private to the account; only the executable bit is kept |
| a path that is absolute, has `..`, a backslash or a control character, or is deeper than 32 levels | the archive is refused |
| a hard link, a device, a fifo; an encrypted zip | refused |
| a symbolic link | made last, when no file is left to be written through one; refused unless it stays inside the tree, both as written and as the kernel follows it |
| the same path twice; a file where a directory is | refused |
| anything under `.git`, in any case | left out |
| more than 20 000 files, or more than 500 MB once unpacked | refused; the size is counted as it is written, not as declared |

A refused archive leaves nothing: the project keeps its tree and revision
and shows the reason. A single top directory holding everything
(`project-1.0/`) is dropped: its content is the project. The revision is
`fleetctl`'s digest of what it received, not something the job reports;
what the job leaves is taken only if it is a directory, not a link.

**Collections from Galaxy.** A project may list collections in a
requirements file, the first of `jobs.REQUIREMENTS`
(`collections/requirements.yml`, `collections/requirements.yaml`,
`requirements.yml`, `requirements.yaml`; 256 KiB at most). A `galaxy` job
(`runner.build_galaxy`) runs `ansible-galaxy collection install` on it,
into a directory beside the tree, never inside (a git tree is replaced at
every fetch, a local one is not ours, a managed one would get them in its
history):

```
/var/lib/cockpit-fleet/projects/<id>/collections/<sha256 of the requirements file>/ansible_collections/…
```

The digest in the name means changed requirements are not answered by
what was installed for the old ones: a project is `installed` only while
the directory of its current file's digest exists. Only the last installed
is kept. Every job that copies the project gets a copy (not a link: runs
share nothing writable) as `collections/`, last in
`ANSIBLE_COLLECTIONS_PATH`, so what the project carries wins. A playbook
is refused while its collections are missing; a syntax check or an
inventory listing goes on with what there is.

Installation is queued by an administrator (`project.collections`, which
installs again even when nothing changed: a requirement may name a branch)
and by the backend when a fetch, an upload or a saved requirements file
asks for something missing. A local project shows "not installed" until
someone asks.

`fleetctl` reads the requirements file only to digest it (no link
followed); that digest names the directory. What the job leaves is taken
only if it is a directory within a project's size limits. ansible-galaxy
clones git sources itself, so hooks and the `file` transport are turned
off through `GIT_CONFIG_COUNT`, beside the same `GIT_ALLOW_PROTOCOL`; ssh
sources meet the trusted host keys. No credential is offered to any
source, and servers in a project's `ansible.cfg` are dropped by the
allowlist: public sources only. Downloads go to the run's directory on
disk (`ANSIBLE_LOCAL_TEMP`), not the runtime directory (memory).
ansible-galaxy skips what the controller or project already has; an
installation that installs nothing still counts as one.

**A project's `ansible.cfg`** is not used as it is: a run gets a generated
one with only the allowlisted keys (`runner._CONFIG_ALLOWED`: `roles_path`
and `collections_path` when they stay inside the project, `gathering`,
`timeout`, `remote_user`, `interpreter_python`, `pipelining`, `become`
settings and a few more); a value with continuation lines is dropped.
Anything that would load plugins from elsewhere, name a vault password
file or relax host key checking is gone. The integration test ships a
project that tries.

**Starters.** A new managed project, managed inventory or file of a
managed project may begin from a *starter* (`starters.py`; "punto di
partenza" in Italian, since "template" is taken). From the package and
from the administrator, laid out alike:

```
/usr/share/cockpit-fleet/starters/   the package's (starters/ in the source)
/etc/cockpit-fleet/starters/         the administrator's
    projects/NAME/                   a tree, with starter.toml (title, description)
    inventories/NAME/                a tree, the same
    playbooks/NAME.yaml              one file (or NAME.yml), with NAME.toml beside it
```

The metadata file is optional and never copied. `starter.list` (admin)
names each `SOURCE/NAME` (`package/linux`, `local/linux`); same names in
both sources are both offered, so an administrator's never hides what an
upgrade brings. `project.create` and `inventory.create` take `starter`
(managed only): its files are the first commit, `Start from TITLE`, the
inventory's format is that of its main file, and `content`/`files` are
not taken with it. A playbook starter is text the page writes with
`file.write` ("New file"). Nothing links the result to its starter.

A starter on disk is read under the editor's rules, not trusted for being
in `/etc` or `/usr`: plain names `file.change` would take, no symbolic
link (one to `/etc/cockpit-fleet/secrets` would copy a secret), no special
file, each file at most 1 MB (`files.MAX_FILE`), at most 500 files and 16
MB (`starters.MAX_FILES`, `MAX_TOTAL`), 100 per kind and source. One that
breaks them is listed with the reason and refused. The package's titles
are translated by the page, by name; an administrator's are shown as
written.

A managed project or inventory can itself be kept as a starter
(`project.starter`, `inventory.starter`, admin; column `starter`, schema
29): `starter.list` offers it as `saved/<id>`, titled by its name, and
`create` copies its files as `main` has them through
`files.copy_operations` (as a duplicate), within the limits of a tree (an
inventory also gives its `path`). The flag is reversible and changes
nothing else: it stays in its list, edited and checked as before. No run
uses it, held by the backend: `store.usable` refuses it to a template
(created, changed, launched), an ad-hoc command, a check, a maintenance
window and a file inventory of such a project; the flag is refused while
one of those uses it. Its hosts are no nodes: `checks.sync_hosts` lists
none (the host registry, the CMDB and the checks drop them and what was
gathered), `hostkey.list` leaves it out; making it usable again queues a
reading. `config.export` carries the flag, `config.import` sets it.

The package ships general ones: a Linux and a Windows project (`site.yaml`
through a role `common`, `ping.yaml`, variables by group; Windows with a
`requirements.yaml` for `ansible.windows`, which AlmaLinux does not
package), a Linux and a Windows inventory in YAML with an empty group and
its `group_vars`, and a playbook of each. The Windows connection variables
over SSH (`ansible_connection`, `ansible_shell_type`) are in the Windows
inventory's and project's `group_vars/windows.yaml` (the project's wins);
`ansible_remote_tmp` is there commented out, since setting it breaks
`become` ([Windows nodes](windows.md)).

**Duplicates.** `project.duplicate` and `inventory.duplicate` (admin) make
a new managed project or inventory from another's files as `main` has
them, read under the lock of a change, as the first commit of a new
repository (`Copy of NAME`); an empty `.gitkeep` becomes its folder. No
history (a secret taken out of a file stays behind), no draft. An
inventory keeps its format, `path`, vault and sets of variables, and is
read once made; nothing that uses the original (templates, checks,
schedules) follows. A copied project gets no syntax check, but its
collections are installed if its requirements ask for what is missing.
