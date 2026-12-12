# The interface: language and accessibility

The page is in English or Italian, as the Cockpit session is (the
`CockpitLang` cookie, then the shell's language, then the browser's).
Every string goes through `t()`; the backend's messages and what nodes
write in a check's summary stay in English, as at the terminal.

PatternFly falls back on English of its own: labels only a screen reader
says (an alert's kind, a close button, a spinner's value, a row's menu, an
expandable row's toggle), tooltips, an upload's buttons.
`src/components/pf.tsx` wraps those with translated text, and pages import
them from there, never from PatternFly: `Alert`, `AlertActionCloseButton`,
`Button`, `ClipboardCopy`, `FileUpload`, `Modal`, `NumberInput`,
`Pagination`, `Popover`, `SearchInput`, `Spinner`, `Tabs`, `TabPanel`,
`ActionsColumn`, `KebabMenu` (a page's actions used seldom), and `ExpandCell` for the cell that opens a row (`Td`'s own
`expand` takes no label). The wrappers also mend what an audit found:

- a modal's close button is drawn by the wrapper (PatternFly's has no
  label of ours); Escape still closes it;
- `Tabs` takes a `panelId`, and content drawn apart goes in a `TabPanel`
  of that id, which the tabs' `aria-controls` point to;
- an alert's title is a paragraph, not a heading: an alert sits at any
  depth, and a fixed level broke the order of headings;
- a `NumberInput` given an `id` puts it on the field, where its
  `FormGroup`'s label reaches it, with no name of its own over that label;
- a `FormGroup` around something that is not a field (a code editor, a
  workflow step's links, an upload) is `role="group"`, so its label names
  the group.

**Sections.** Cockpit's menu has no levels: a package adds flat entries,
each an HTML file in a frame of its own (bundle and session loaded again
for each). So the page is one entry and orders its sections itself: a row
of tabs for six groups and, under a group of more than one section, a row
of subtabs (`GROUPS` in `src/lib/sections.ts`). The URL names the section
alone (`#/runs`), so links do not depend on the grouping; a group of one
section is keyed by it, so its tab names the content's panel. A section a
role cannot see leaves its group, and an empty group goes. The groups:
Overview; Nodes (checks, assets, hosts, host keys, network); Automation
(templates, workflows, schedules, runs); Resources (projects, inventories,
store, documents, variables, credentials); Administration (system,
notifications, audit); Assistant. Audit and Network need their command
(`audit.list`, `netscan.result`: administrators); the Assistant shows when
`config.toml` names an agent, and to administrators always, who find there
how to set one up. An approver with no role sees only what waits for
approval (`src/app.tsx`). The manifest's
keywords lead from Cockpit's search to a section: a `goto` without a
leading slash is the page's hash (`"goto": "runs"` opens `/fleet#runs`).
The shell translates a package's keywords only with a `po.manifest` of
Cockpit's kind, so the Italian words are listed among the English ones.

**Runs started and opened.** Launching a template, a workflow, a schedule,
an ad-hoc command, a sync or an upload does not open the run: the page
stays, and a notice in a corner (`StartedRuns` in `common.tsx`) links to
it for a few seconds; one waiting for an approval is said to wait. A
workflow's Launch and a schedule's "Run now" always ask first (the
workflow's dialog with its steps in sight): either starts a chain of runs.
A link to a run (`openRun`), a host (`openHost`) or a check (`openCheck`)
carries the page it came from, with its options (the filters, the page
of the list, Assets' tab and package searched for:
`#/hosts/ID?from=assets%3Finventory%3Di1%26page%3D2`), which the page
offers as "Back" to it as it was left; `originLocation` takes only a known
section, since the URL can be typed, and the page it leads to checks the
options as any typed. The origin's own `from` goes along, so Back goes
back twice (Assets, a host, a run of it), but not the one under it, and
past 2000 characters only the path: the address does not grow with each
page opened. A link from the page's own list carries none unless it is
filtered: "All runs", "All hosts" or "All checks" is there anyway.

**Ways out apart from actions.** A detail page (a run, a host, a check, a
project's or an inventory's files) has its ways out as links above the
title (`PageNav` in `common.tsx`), the first with an arrow, and only
actions in the header on the right, so "Back" never sits beside "Cancel
run". Actions that cannot be taken back ask first (canceling a run, a
download or a copy, ending a host key's trust), closed with "Keep running"
rather than "Cancel"; a button that only leaves is not among a dialog's
actions either. The long forms (a template, a workflow, a schedule, a
check, a rule, a channel, a credential, a set of variables) ask before
closing once typed into (`guardClose` of `FormModal`); any form's error is
brought into sight. A credential's secret already set is never shown:
left empty it is kept, "Remove it" deletes it on saving (`fleet-secret
delete`), so a machine credential can go from a key to a password without
being made again. Every field of a secret is `SecretInput` (`common.tsx`):
its button with an eye shows only what is typed there. A refresh that fails leaves what was loaded in sight
under a warning with "Try again" (`StaleAlert` in `common.tsx`, on lists
through `ListState` and on the pages of a run, a host, a check and a
workflow's progress); only what never loaded gives way to the error.

**Long lists.** Checks, job templates, workflows, host keys and the hosts
of Hosts and Assets are filtered and grouped (checks, templates and
workflows also sorted) in the browser, from what their `list` command
returns: none is paged by the backend, and at the sizes measured
(hundreds of each) asking it again for each filter is not worth it.
Shared pieces: `src/lib/listview.ts` (groups, pages, the stored view read
back defensively) and `src/components/ListView.tsx` (the bar of filters,
filters in use as removable labels, the choice of grouping with a button
that opens or closes every group, a group's head row, the pages, nothing
matching).

**Pages.** Every table with a row per host is drawn a page at a time, as
the files are: Host keys, Hosts, Assets (`pageGroups`, `usePaging`,
`ListPagination`), a check's hosts, a run's and a cycle's result per host,
a scan's and a probe's hosts, the packages found and a host's packages,
services, updates and changes, the hosts of an inventory opened in
Inventories, the lists of Resources, schedules and rules of notifications
(`usePaged`). 50 rows by default (right in the field, 11 December), up to 500,
kept per list and user; a row is an item of an open group or a closed
group, so a group split between pages leads both with its whole count;
any change of filters, view or grouping goes back to the first page. The
lists whose rows open a host (Assets' hosts and packages found, Hosts, a
check's hosts) keep their page in the address (`?page=`, replaced rather
than added to the history), so Back from the host finds it. In
Host keys and a scan's hosts the head selects the page, then a link every
host that matches (`SelectAllMatching`); the selection outlives a change
of page. Lists in time (runs, audit, notifications) are paged by the
backend instead ("Show older").

The user's choices, the order and
the groups opened or closed by hand are kept in `localStorage` under
`cockpit-fleet.NAME.USER` (`useStoredState` in `lib/hooks.ts`), so they
outlive a change of tab and a reload; a link carries none of them, and a
stored value not understood falls back to the default. PatternFly's
toolbar filters are not used: their labels ("Show Filters", "Close …")
cannot be translated.

- Hosts (its three views), Assets and Runs share a bar of filters
  (`FilterBar` of `ListView.tsx`, logic in `src/lib/filters.ts`): a text
  (not for Runs), then a menu for each facet, its choices ticked, several
  at once, each with how many items it would leave given the other
  facets (`facetCounts`; none for Runs, filtered on the backend), and,
  under the bar, what is chosen as labels under the menu's name, each
  removed on its own, with "Shown: x of N". The facets are in the address
  (a facet chosen twice is its key repeated, as Cockpit's location does),
  not in the browser: a link of the Overview and a choice made on the
  page are the same thing, and Back undoes one.
  - Hosts (`hostFacets`, `problemFacets` of `src/lib/hosts.ts`):
    inventory, reachability (reachable, not, not verified yet), the worst
    state of a host's checks (those of a host that cannot be reached apart:
    not run), group, system, whether a check that is on looks after it
    (also in the grid); the problems by the state they count as (hard
    once confirmed), how they are in hand (to handle, acknowledged, in
    maintenance, checks paused), confirmed or not, check; the grid by
    check, its columns too. A view keeps the facets it has. The grid is of
    one inventory: with several and none chosen it asks for one (a button
    each, with its hosts and checks) and loads the problems alone; the
    inventories have checks of their own, so a grid of all would be mostly
    empty columns, and every state of the fleet thousands. The counters
    above are `state.list`'s, by hard state with the checks of hosts that
    cannot be reached apart (`hard_counts` of `checks.py`, the Overview's
    ring); one of problems lists the open problems of its state
    (`?state=warning&confirmed=yes`).
  - Assets (`assetFacets` of `src/lib/cmdb.ts`): inventory, system,
    updates (security ones, others only, none, not collected; `any` of a
    link is the first two), compliance (compliant, drifted, no check),
    data collected or not, a check that is on or not. What is exported is
    what is shown.
  - The inventory stays a parameter of `host.list`, `state.list` and
    `cmdb.list`, one at a time, so a large fleet's grid loads only one
    inventory's states. Text and grouping by inventory (the default, open
    at first, offered only with more than one inventory) stay in the
    browser; a host of two inventories is a row of each (`GroupedRows`).
- The lists of Resources (projects, inventories, sets of variables,
  credentials; `src/lib/resources.ts`) are short, so their bar has a text
  and two or three facets, with no grouping: `useListFilters` of
  `ListView.tsx` keeps the facets in the address of the section (a choice
  is a link, Back undoes it) and the text in the browser. The text finds
  every word in what a row shows or names: a project by name, URL,
  directory, reference or the revision shown; an inventory by name,
  source or its project's name; a set by name, description, the names of
  its variables and secrets (never their values) and what takes it; a
  credential by name, user, vault ID and what uses it. Facets: a project's
  source and state (update failed, update available, collections not
  installed, starter, or nothing to report; several at once); an
  inventory's source, state (read, not readable, not read yet, starter)
  and project (offered when one is of a project); a set's use and secrets
  (some, one not set, none); a credential's type and use. The hosts of an
  inventory opened in its row are filtered by name, address or group from
  ten of them up, with the text kept in the row alone.
- Schedules and the rules of notifications are filtered as those of
  Resources (`useListFilters`), the facets in the address. Schedules
  (`scheduleFacets` of `src/lib/schedule.ts`): by text (name, what it
  launches, inventory, calendar, time zone, limit), what it launches (a
  template or a workflow), inventory (or none chosen), on or off, and its
  last time (its run's outcome as the templates', not launched: an error,
  skipped or missed; never). Rules (`ruleFacets` of `src/lib/notify.ts`):
  by text (name, channel, events and scope as the row names them),
  channel, event, on or off; the channels, few, are not filtered. Two
  lists of one section keep their text apart (`useListFilters`' NAME) and
  a choice in one leaves the other's options of the address as they are.
- The notifications sent are a list in time, filtered by the backend
  (`notification.list`): one channel and one state, as `outbox_channel`
  and `outbox_state` in the address (apart from the rules' `channel`), no
  text, no count of all that match; 50 at first, 50 more at each "Show
  older notifications", up to the 500 the backend gives at once.
- Runs are paged by the backend, so their facets are parameters of
  `run.list` (type, status or a group of them, `since`, template,
  inventory, a host they failed on: one value each, `runSelection` of
  `src/lib/runs.ts`; template and inventory over the indexes
  `runs_template` and `runs_inventory`, schema 47), and the list says how
  many runs they select (`total`).
- Job templates are grouped by project (the default: the action first,
  and a template allowed on several inventories is one row), inventory,
  last run's outcome or not at all, every group open at first; filtered by text
  (name, playbook, project, inventory, tags), project, inventory, a feature
  (an approval, questions, scheduled or not, from `schedule.list`) and the
  last run's outcome (failed or error; successful with warnings; under
  way, waiting for approval included; canceled, rejected or expired;
  successful; never launched);
  under an inventory, or filtered on one, the outcome of the last run there
  ([Inventories](inventories.md)); filtered on an inventory, its group
  alone, though a template is under each it allows. A row of no one
  inventory (by project, outcome or none, not filtered on one) shows the
  last run on any and, for a template allowed on several, a mark for each
  (`InventoryOutcomes`: the default first, the others by name; past
  twelve, `pickOutcomes` keeps the failed, with warnings and under way
  first, so that a failure late by name still shows, and the rest is a
  count by outcome opening a popover of every inventory), the inventory
  and outcome in its tooltip, a mark with a run opening it. Every mark,
  a button or not, the same box: PatternFly gives a button a minimum
  width and padding, which spaced the marks unevenly. The launch form names in its title the inventory
  chosen, the default at first, so that two clicks do not launch it
  unseen. `template.list` gives each template its
  `last_run` (any run with its `template_id`, a workflow's step too) and
  its last on each inventory, in one query over the index `runs_template`
  (schema 19); it does not reconcile runs as `run.list` does, so a run
  whose unit died unseen shows as running until a page of runs is opened.
- Workflows likewise: grouped by project (the default; a workflow with
  none under those of its steps), inventory ("Each step's own inventory"
  for one launched without choosing), last run or not at all, a row of no
  one inventory marking the last run on each it may run on, each step's
  own last; filtered by text (name, description, steps, their templates,
  project, inventory), project, inventory, a feature (an approval at a
  step or its template, an inventory chosen at launch, scheduled or not)
  and outcome (`src/lib/workflow.ts`); filtered on an inventory or a
  project and grouped by it, its group alone; "Launch" under an
  inventory, or filtered on one, opens the launch form on it. The steps
  column lays them in the columns of
  `layers()` (`StepColumns`): an `<ol>`, an arrow between columns as CSS
  content with empty alternative text, the steps of one column framed
  (they may start together, or be alternatives), a step reached only on
  failure or only by "always" marked, one that waits for a person with the
  kind of approval in its tooltip; the launch form the same, and its
  inventories by name; the form previews the graph ([Workflows](workflows.md)),
  these columns where it does not fit.
- A closed group's rows are hidden (`Tr isHidden`), not expandable rows:
  on a narrow screen PatternFly stacks a row's cells beside their labels,
  which an expandable row would lose. A stacked cell is a grid, so a cell
  of several parts (a name and its labels) wraps them in one block, and a
  row's buttons share one action cell.
- Checks: [Checks](checks.md), "The interface".
- A row is highlighted under the pointer and while one of its controls has
  the focus (`app.scss`, the token of PatternFly's clickable rows, as
  Cockpit's lists), so on a wide screen the actions at its end stay tied
  to its name. Not highlighted: tables of details (`borders={false}`), the
  row holding the expanded details of the one above, selected and
  clickable rows (PatternFly styles them), a group's head (`fleet-group-row`
  of `GroupRow`).

**Times.** What is read for how fresh it is says how long ago or in how
long (`When` in `common.tsx`, `formatRelative` in `src/lib/format.ts`,
`Intl.RelativeTimeFormat`: "3 min fa", "tra 2 h"), the date in a tooltip,
or in the title within a link: when a check ran and is due, a host was
last seen, a run started, a schedule is next, a template's or workflow's
last run, the last cycle; an Overview problem says for how long
(`formatAge`). Histories (changes of state, of hardware, approvals) keep
the date. Past a month a relative time is the date. It is reckoned with
the browser's clock and rendered again at each poll.

**A run's outcome.** Under the title of a run's page, a line tells the
outcome from `stats` (`recapSummary` in `src/lib/runs.ts`): each host
once, by the worst of what it did (unreachable, failed, changed, ok), the
hosts that went wrong by name (five, then how many more); the table of
every host's counters stays above the output. A host that neither failed
nor was unreachable but had a failure taken by a rescue block, or by
`ignore_errors`, is also named, in yellow ("rescued", "with errors
ignored"), and comes in the table right after those that failed: a
playbook that carries on without a broken host passes, and the run would
otherwise look as if every host had done everything. Its status then says
"With warnings" ([Runs with warnings](warnings.md)).

**Pages that follow changes.** Nothing tells a page that something
changed: it asks again with `usePolling` (`src/lib/hooks.ts`), which waits
for one answer before the next, asks nothing while the browser's tab is
hidden (`visibilitychange`), and asks once as soon as it is shown again.

| Page | Every |
|---|---|
| Hosts, a host, a check | 15 s (a check 3 s while a cycle holds it) |
| Overview, System, Checks | 30 s (Checks 5 s while a cycle holds a check, so a cycle the tick queues shows at most 30 s late) |
| Pending approvals above Runs | 5 s, always (in the Assistant, while its conversation has runs) |
| The output of a run beside the chat | 1.5 s, only while the panel is open and the run not over |
| Runs, a run, Templates, Workflows, Schedules, Notifications, Network, a syntax check in Files; Projects and Inventories after a change | 1–3 s, only while something shown is not over |
| The files of a project or inventory | 10 s, not under a dialog (open files read again when the revision is another) |
| Store | 10 s, not under a dialog, `store.list` with `since` (a short answer when nothing changed) |
| Documents | not at all: "Refresh" beside the filter (the Store has it too) |

Why polling and not systemd's signals on D-Bus: `decisions.md`, "Pages
that follow changes".

**Choosing one of many.** Where a form chooses a job template (a
workflow's step, a schedule, a rule of notifications), a workflow, or a
rule's target, the choice is a `SearchSelect`
(`src/components/SearchSelect.tsx`) rather than `<select>`, which can only
jump to an initial: typing narrows the list to options containing every
word typed, in any order, ignoring case and accents, in the label, the
line under it or its group's label (`src/lib/search.ts`), so `south wu`
finds the update templates of the inventory `site_south`. Job templates
are grouped by project in schedules and rules of notifications, with the
default inventory and playbook under each, and by default inventory
among a workflow's steps (those of its project), with project and
playbook under each. Only an
option of the list is taken: leaving the field (Escape, a click
elsewhere) puts back the one chosen, so the form still sends an id the
backend checks. Escape closes the list, not the dialog around it, and
Enter chooses rather than submits, as in `PathInput`. Short fixed lists
(verbosity, modes, conditions) stay `<select>`.

**Accessibility.** The frame's `<html lang>` is kept to the page's
language (`src/index.tsx`), not the "en" of `index.html`, so a screen
reader reads Italian as Italian. The code editor's placeholder uses the
theme's subtle text colour: its own grey fell short of 4.5:1. Lighthouse
and a scan of the DOM are how it is checked
([acceptance.md](acceptance.md)); neither judges the charts' text (an SVG)
nor the focus order beyond what PatternFly gives.
