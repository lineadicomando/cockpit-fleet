# Checks

A check is a kind of the catalog (`catalog.CATALOG`; the slow kinds `cmdb`
and `updates` in [The inventory of hosts](inventory-of-hosts.md)), a
playbook of the user, or a playbook run for compliance, applied to a group
of an inventory; each host of the group has a state for it. How to set one
up, the catalog, thresholds and `fleet_result`:
[docs/checks.md](../checks.md). This file is how it works.

```
scheduler.tick ── due states, by inventory, credential, become, group ──▶ shards of hosts
   │ jobs.queue: a run of the kind "check", its plan in spec.json
   ▼
cockpit-fleet-run@ID   the same sandbox, a limit of its own ([checks] max_concurrent)
   │ one task per host: lineadicomando.fleet.checks → checks.py or win_checks.ps1
   │ events.jsonl
   ▼
reconcile → checks.ingest ── thresholds, soft and hard ──▶ check_states, state_changes
   │ a hard state that changed
   ▼
notify.check_event → the outbox, as for runs
```

**The hosts** come from the `inventory` job: when it succeeds,
`checks.sync_hosts` gives `hosts` a row per host (identity: inventory and
name; none for a starter's inventory), with its address and groups, and drops
those gone, with their states. A check on an inventory never read queues
the job; the tick reads again every `checks.REFRESH` (1 h) the inventories
that enabled checks use. Platform, system and kernel are what the first
cycle reports (`fleet_host`); no fact gathering is spent on it.

**One task per host.** The catalog is one module in two files, `checks.py`
(Linux: Python 3.6 or later, what ansible-core 2.16 supports on a node,
standard library only, a DER reader of its own for certificates) and
`win_checks.ps1` (ansible-core's `Ansible.Basic` only, so AlmaLinux, which
has no `ansible.windows`, checks Windows too; invariant culture, so a
summary says `32.2%` in any language). Ansible does not choose between
them (it can take the `.ps1` for a host without PowerShell), so the task
names the action `lineadicomando.fleet.checks`, which picks the module by
the shell plugin of the connection. Every check of a host runs in that one
task, which matters on Windows, where a task costs seconds
([Windows nodes](windows.md)).

**The plan** is data. `fleet-run` writes it into the runtime directory as a
variables file whose strings are all tagged `!unsafe`, the hosts into a file
given to `--limit @…`, and the playbook (`runner.check_playbook`: one play,
`strategy: free`, `gather_facts: false`, the task with a `timeout`) beside
them; nothing of it is in the command line. A service named
`{{ lookup('pipe', 'id') }}` reaches the node as those characters.

**Results are untrusted.** They are written by the nodes. A result is taken
only for a check planned for that host in that cycle, and the host is the
one Ansible names in the event, never one a result names. States, metrics,
summaries and details are checked and cut to size (`catalog.clean_*`).

**Thresholds** are applied at ingest (`catalog.evaluate`), so that changing
one needs no new collection and a node does not decide whether it is in
trouble. With one of the two levels set, the direction is that of the
catalog's defaults for the metric (`catalog.LOWER_IS_WORSE`), else higher
is worse. The modules report metrics and leave the state to the thresholds
(`unknown` when they cannot measure); the clock's offset is computed here,
from the time the node says and the time of the event.

**States.** Unknown ranks between warning and critical (`catalog.worst`).
Soft and hard as in `checks.apply`: a change between two problems is hard
at once, and so is a recovery. The next time is counted from when the cycle
was planned, on the tick, with 10 s of slack (`SLACK`; why: the history). Every
change of the last state or of the hard one goes to `state_changes`, with
the hard state after it. Flapping: `_HISTORY`, `_FLAP_MIN`, `_FLAP_START`,
`_FLAP_END` (20 results, 10 at least, from half changing until a quarter).

**Unreachable hosts.** A host Ansible cannot reach has its `reachability`
critical and its other checks unknown and suppressed: they keep their hard
state and count. Whether that is a problem is the reachability check's to
say (`down_is_problem`, a flag, off by default: field use, 11 December, a
classroom's PCs switched off were critical in the list of checks and told
about, yet expected on the Overview). One rule for every area, `checks.OFF`
(SQL, with `is_off` its twin in Python): the state of a check on a host
that cannot be reached is *off* when the check is not a reachability check
(it could not run) or is one without `down_is_problem`. Off is counted
apart as `unreachable` (`state_counts` of `check.list`, `hard_counts` of
the Overview and Hosts, the counts of `host.list`), flagged `suppressed` (a
grey "Not reached" in place of its state), never an open or listed problem
(`OPEN_PROBLEM`, `LISTED_PROBLEM`), never told about; a reachability check
without the flag tells nothing at all, and a problem it told before
(with the flag) ends without a recovery. With the flag, a host down is a
critical problem everywhere: to handle, red in the ring, told about,
reminded, in the problems by day of the Overview, the host listed as
critical. The flag is read when shown, not stored in the states: changing
it changes every area at once, history included, and `check.update` tells
at once about the hosts down when it is set.

**Cycles.** A cycle is a run of the kind `check`, in the same unit as every
job, with a limit of its own, `[checks] max_concurrent`, apart from
`[runs] max_concurrent`: checks do not wait behind a long playbook, nor a
playbook behind them. What is due is grouped by inventory, credential,
`become` and `checks.group_of`, then cut in shards (`checks.shards`: at
most `shard_size` hosts, as even as they can be, 51 by 50 are 26 and 25),
each a cycle with at most `forks`, capped by `[runs] max_forks`; fewer of
either after sizing (below). A state held by a cycle is not planned again
until it ends. ansible-playbook says 2 when a host failed and 4 when one
could not be reached: for a cycle these are outcomes of hosts, which their
states record, so the cycle is successful (`runner.CHECK_RCS`) and its unit
not left failed. The output is the default callback without the hosts that
went well (`runner.CHECK_ENV`): a journal line per failure, not the
results.

`group_of`: a check of the user alone, a slow kind (`catalog.slow`:
`cmdb`, `updates`, `compliance`) with its own kind only, the rest
together. A cycle of a slow kind has `[checks] slow_timeout` as its time
limit and a lane of the dispatch of its own, as many as `max_concurrent`
(the `slow` mark in the options of the run; `check_ids` the checks it
holds). Cycles are listed by `run.list` only with `kind: check` or
`check_id`, and deleted with their directory after `[checks] keep_days`
by the tick (`prune_cycles`). What a cycle found, host by host and check by
check, as judged when taken in, `ingest` writes beside it (`outcome.json`,
read by `check.cycle`): the run wrote its own directory, so a file of that
name there is unlinked and the new one created with
`O_EXCL | O_NOFOLLOW`, never followed. `check.list` says whether a cycle
holds a check (`checking`), its last cycle and how many of its results are
stale (`STALE_AFTER`: due again for longer than the interval, 300 s at
least; a `stale` flag on each state of `state.list`, `host.get` and
`check.get`, computed when asked). `check.get` adds its state on each host
and its last 200 changes, for the page of a check (`#/checks/ID`; its
hosts filtered in the browser by the facet State in the address,
`state=ok|warning|critical|unknown|pending|paused`, a host whose checks are
paused under `paused` alone, as the Overview counts them), whose
cycles come from `run.list` with `check_id`.

**Connections.** Within a run, SSH keeps one connection per host
(`ControlMaster=auto`, `ControlPersist=60s`), its socket in the run's
runtime directory, gone with it. The catalog is pipelined
(`ANSIBLE_PIPELINING`, set by `runner.check_env`): one command per host
over that connection, no directory made on the node, no module copied. An
inventory's `ansible_pipelining` keeps the last word, a playbook of the
user keeps what its project says, and SSH to a PowerShell shell is always
pipelined. Connections are not kept from one cycle to the next: kept by
the account, any run of any project could use the open connections of
another inventory, `become` included (rule 8 of `CLAUDE.md`); a unit per
group would have to stay up (weighed in the history). Nor are facts
cached: the checks gather none.

**Sizing.** Every cycle leaves a row in `cycles` (`record_cycle`): its
group, hosts, checks and forks, start and end, the peak of its memory and
its processor time. `fleet-run` reads the last two from its own cgroup
(`memory.peak`, `cpu.stat`) once Ansible has ended and writes them in
`result.json`: it is the main process of the unit, and systemd forgets both
once the unit has stopped. Written in the run's directory, they are
believed only as far as their shape: a playbook of the user could skew the
sizing of its own cycles, nothing else. Rows stay 30 days
(`KEEP_MEASURES`). `checks.size` sizes the next cycle of a group on its
last 20 successful ones (`MEASURED`):

- forks: as many as fit in `memory_budget` (`[checks] memory_mb`, by
  default half the controller's, divided by the cycles that may run at
  once, `max_concurrent` in each of the two lanes). A cycle's memory is
  fitted as a base plus so much per fork when cycles ran with different
  forks, else all of it is counted per fork, which errs low and grows back
  as cycles with more forks are measured;
- hosts: as many as those forks get through in half the shortest interval
  of what the group checks, at the time a host took a fork (a cycle's time
  times its forks over its hosts), never fewer than the forks.

With nothing measured, the configured values hold. They stay the most
there may be: more forks than configured is more memory than the
administrator agreed to, and a larger shard only saves the start of a
playbook. A cycle too slow for its interval sizing cannot fix: it ends
late, and the next is not planned until it does. How a controller keeps up:
[System health](health.md).

**At scale** (`test/integration/load.sh`, 2 vCPUs and 4 GB, ten checks a
host every 10 minutes): a cycle of 50 hosts and 20 forks takes ~9 s and
~680 MB at its peak; 500 hosts hold for 24 hours with no cycle skipped and
every call of the interface under 0.4 s at p95 (runs in a slice of
`CPUWeight=20`, [the run sandbox](security-model.md#the-run-sandbox)).
With `max_concurrent = 1` the cycles of an interval run one after the
other: at 1000 hosts the last waits near half the interval. At 500 hosts
the database grows by ~60 MB a day, the cycle directories by ~400 MB a day.
The runs and measures:
[history](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/checks.md).

**Skipped, and falling behind** (`count_skips`). A cycle answers the due
time it was queued for; when one interval later it has not ended (still
queued counts too), the next due time of each state it holds is skipped,
never doubled, and counted once: `skipped` in the state, the due times
passed since the cycle was queued. The tick adds what is new to the
options of the cycle, which end in its row of `cycles`, and writes a
journal warning per group. A hundred hosts behind by one cycle are one due
time of the group. `cycle_lag` keeps, per inventory and group, the due
times skipped in a row and since when; at `[checks] late_after` the group
is `late`, told once. It is `caught_up` when one of its cycles ends with
nothing skipped and no other cycle of the group still holds a skipped
state, so that a small shard on time does not end the delay of a large
one; the row is then deleted, and a delay told about is told to be over. A
row nothing has added to in 30 days goes with the measures. These events
are about the controller, not a host: their rules have the scope of
everything or of an inventory, and their message links to the System tab.

**Cycles that cannot be prepared** (`tell_faults`). A cycle the tick cannot
prepare (its project gone, or one the scheduler cannot see) leaves each
check it would have held unknown, with the reason as summary. Unknown is
not a problem of a node, so rules about problems would stay silent while
the checks never run. `cycle_faults` keeps, per inventory and group, the
reason and since when: the first failure is `unprepared`, told once with an
error in the journal, and the first cycle of the group queued afterwards
is `prepared`, which deletes the row. Among the cycles of a group in one
tick (one per credential), one failure holds the fault. The System tab
shows the group as "Cannot start". Same scopes and link as `late`.

**Checks of the user.** A `playbook` check runs alone on the hosts of its
group, sharded the same way, with `[checks] timeout` as
`ANSIBLE_TASK_TIMEOUT` (not a slow kind: it shares the lane of the
catalog). `_playbook_events` takes the last `fleet_result` of each host
(an action: nothing runs on the node) unless a task failed, not ignored,
or the host was unreachable; `_compliance_events` turns the tasks of a
`compliance` run that would change something into the metric `changed`
and the drift.

**Notifications** (`notify_states`). After each ingest and at each tick, a
hard state that differs from the last one told about is told: `problem`, or
`recovery` from a problem told about; one nobody acknowledged, `reminder`
after `[checks] reminder_hours`. Each row is claimed before it is told (an
update on the state and time read), so two callers that read it together
tell it once. Nothing is told for a check that flaps or whose host is
unreachable, nor for a host in a maintenance window: what is still a
problem when the window ends is told at the next tick. Rules have three
more scopes than for runs ([Notifications](notifications.md)): an
inventory (its runs and its checks), a group of an inventory, one check;
the scopes of a project, template or schedule have runs only, those of a
group or a check have checks only, and a rule that mixes them is refused.
The message links to the host, `/fleet#/hosts/ID`.

**Roles.** A viewer sees hosts, states and their history; an operator also
acknowledges a problem until it is ok again (`state.ack`, `state.unack`),
runs a check now (`check.run`, on every host or one) and opens and closes
maintenance windows (`maintenance.create`, `maintenance.delete`: a host, or
a group of an inventory, at most 90 days; `maintenance.list` shows them to
viewers, with those ended in the last week) and turns checks off and on
(below); an administrator configures checks (`check.create`, `update`,
`delete`, from the kinds of `check.catalog`, which every role reads: the
catalog's kinds, their parameters and defaults, for the form and the
agents). Checks are in the exported
document, maintenance windows are not.

**Turned off, paused.** For hosts switched off for days (field use: a
an office closed for a holiday, 3 December), two ways, both operators'.
`check.disable` turns checks off, many at once (`ids`), until
`resume_at` (at most 90 days ahead; `resume_checks` at each tick turns
them on) or until `check.enable`; the check keeps who, when and why
(`disabled_by`, `disabled_at`, `disabled_note`), all cleared when it is
turned on, by either command or by `check.update`. Turning one on makes
its states due at once (`turn_on`): a result from before is neither
current nor stale. A check off for a while is exported as enabled. A
maintenance window with `pause_checks` keeps its hosts out of the cycles
(`paused_hosts`, read by `plan`), their states pushed due to the tick
while it lasts, so never stale and due when it ends; their states say
`paused`, and "Check now" on such a host is refused. Both commands, as
the maintenance windows, are silencers for an agent acting without asking
(`autonomy.SILENCERS`).

**The interface.** "Hosts" has the counters, the problems with what can be
done about each, the hosts, and a grid of hosts and checks (of one
inventory, chosen first when there are several); the page of a
host (`#/hosts/ID`) has what it is, its checks with their metrics and
`details` (a scalar or a list on a line, anything deeper as JSON), their
charts ([Time series](time-series.md)) and its last changes. The three
lists of "Hosts" are filtered (text and facets, in the address) and grouped
by inventory in the browser ("Long lists" in [the interface](interface.md));
the counters are `state.list`'s for the inventory chosen, by hard state with
the checks of hosts that cannot be reached apart (`hard_counts`, as the
Overview's ring), not for the text or facets, since the problems alone are
loaded outside the grid. The problems are those of `state.list` with
`problems` (`LISTED_PROBLEM` of `checks.py`): confirmed (hard) and not ok,
or not confirmed yet (soft), on a host not known to be unreachable; a result
kept while the host could not be reached (hard and ok, "the host is
unreachable") is neither, even once the cycle of another check reaches the
host again. "Since" is when the hard state changed for those confirmed,
the last result for the others. Those confirmed carry `open_problem`
(`OPEN_PROBLEM`), what the Overview counts. A host that cannot be reached is
expected unless its reachability check says otherwise (above,
"Unreachable hosts"): its states that are off, a hard problem it had
before included, are not listed; a line over
the list counts open problems, those not confirmed, and the hosts that
cannot be reached, with a link to them (`#/hosts?show=hosts&reach=unreachable`).
"Checks" has the checks and the maintenance windows; an
operator selects checks there (one by one, a group of the list, or all
those shown) to turn them off or on, and a notice counts those off for a
while, with a way to turn them on at once.

The list of checks is filtered, grouped and sorted in the browser
(`src/lib/checks.ts`) from what `check.list` returns: text (name, kind,
inventory, group, playbook), state, inventory, kind in four families
(`KIND_CATEGORIES`: resources, services and system, inventory and
compliance, playbooks of the user), enabled; grouped by inventory (the
default), family, worst state or not at all; sorted by name, interval or
state. A group with a problem starts open, and every group when there is
one or a filter is on. Ended maintenance windows are hidden unless asked
for. The page of a check is `CheckDetailPage.tsx`; a check named on the
page of a host links to it, and the host back.

Tests: `checks.sh` (four Linux containers and an address with no host:
every kind, a playbook of the user, an unreachable host told about once, a
full disk told about within two intervals and its recovery), `windows.sh`
(the catalog over SSH, the same metrics, `C:` for a mount point),
`load.sh` (above).
