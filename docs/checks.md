# Writing a check

A check runs on the hosts of a group of an inventory, every so often, and
gives each host a state: ok, warning, critical or unknown (from the least
to the most severe: ok, warning, unknown, critical). Nothing is
installed on the nodes: Ansible reaches them as for a run. How cycles are
planned, sized and recorded: [architecture/checks.md](architecture/checks.md).

## The parts of a check

In **Checks**, "New check":

- **What to check**: a kind of the catalog below, a playbook of a project,
  or a compliance playbook.
- **Inventory** and **Hosts**: every host of the inventory, or one of its
  groups. The hosts are those of the inventory as Fleet last read it; it
  reads again, every hour, the inventories that checks use.
- **Every**: how often a host is checked (1 minute to 7 days; 5 minutes by
  default, 6 hours for `cmdb` and `updates`, 1 hour for compliance; at a
  terminal `--interval`, in seconds, is 300 for every kind unless given).
  **Attempts before a problem** (3) and **Meanwhile, every** (60 s): a
  problem is *soft* until it has been seen that many times in a row,
  checked again at that pace meanwhile; then it is *hard*, and only a hard
  change is told about. A recovery, and a change from one problem to
  another, are hard at once.
- **Machine credential** and **Become root**: how Ansible logs in, as for
  a run; with no credential, the inventory's.
- **Parameters** (some kinds of the catalog) and **Thresholds**.

Apply `reachability` to every host. A host Ansible cannot reach has its
other checks left aside ("Not reached", grey, never told about), and the
reachability check says what it is:

- by default, expected, as a PC switched off: grey everywhere, counted
  apart, never an open problem, nothing told;
- with **A host not reached is a problem** (`down_is_problem`, for
  servers): a critical problem in every area, among those to handle and
  told about once (then reminded), not once per check.

The choice is read when shown: changing it changes the lists, the
Overview and its history at once; turning it on tells at once about the
hosts down then. A host with no reachability check is expected when it
cannot be reached. A `reachability` check is also what
the Overview counts PCs switched on by ("Switched on"): one per set of
hosts to count, an inventory or one of its groups (an office, a
classroom), named as the card should show it, at an interval of a few
minutes (300 s) so that the count is current.

## The catalog

One module, the same on Linux and on Windows (over SSH), with the same
metrics; the summary says in a line what it found.

| Kind | Measures | Parameters | Thresholds by default (warning / critical) |
|---|---|---|---|
| `reachability` | whether Ansible reaches the host | `down_is_problem` (a flag) | the state is critical when it does not; a problem only with `down_is_problem` |
| `disk` | space and inodes used per filesystem (fixed drive on Windows) | `mounts` (only these; `C:` on Windows), `exclude_types` | `used_pct` 85 / 95, `inodes_used_pct` 85 / 95 |
| `cpu` | processor time over one second (load on Windows), load averages on Linux | | `cpu_pct` 90 / 98 |
| `memory` | memory and swap in use | | `memory_used_pct` 90 / 97, `swap_used_pct` 80 / 95 |
| `services` | whether the services named are running (systemd units, Windows services) | `names`, required | `not_running` – / 1 |
| `uptime` | time since boot, whether a reboot is required | | `reboot_required` 1 / – |
| `certificates` | days before certificates expire: PEM or DER files, directories, a Windows store such as `Cert:\LocalMachine\My` | `paths`, required | `days_left` 30 / 7 |
| `clock` | how far the node's clock is from the controller's, in seconds, network delay included | | `offset` 10 / 60 |
| `cmdb` | hardware, packages and services, kept in **Assets** with their changes (Assets exports its list as CSV or JSON, and finds a package across hosts) | | warning for one cycle when the hardware changed |
| `updates` | updates available (apt, dnf, zypper, Windows Update searched without installing) | `refresh` (needs become) | `security_updates` 1 / –, `updates` – / – |

A list parameter takes at most 100 entries, each a line of at most 512
characters not beginning with `-`.

`cmdb`, `updates` and compliance checks are *slow*: they run in cycles of
their own, with `[checks] slow_timeout` (900 s) as their limit, so that a
long search for updates does not hold back a disk check.

## Thresholds

Thresholds are applied on the controller when a result arrives, so
changing one needs nothing on the nodes and holds from the next result.
Each metric may have a warning and a critical value; a check sets only
those that differ from the defaults, and a threshold applies to every
metric of its name (every filesystem, for `used_pct`). A critical below
the warning means lower is worse (`days_left`). An empty value is no
threshold of that level: with one value alone, a metric whose defaults say
lower is worse keeps that direction, any other is worse when higher. A
value equal to a threshold crosses it. Thresholds are per check, not per
host, for at most 50 metrics.

## A check as a playbook

When the catalog does not measure what you need, write a playbook in a
project and make a check of the kind **playbook** that names it. It runs on
the hosts of the check's group, with the check's credential, in a cycle of
its own; its last task, on each host, is `lineadicomando.fleet.fleet_result`:

```yaml
- name: Mail queue
  hosts: all
  gather_facts: false
  tasks:
    - name: Count the mails waiting
      ansible.builtin.command: postqueue -j
      register: queue
      changed_when: false

    - name: Tell cockpit-fleet
      lineadicomando.fleet.fleet_result:
        summary: "{{ queue.stdout_lines | length }} mails waiting"
        metrics:
          - name: queued
            value: "{{ queue.stdout_lines | length }}"
```

Then, in the check, a threshold on `queued` (say warning 10, critical 100)
turns the count into a state. The collection is part of the package: a
project needs nothing to use it.

`fleet_result` takes:

| Option | What |
|---|---|
| `state` | `ok` (the default), `warning`, `critical` or `unknown`, or 0 to 3 |
| `summary` | one line for a person, at most 500 characters |
| `metrics` | a list of measures, each with `name` (lowercase letters, digits and `_`, beginning with a letter, at most 64), `value` (a number; a template's text is read as one), and optionally `unit` (at most 16 characters), `instance` (which disk, which service; at most 256), `min` and `max` |
| `details` | a mapping, anything else worth keeping with the result (at most 16 K characters as JSON; larger, replaced by a note that says so) |

It runs on the controller and sends nothing to the node, so it is the same
for Linux and Windows hosts. What becomes of it:

- The state of the host is the worse of the `state` given and what the
  thresholds of the check make of the metrics. A playbook may decide the
  state itself, set thresholds in the check, or both.
- A task that fails, and is not ignored, makes the state unknown, with the
  task's message as the summary, even if `fleet_result` ran on that host.
  A playbook that ends without
  `fleet_result` gives unknown, "the playbook gave no result".
- When `fleet_result` runs more than once on a host, the last one counts.
- At most 200 metrics are kept per result. The values are kept as a time
  series, shown as a chart on the page of the host.
- Every task has `[checks] timeout` (60 s) as its limit.

Write it to be cheap and to change nothing: it runs every interval on every
host of the group. `changed_when: false` on commands keeps the output quiet,
and `gather_facts: false` saves a round trip per host unless facts are
needed. A playbook of the user keeps the pipelining its project's
`ansible.cfg` asks for.

To try it, launch it first from a job template on one host, and look at the
output: the result `fleet_result` gives is in it. Then create the check and
use "Check now" on one host in **Hosts**.

## Compliance: a playbook as the state you want

A check of the kind **compliance** names a playbook that describes how a
host should be (a file's content, a package installed, a setting), and runs
it in `--check --diff`: nothing is changed. The tasks that *would* change
something are the drift. The metric `changed` counts them, with a warning
from one by default; their differences are kept per host and shown on its
page, under "Drift", to operators and administrators (they may hold the
content of files). A failed task makes the state unknown. Every task has
`[checks] slow_timeout` as its limit.

Any playbook written to be run normally can be a compliance check, if its
modules support check mode; the playbook needs no `fleet_result`.

## Problems, notifications, maintenance

- A hard problem is told to the channels whose rules ask for `problem`, and
  its end for `recovery`. A problem nobody acknowledged is told again after
  `[checks] reminder_hours` (24; 0 never), as `reminder`.
- An operator acknowledges a problem in **Hosts**: it is not told again
  until it is ok again.
- A host that cannot be reached is expected (a PC switched off), unless
  its reachability check says it is a problem (above): then that check
  alone is an open problem; else neither it, nor the checks it could not
  run, nor a problem it had before is one. **Hosts** lists the problems of the others, and says how
  many hosts cannot be reached, with a link to them; the Overview counts
  open problems the same way (confirmed ones: a problem not confirmed yet
  is listed, not counted, and its link shows the confirmed ones alone).
- A check that changes state in half of its last 20 results (10 at least)
  flaps, and is not told about until its changes fall to a quarter.
- A maintenance window (a host, or a group, up to 90 days) keeps its hosts
  from being told about while their checks still run; what is still a
  problem when it ends is told then. With "Pause the checks too" their
  checks do not run either, nor are their results called not updated: for
  hosts switched off, a closure planned ahead. They are checked again as
  soon as the window ends or is ended.
- A result is *not updated* when its check is due again for longer than its
  interval, and at least 5 minutes: its cycles are late, cannot start or
  fail (**System** says which). It is marked so on the pages, faded in the
  grid and counted in **Checks**: an OK not updated may no longer hold.
  Nothing is told about it; the delays of the cycles are, to the rules
  that ask for `late` or `unprepared`, and their end to those that ask for
  `caught_up` or `prepared`.

## Turning checks off

When the hosts stay switched off for days (the office closed, a holiday),
an operator turns their checks off in **Checks**: one from its menu or its
page, several by selecting them (a group of the list at once, or every
check the filters show) and "Turn off". They are turned off until a
time, the next morning at 7 unless chosen otherwise and at most 90 days
ahead, then they turn on by themselves; or until someone turns them on.
A check turned off is not run, its states are neither shown nor told
about, and it says until when, by whom and why. A notice above the list
counts the checks off for a while and turns them on at once. Turned on,
a check is due at once. An exported configuration has a check turned off
until a time as enabled (a pause is not how a check is configured), and one
turned off until someone turns it on as off. An agent acting without asking
does neither.

## Following the cycles

The checks run in *cycles*: one run of Ansible over the hosts that are due,
with every check due on each. A cycle is a run like the others, of the type
"Check cycle", left out of **Runs** unless the filter by type asks for it.

- In **Checks**, a check shows "Checking" while a cycle holds it, and a
  link to its last cycle. "Check now" opens a notice with the cycle it
  queued.
- The page of a check (its name, wherever shown): its state on each host,
  the worst first, with measures and charts, filtered by state (a host
  whose checks a maintenance window pauses is under "Checks paused"
  alone); its recent cycles; the changes of state on its hosts.
- The page of a cycle: what it found on each host for each check, as
  judged then, the worst first; its output (operators and administrators)
  has a line for each host that did not go well.
- A cycle is kept `[checks] keep_days` (7) after it ends, then deleted with
  its output: what the checks found stays in their states and their
  history (the changes of state leave the database after `[archive]
  state_changes_days`, 365, for the archive of **System**). What the
  checks measure is kept as it came `[metrics] raw_days`
  (14), then as hourly aggregates `hourly_days` (90) and daily ones
  `daily_days` (730).
- `[checks]` sizes the cycles, each value a ceiling the last cycles may
  only lower: `max_concurrent` (1) cycles at a time apart from the runs,
  as many again for the slow kinds; `shard_size` (50) hosts a cycle, fewer
  when that many would take over half the interval; `forks` (20, at most
  `[runs] max_forks`), fewer when they would not fit in `memory_mb` (0:
  half the controller's), shared by the cycles that may run at once. A
  group whose cycles have not ended when due again skips them; after
  `late_after` (3) in a row it falls behind, told to the rules that ask
  for `late`. **System** shows how cycles keep up. Beyond ~1000 hosts
  every 10 minutes, set `max_concurrent = 2`; for a large fleet checked
  often, lower `keep_days` (500 hosts: ~400 MB of cycles a day).

## At a terminal

```sh
fleet check catalog                        # the kinds, their parameters and thresholds
fleet check list
fleet check get ID                         # its state on each host, the changes on them
fleet check create --kind disk --name disk --inventory-id lab --group all \
    --thresholds '{"used_pct": {"warning": 80, "critical": 90}}'
fleet state list --problems
fleet run list --check-id disk             # the cycles that held a check
fleet check cycle RUN                      # what one cycle found, host by host
fleet check disable --ids disk --ids cpu --resume-at 1767250800 --comment "closed"
fleet check enable --ids disk --ids cpu
fleet maintenance create --inventory-id lab --group all --pause-checks \
    --starts-at 1766703600 --ends-at 1767250800
```

`fleet help check create` lists every parameter; an id may be given by name.
