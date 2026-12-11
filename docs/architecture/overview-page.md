# The Overview page

The first tab shows the state of the fleet at a glance, from what is
already kept: nothing is collected or stored for it. One command,
`overview.get` (viewer, `overview.py`), answers in one call; the page reads
it again every 30 s and when the window changes.

**What it answers.** For a window of `days` (7, 14 or 30 in the page,
`WINDOWS` of `src/lib/overview.ts`; 1 to 90, default 14, to the command;
today included, each day beginning at the browser's midnight, `tz_offset`):

- hosts: those some check that is on looks after (`CHECKED_HOST` of
  `cmdb.py`; one whose checks are all off, a lab closed for a holiday, or
  that has none, counts nowhere in the overview), how many, reachable or
  not, in a maintenance window now, by system
  (`hosts.os`, else the platform), and how many of those with a boot time
  in the CMDB have not restarted for 30 days (`UPTIME_DAYS`);
- the hosts each `reachability` check that is on looks after
  (`_reachability`), one entry per check: a check picks its hosts, an
  inventory or one of its groups (an office, a classroom), so a check is
  the set of PCs to count; `hosts.reachable` would only be per inventory,
  and any check sets it, a slow one too. By the last state of the check on
  each host, not the hard one: a count of what is switched on, not an
  alarm, so a PC turned off counts as off at the first cycle that cannot
  reach it. Switched on (`ok`), off (`critical`), not known (`warning`,
  `unknown`: it answered without a result), never checked (`pending`),
  paused (in a maintenance window that pauses checks, whatever its last
  state), the oldest result among them (`oldest_at`), and how many
  `reachability` checks are off (`off`), so that a classroom gone from the
  list is not a mystery;
- the checks turned on, one per host, by hard state (`checks`,
  `hard_counts` of `checks.py`, as the counters of Hosts: a problem
  not confirmed yet counts as what it was, so that the problems of the
  ring are the open ones), those off apart (`unreachable`: `checks.OFF`, a
  host that cannot be reached and is expected, [Checks](checks.md),
  "Unreachable hosts"), those never run pending, and on how many hosts;
- the open problems (`OPEN_PROBLEM`: hard, not ok, of a check on, not off;
  so of a host not reached only its reachability, when its check says
  `down_is_problem`): how many, each in one part (of a host
  whose checks a maintenance window pauses, of one in maintenance,
  acknowledged, else to handle), and five of them (`TOP`): those to handle
  first, then the worst (critical, unknown, warning), then the oldest;
- runs created in the window, every kind but check cycles and asks of a
  git project's remote (`remote`), as the Runs page
  lists them: by day and outcome (successful; failed or error; stopped:
  canceled, rejected, expired), the success rate of those that ended
  successful or failed, median and longest duration, the five latest
  failures, the templates and hosts that failed most, and what waits now
  (running, queued, waiting for approval);
- problems and recoveries by day, from `state_changes` (hard changes only):
  a problem begins when a hard state that was ok, or none, becomes a
  problem, and ends at the next hard ok. The hard state is the one each
  change kept (`hard_state`), so an unknown suppressed because the host was
  unreachable is no problem; older rows have none and take the state. A
  reachability check without `down_is_problem` has none (a PC switched
  off and on is no problem nor recovery), read when asked, so its history
  too. The mean time to recover is over the problems that ended in
  the window, timed from when they began, before the window if need be;
- updates the hosts checked lack (security ones counted apart) and how
  many of them were asked; compliance as `cmdb.list` judges it (the worst hard state of
  a host's compliance checks); the next five enabled schedules and the
  maintenance windows open or to come;
- whether the controller keeps up: the database found damaged by its last
  integrity check (`damaged`, `integrity.read`), groups in `cycle_lag` and
  `cycle_faults`, notifications failed in the window, those pending.

**How many runs a host that fails most failed in, of how many.** A run
keeps its outcome per host as JSON in `runs.stats`, too slow to read for
every run of 30 days (0.7 s): the hosts that failed are read from the runs
that failed or erred alone, and for the five that fail most, the runs that
ended and reached them are found by their quoted name followed by a
mapping in the text, never parsed (`_runs_on`; under 0.1 s for 2 880 runs
of 500 hosts each).

**Cost.** At 500 hosts × 10 checks, 200 000 state changes over 60 days and
8 640 runs in 30 days: about 135 ms for 14 days, 245 ms for 30, mostly the
state changes (read as tuples, not `sqlite3.Row`). Breakdown:
[history](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/overview-page.md).

**Each figure can be found again.** A figure leads to a list filtered by
the same predicate, its filter shown as a removable label and kept in the
address, its total the figure (`figureLinks` of `src/lib/overview.ts`;
`FoundAgainTest` of `test_overview.py` holds each figure to its list's
total): hosts (`#/hosts?show=hosts&checks=on`: `checked` of `host.list` and
`cmdb.list`, the filter "Checks" of Hosts and Assets), those that cannot
be reached (`&reach=unreachable`), open problems (`?show=problems&confirmed=yes`, and `&handling=to_handle` from
what is to do: `OPEN_PROBLEM` of
`checks.py`, shared with `state.list`), the runs of the window
(`#/runs?since=T`), those that failed (`&outcome=failed`: `OUTCOMES` of
`runs.py`, shared with `run.list`), the queue (`?outcome=waiting`, runs
waiting for approval included), a template or host that fails most
(`&template_id=` or `&host=`), security updates
(`#/assets?checks=on&updates=security`, the list saying how many updates on how
many hosts, `updatesOf` of `src/lib/cmdb.ts`), the updates and the hosts
not compliant of the card of the hosts (`?checks=on&updates=any`,
`?compliance=drifted`), each part of a `reachability` check
(`#/checks/ID?state=ok`, `critical`, `warning&state=unknown`, `pending`,
`paused`: the facet "State" of the page of a check, where a host whose
checks are paused is under `paused` alone, its state being old). The window starts at `since` of the answer,
so a link opens the same runs while the page is open.

**The page** (`OverviewPage.tsx`; the window kept in the browser,
`fleet-overview-days`), from the top:

- "To do", as Cockpit's health card: a sentence for each thing that asks
  for someone now, the worst first, each a link to the list it counts
  (`todo` of `src/lib/overview.ts`): the database damaged, problems to handle, check groups
  behind or not prepared, runs waiting for an approval, runs failed today,
  hosts lacking security updates, notifications not delivered; else
  "Nothing asks for you now.". A host that cannot be reached asks nothing,
  unless its reachability check says `down_is_problem`: then it is a
  problem to handle.
- A row of figures, each leading to its list, its definition behind an
  icon: hosts, open problems in their parts (red only when some are to
  handle), successful runs and how many failed, the queue, security
  updates.
- "Right now": the checks by state as a ring, those of hosts that cannot
  be reached a grey slice, "N checks on M hosts" above it and, when one
  state is all of it, a sentence above the ring of one colour ("All OK"
  with the success icon; "All on hosts that cannot be reached: expected,
  no problem."), so that the card is not empty when all is well (4
  December), the open problems
  under it; what is coming up; what the hosts are; "Switched on", a row
  per `reachability` check by name (its inventory, and group when not
  all, under it): a bar of its hosts in parts, green on, off grey (red
  for a check that says `down_is_problem`; off is `critical` and
  `unreachable` together, its link both states), light
  grey not known or never checked, striped paused, "18 of 25 on" beside
  it, and under it each part as a link to the check's hosts in that state,
  with the age of the oldest result. Off asks nothing in "To do" by itself:
  a server down is there as a problem to handle. The bar is drawn
  without the charts' library, so it shows before their chunk loads, and
  is hidden from a screen reader, which reads the parts. With no
  `reachability` check, a line says what the card needs, with a link to
  the checks.
- "In the last" with the toggle of the window (7, 14, 30 days) beside it,
  the only cards it counts in: runs by day as stacked bars with durations
  and latest failures; problems and recoveries by day with the time to
  recover; what fails most (a template: failed in so many of its runs; a
  host: in so many of the runs that reached it).
- One card: the user's access, the version, the installation checks
  (`selfcheck`) and whether the controller keeps up.

Colours are those of states and outcomes elsewhere (PatternFly status
tokens); each chart has a table for screen readers beside it. Chart text
(axes, legends, the ring's total) is drawn in the page's text colours
(`chartText.tsx`, shared with a host's charts): the charts' own theme draws
a grey the dark theme hides. The charts (`OverviewCharts.tsx`) are in the
chunk of a host's (`charts.tsx`, [Time series](time-series.md)): figures
and lists show before it loads. How the answer becomes figures:
`src/lib/overview.ts`, tested apart from the page.

At a terminal, `fleet overview get` prints the same answer.
