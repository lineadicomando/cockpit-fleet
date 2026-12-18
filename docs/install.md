# Installing a controller

The controller is the machine where Cockpit runs and Ansible starts: the
nodes need nothing installed, only SSH (Linux, and Windows with OpenSSH
Server). This page is for the administrator who installs it and gives
people access; what it protects is in [security.md](security.md), how it is
built in [architecture.md](architecture.md).

## What it needs

- Debian 13, Fedora 44 or AlmaLinux 10; other distributions are not tried.
- From the distribution, as dependencies of the package: `cockpit-bridge`
  337 or later, `ansible-core` 2.16 or later, systemd 257 or later, Python
  3.12 or later, `sudo`, `git` and the OpenSSH client. The web console
  itself is the package `cockpit`: install it too if the machine has none
  (`systemctl enable --now cockpit.socket`).
- Recommended: `ansible`, for the collections it brings
  (`ansible.windows`, `community.general` and the rest), and `sshpass`, for
  nodes reached with a password. AlmaLinux has neither: there, collections
  come from a project's requirements file. `ansible-lint`, when installed,
  checks the playbooks written in the interface.
- No port of its own. People reach it through Cockpit (9090/tcp); the
  controller reaches the nodes over SSH, and the internet for git (also
  by itself: the server of each git project is asked every `[projects]
  check_updates_hours` whether it moved on), `ansible-galaxy`, downloads
  into the store and notifications, through `[network] proxy` if needed.
- Memory: about 1 GB beside the system for runs; a check cycle of 50 hosts
  takes some 700 MB at its peak. 2 vCPUs and 4 GB watched 500 hosts with
  ten checks every 10 minutes ([architecture/checks.md](architecture/checks.md), "At scale").
- SELinux may stay enforcing: the package needs no policy of its own.

## Installing

The packages of each release are on
[GitHub](https://github.com/lineadicomando/cockpit-fleet/releases), with
their `SHA256SUMS`; to build them from the sources, see the README. Install
one with the distribution's tool, which brings its dependencies (`X.Y.Z`
is the version):

```sh
sha256sum --check --ignore-missing SHA256SUMS
sudo apt-get install ./cockpit-fleet_X.Y.Z_all.deb            # Debian
sudo dnf install ./cockpit-fleet-X.Y.Z-1.fc44.noarch.rpm      # Fedora
sudo dnf install ./cockpit-fleet-X.Y.Z-1.el10.noarch.rpm      # AlmaLinux
```

It installs:

- the page, "Fleet" in Cockpit's menu, and the command `fleet` with its
  manual (`man fleet`) and the completion of its words in bash;
- these pages, in `/usr/share/doc/cockpit-fleet/docs` (compressed on
  Debian);
- the account `cockpit-fleet`, which owns the data and runs Ansible, and
  the groups of the next section;
- `/var/lib/cockpit-fleet` (the database, projects, inventories, runs, the
  store, the documents, and in time `archive/`, the old runs, state changes
  and audit records) and `/etc/cockpit-fleet` (`config.toml`, and
  `secrets/`, encrypted);
- the templates of the unit each run is and of the one that records its
  outcome, a timer that wakes the scheduler every minute, and a path unit
  that starts the delivery of notifications when there is something to
  send. Nothing else runs between runs;
- sudoers rules: the four groups reach the backend (`fleetctl`) as the
  service account, administrators store secrets (`fleet-secret`),
  operators hand over the secret answers of a survey, and the service
  account starts its run units (`fleet-unit`), each through one fixed
  program.

## Giving people access

A person logs in to Cockpit with an account of the machine (or of its
domain); what they may do in Fleet comes from the groups of that account:

| Group | May |
|---|---|
| `cockpit-fleet-viewer` | see projects, inventories, templates, schedules, the outcome of runs, hosts and the states of their checks; read the documents and download the files of the store; talk to the assistant, when it is on; not read the output of runs nor the differences of configuration drift (they may hold the content of files) |
| `cockpit-fleet-operator` | also launch templates (narrowing the hosts, a dry run, answering the survey, other tags, forks or output detail for that run) and workflows, read the output of runs, cancel them, acknowledge problems, open maintenance windows, run a check or a schedule now, turn checks off for a while and on again, switch schedules on and off, probe the hosts of an inventory, read an inventory again, put files in the store (also downloaded from a URL, once or followed), write and arrange the documents, approve the skills the assistant wrote |
| `cockpit-fleet-admin` | everything: projects, inventories, credentials and their secrets, sets of variables and their secret variables, host keys, templates, schedules, checks, notifications, ad-hoc commands, scans of the network, the assistant's drafts, the audit log, the archive of old runs, state changes and audit records, backups of the controller, a full integrity check and compacting the database, export and import |
| `cockpit-fleet-approver` | approve or reject the runs of templates that ask for it, beside any role or alone |

The highest of the three roles wins; the approver group adds to it. A
template or a step of a workflow asks either for a confirmation, which who
launched the run may give, or for another person: then nobody approves
their own launch but an administrator (unless `[approvals] admins_exempt =
false`). A run nobody approves expires after `[approvals] expire_hours`
(24) and never starts; one rejected or expired is told to the rules as
canceled ([Notifications](#notifications)).

```sh
sudo usermod -aG cockpit-fleet-operator anna
```

The new group counts from the next login. Someone in none of the groups
sees a page that names them. Root (a user who turns on Cockpit's
administrative access) is an administrator of Fleet, and the audit log
then shows `root`, not the person: give people a group instead.

## Configuration

`/etc/cockpit-fleet/config.toml` holds the limits an administrator of the
machine sets. As installed it shows every key commented out, with its default (or,
where there is none, an example) and what each does; an unknown key is an error, which the System tab
and `fleet selfcheck` show. The backend reads it at each call: nothing
needs restarting. The parts most often changed:

- `[runs] max_concurrent`: runs at the same time; the rest wait in a queue.
- `[archive] runs_days`, `state_changes_days`, `audit_days`: how many days
  runs, state changes and audit records stay in the database (365 each; 0
  keeps them there). Then each month of them goes to a gzipped JSON Lines
  file in `/var/lib/cockpit-fleet/archive/`, which administrators download
  and delete in System (`fleet archive list`, `read`, `delete`); nothing
  deletes those files by itself. A run is archived only once its output is
  gone (`[runs] keep_days`; 0 keeps it). Back them up
  ([backup.md](backup.md)).
- `[backup] hour`, `keep`: the scheduler backs the controller up once a
  day at that hour (3) into `/var/backups/cockpit-fleet/`, and keeps the
  last `keep` (7; 0 makes none); [backup.md](backup.md) says what is in a
  backup and how to put it back.
- `[projects] local_roots`: directories of the machine that may be a
  project as they are; empty, as installed, means none (projects then come
  from git, the editor of the interface or an uploaded archive). `man
  fleet`, "Projects at a terminal", says how to make one that
  administrators write and the service only reads. Not under `/home`,
  `/root`, `/run/user`, `/tmp` or `/var/tmp`, which the scheduler does not
  see; to keep a project in a home, bind-mount it under a root (the manual
  says how). The roots stay readable in every run's sandbox, so a playbook
  of any project could read every local project. To hide a root from runs,
  a drop-in with one line per root:

  ```ini
  # /etc/systemd/system/cockpit-fleet-run@.service.d/local-roots.conf
  [Service]
  InaccessiblePaths=-/srv/ansible
  ```

  then `systemctl daemon-reload`. A run works on a copy, made outside the
  sandbox, so it still gets its own project.
- `[projects] extract_dir`: where `fleet project extract` ("Extract" in
  the page) copies files of a project for an administrator, a folder per
  project; `~/fleet` as installed, or an absolute path.
- `[network] proxy`: for git, `ansible-galaxy`, downloads into the store
  and notifications over HTTP (mail goes straight to its server).
- `[notifications] url`, where people reach Cockpit:
  set, each message has a link to its run, host or page; unset (as
  installed), none, and a run is named by its id.
- `[network] scan_connected`, `scan_subnets`, `scan_ports`,
  `scan_max_addresses`: which subnets administrators may scan (Nodes,
  Network), on which ports, how large; as installed, those the controller
  is attached to, up to 1024 addresses ([security.md](security.md)).
- `[adhoc] modules`: the modules of ad-hoc commands; an empty list turns
  them off. `diagnostic_max_concurrent` (1): those that only read
  (`[mcp] adhoc_modules`, without become) run apart from runs, never in
  series; 0 queues them with the runs, ahead of the others.
- `[mcp]` and `[chat]`: agents, off as installed ([chat.md](chat.md)).
- `[runs] default_forks`, `max_forks`: the forks of a template that names
  none (5), and the most a template or a launch may ask (50).
- `[projects] max_upload_mb` (20, at most 50), `[store] max_downloads` (2
  at a time), `[documents] max_mb` (1024): the size of an uploaded
  project, downloads into the store going at once, the space of the
  documents.
- `[inventories] scripts`: whether an inventory may be a script of a
  project (off as installed; [security.md](security.md)).
- `[store] max_gb`: how much the store may take. The store
  (`/var/lib/cockpit-fleet/store`) must be on the file system of the runs
  (`/var/lib/cockpit-fleet/runs`): a run gets its files as hard links. To
  give it a disk of its own, mount that disk on `/var/lib/cockpit-fleet` as
  a whole, with the package's services stopped and the directory's content
  moved onto it. Files copied there by hand appear on the Store page; runs
  are given them only once they belong to the service account (`chown -R
  cockpit-fleet: /var/lib/cockpit-fleet/store`).

### The store from an SFTP client

Anyone who may log in to the controller over SSH reaches the store with an
SFTP client, with their own role: viewers read, operators and
administrators also write. Nothing is to be set up on the controller; in
the client, name `/usr/bin/fleet store sftp` as the SFTP server:

- WinSCP: the site's Advanced settings, Environment, SFTP, "SFTP server".
- `sftp -s "/usr/bin/fleet store sftp" user@controller`.
- `sshfs -o sftp_server="/usr/bin/fleet store sftp" user@controller: DIR`.

The folder the client opens is the store. A file written there reaches the
store, and runs, when it is closed; WinSCP's transfers to a temporary name
(`.filepart`) are resumed if they stop. Clients that cannot name the server
(FileZilla, the file managers of GNOME and KDE) need sshd to start it for
them, which then is all those accounts can do over SSH:

```
# /etc/ssh/sshd_config.d/fleet-store.conf
Match Group store-sftp
    ForceCommand /usr/bin/fleet store sftp
```

(`store-sftp` a group of your own, for those accounts; then reload sshd.)

## First steps

As an administrator, in the page:

1. **System**: the self-check should find no problem.
2. **Host keys**: scan the nodes (one, or every SSH host of an inventory)
   and trust their keys. A run connects only to hosts whose key is trusted;
   the page names the SSH hosts of each inventory that have none, and
   exports the trusted keys as a `known_hosts` file.
3. **Credentials**: a machine credential with the user Ansible logs in as,
   and its secrets (a private key, a password, the password for `become`).
   A secret is written, never read back. Vault passwords and the token or
   key of a private git repository are credentials too.
4. **Projects**: a git repository, a project written in the interface
   (empty, or from a starter: see below), or an archive. What a project
   can use of the controller: [projects.md](projects.md).
5. **Inventories**: a file or directory of a project, or one written in the
   interface (empty, or from a starter), with the machine credential its
   hosts take when a template or a check names none.
6. **Job templates**: a playbook of a project, an inventory, a credential
   (or the inventory's), and a survey if the launch needs answers. A
   template may allow other inventories, chosen at launch, to serve
   several alike. Then launch it: the form takes the survey's answers, a
   limit of hosts, a dry run, and for that run other tags, forks or
   output detail. "Start after the runs already launched on this
   inventory", ticked by default, keeps two runs from working on the same
   hosts at once (`fleet launch --serial`). The run's page follows its
   output live and gives its outcome by host, the differences of a dry
   run, and a button to cancel it; **Runs** lists them, filtered by
   outcome, kind, template, inventory or host.

The **Overview** then shows every role the state of the fleet: hosts, how
many are switched on for each `reachability` check, open problems, runs by day and outcome, what fails most, what is coming up, and
whether the controller keeps up. To watch the nodes, add checks in
**Checks** ([checks.md](checks.md)); to be told, a channel and a rule in
**Notifications** (below); to launch at set times, **Schedules** (below). At a terminal, `fleet help` lists what
the user's role may do.

## Schedules

A schedule launches a job template or a workflow at the times of a
calendar: every night, every quarter of an hour, on the first of the month.
The form builds the calendar (every few minutes, hour, day, week, month)
or takes a systemd calendar expression as `OnCalendar=` reads it, or a
cron line it converts; it shows the next times before saving. A time zone
may follow; empty, the controller's.

- **What it launches**: for a template, the survey's answers, a limit
  (which narrows the template's own), a dry run, other tags, forks or
  output detail; an inventory among those the template allows. A template
  that asks for a secret at launch cannot be scheduled: a schedule never
  stores a secret. A workflow runs its steps as they are, and only if none
  needs an approval, since nobody is there to give it.
- **If the previous run is not over**: skip this time (as installed), queue
  this one too, or cancel the previous one.
- **Missed times**: the scheduler wakes every minute; a time more than five
  minutes late (the controller was off) is "missed", or launched once for
  all the times lost if the schedule catches up.
- **Priority** in the queue, and a **random delay** of up to 6 hours, to
  spread schedules of many inventories.

Each schedule shows its next and last time and how its last run went. An
operator turns a schedule on or off and runs it now (its next time stays as
it is); only an administrator creates and changes one, or turns on one of
a template that needs an approval. Runs a schedule launched are by
`schedule:NAME` in the list of runs. `fleet schedule list`, `run`, `enable`
and `disable` at a terminal.

## Notifications

A **channel** is where messages go; a **rule** says what to tell it. Both
in **Notifications**, by an administrator; every role sees them, and the
recent notifications with when each was sent, or why not.

| Channel | It needs | Its secret |
|---|---|---|
| Telegram | the number of the chat or group (negative for a group) or the `@name` of a channel, with the bot a member of it; the Bot API server only if you run your own | the bot's token |
| Webhook | a URL, a method, a JSON body in which `$title`, `$text`, `$link`, `$count` and `"$events"` are replaced | optional: in the header the channel names (`Authorization`), or in the URL where it says `$secret` (Slack, Discord) |
| Mail (SMTP) | server, port, security (STARTTLS, TLS, or none on a trusted network, port 25), from, up to 20 recipients | optional: the password of the user name; never sent without TLS |
| Matrix | the homeserver's client API, the identifier of a room that the token's account has joined | its access token |

The secret is encrypted on the controller and never shown again (`fleet
secret --channel`). A channel writes its messages in English or Italian,
may group what comes within a window (0 sends each at once, up to an hour)
into one message, and sends at most a number of messages an hour (20 as
installed): beyond it, the rest wait and leave together. "Send a test"
sends at once. A message names the run, template, project, inventory,
schedule, who launched it, when and how long, and its hosts by outcome;
with `[notifications] url` set it links to the run's page.

A rule chooses a channel, what to tell and about what:

- **When a run ends**: failed (an error too), with warnings (hosts a
  `rescue` or an ignored error let pass: [projects.md](projects.md)), with
  changes, successful, canceled (rejected or expired before it started), and
  when a run waits for approval. A run is told once per channel, as the
  first that fits in that order; a rule on "successful" alone also takes
  those with changes or warnings. Playbook runs, ad-hoc commands and
  workflows are told (each step of a workflow is a run of its own); not
  the jobs of projects, check cycles or scans.
- **About**: everything, or the runs of one project, job template or
  schedule, or the runs and checks of one inventory.
- **Checks**: a problem, its recovery, a reminder while nobody
  acknowledged it, for one check or the hosts of a group;
  cycles falling behind or that cannot start ([checks.md](checks.md),
  "Problems, notifications, maintenance").
- **The controller** (about everything only): the database found damaged,
  a backup that failed ([backup.md](backup.md)).

A notification that cannot be sent is tried again after 1, 2, 4… minutes,
at most an hour apart, for a day; then it is given up, and "Try again"
sends it once more. Notifications are kept 90 days. A rule or a channel can
be turned off; deleting a channel deletes its secret, its rules and its
notifications.

## Starters

A project or an inventory written in the interface, and a new playbook,
may begin with a starter: files copied as they are, with no link kept to
them. The package has a Linux and a Windows one of each kind, in
`/usr/share/cockpit-fleet/starters`; your own go in
`/etc/cockpit-fleet/starters`, laid out the same way:

```
/etc/cockpit-fleet/starters/projects/web/starter.toml
/etc/cockpit-fleet/starters/projects/web/site.yaml
/etc/cockpit-fleet/starters/projects/web/roles/...
/etc/cockpit-fleet/starters/inventories/branch/starter.toml
/etc/cockpit-fleet/starters/inventories/branch/hosts.yaml
/etc/cockpit-fleet/starters/playbooks/patch.yaml
/etc/cockpit-fleet/starters/playbooks/patch.toml
```

`starter.toml` (or `NAME.toml` beside a playbook) is optional and is not
copied:

```toml
title = "Web servers"
description = "nginx behind the company's proxy."
```

A name is letters, digits, `-` and `_`; one with the name of a package's
starter does not replace it: both are offered. The files must be readable
by the group `cockpit-fleet`; a starter is refused, with the reason shown
next to its name, if it holds a symbolic link or a special file, a file
over 1 MB, more than 500 files or 16 MB in all. An inventory's format is
that of its main file: `hosts.yaml` or `hosts.yml` (YAML), `hosts` (INI).
A playbook may end in `.yml` too; what is made from it ends in `.yaml`. No
passwords in them: a starter is copied into the history of everything made
from it.

Without files on the controller, a project or an inventory written in the
interface can itself be a starter: "Use as starter" in the menu of its row
(`fleet project starter`, `fleet inventory starter`). It stays in its list
labelled "Starter", editable as before, and is offered, with what it holds
then, when a project or an inventory is created. No template, check,
ad-hoc command or maintenance window can use it, and it cannot become one
while something uses it; an inventory's hosts leave the list of hosts,
with what was gathered of them, until "Use in runs again" and a new
reading. Duplicate it first to keep it in use as well.

## Upgrading

Install the newer package as the first one. The database, the projects, the
secrets and a changed `config.toml` are kept; runs going finish and are
recorded. The backend brings the database up to date at its first call, within a
minute by the timer. A
page left open loads the new version once the user logs in to Cockpit
again.

A `config.toml` changed here and in the package too: on Fedora and
AlmaLinux the packaged one is written beside it as `config.toml.rpmnew`;
on Debian `apt` asks: keep yours, and compare with `config.toml.dpkg-dist`.

## Removing

Removing the package stops the runs still going, and keeps the data, the
secrets and the configuration, so that installing it again brings
everything back:

```sh
sudo apt-get remove cockpit-fleet       # Debian
sudo dnf remove cockpit-fleet           # Fedora, AlmaLinux
```

To remove everything on Debian, purge it: the database, the projects, the
runs, the configuration and the encrypted secrets go too. A disk mounted on
`/var/lib/cockpit-fleet` is emptied, and stays mounted. The backups the
controller made of itself stay in `/var/backups/cockpit-fleet`: delete
them when they are no longer wanted.

```sh
sudo apt-get purge cockpit-fleet
```

Fedora and AlmaLinux have no purge; after `dnf remove`, delete what is left:

```sh
sudo rm -rf /var/lib/cockpit-fleet /etc/cockpit-fleet /run/cockpit-fleet
```

and, when its backups are no longer wanted, `/var/backups/cockpit-fleet`.

On all of them the account `cockpit-fleet` and the four groups stay, since
files elsewhere (a directory of local projects) may belong to them; if
nothing does, remove them with `userdel cockpit-fleet` and `groupdel` for
each `cockpit-fleet-*` group.

## Backups

See [backup.md](backup.md): the database and the projects are copied as
they are, the secrets cannot be, and an export without secrets moves a
configuration to another controller.
