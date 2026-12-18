# Known limits

What is left as it is, by area; none of it blocks the use of a controller.
What is protected and what is not: [security.md](security.md); the
decisions behind these limits:
[decisions.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/decisions.md).

## Runs

A failed run leaves its unit failed, so the system is `degraded` until
`reset-failed` (`CollectMode=inactive-or-failed` untried); Cockpit's admin
access without a group is audited as `root`; integration tests not in CI
([tests.md](architecture/tests.md), "CI"); a run reaches the controller's
loopback and abstract Unix sockets, and may listen there for another (no
`PrivateNetwork`: runs need the network;
[security-model.md](architecture/security-model.md)); the table of a run's
tasks counts a failure that a rescue took or `ignore_errors` let pass as
failed (the outcome line and the table of hosts tell them apart).

## Database

A write waits for another, and every opening for a checkpoint, up to 30 s:
on a disk a run keeps busy (an image built there) pages are slow, and fail
beyond that ("database is locked").

## Projects

A git token over https untried on a real private repository; with
`ansible-win_edulab`, whether the key or the inventory's password logged in
not looked at; the uploaded archive is not kept, no progress bar; Galaxy
public sources only, roles of the requirements file not installed, no job
timeout; one vault credential per inventory; inventory plugins get no
credential; the address shown for a host is its own `ansible_host`, not one
its groups set (the listing is `--export`ed); a file inventory of another
project gets the job's project's collections only.
A repository reached over ssh is not linked to its web page; whether an
update is available is known only as of the last check (`[projects]
check_updates_hours`, or "Check for updates"), and a check that fails is
tried again only then.

## Editor

Open files and unsaved changes survive another tab of Fleet, not a reload of
the browser's tab (asked first); a file changed elsewhere is seen within 10
s and never merged by lines with a text not saved (one of the two is
chosen), in a project with no revision (a directory) only when the page is
shown again; the assistant reads what is saved, not a text in the editor; no
search in file contents; syntax check of a playbook without vault password,
of an inventory on save or on request only (a file of its tree that is no
source is not checked), listed among runs; completion and module help know
only the controller's modules, no sub-parameters.

## Store

- Read by every run, no part kept for some projects only, so no place for
  keys a role keeps on the controller between runs (Veyon's in
  `ansible-win_edulab`). A write in place through a link, or a change of
  mode (`get_url` with `mode`), reaches the store's file during the run,
  not at its end. No versions of a file (a replaced one is gone); the
  listing stops at 20 000 entries. A run that waits more than 30 s for
  the store (a long intake) starts without it, `fleet_store` undefined,
  and says so in its output.
- Downloads from URLs: no credentials; one that ended short is resumed
  only with a strong ETag or a Last-Modified, and for a week; a source is
  checked at most daily, by the tick, at no set time, and a server with
  no validator sends the whole file each time (the digest says whether it
  changed); each download is given the room left when queued, so
  downloads queued together may each take it, and the free disk with it
  (`[store] max_gb` is checked again at intake).
- Downloads to the browser: one that fails half way leaves a short file
  (compare the digest shown); an archive of many entries is bounded by
  the length of its link (hundreds go through their folder), and one
  whose file shrinks meanwhile ends short. An upload of 1.5 GiB dropped
  on the page once failed at once, not reproduced (the page now says
  why).
- Uploads, here and in Documents, stop when the browser's tab is closed
  or reloaded or the session ends (the tab asks first): the file is on
  the person's computer, and only that page can read it.
- Copies share blocks only on XFS and Btrfs, and count their whole size
  against `[store] max_gb` there too; a copy made by a job is of the
  files as they were when asked.
- SFTP: version 3 only; a file is replaced whole, never written in place
  (an editor saving in place through `sshfs` is refused); `[store]
  max_gb` is checked when a file is closed, the free disk every 256 MiB
  written; a file written has no digest until the tick; a `.filepart`
  closed and not renamed waits a week, seen by its writer only; links are
  neither listed nor made; WinSCP replaces a file by deleting it and
  renaming the new one, so for a moment the store has none there; through
  `sshfs` a file reaches the store a moment after the copy returns.

## Documents

The page does not follow changes made elsewhere ("Refresh"); only texts (`.md`) have a history; an attachment replaced or deleted is
gone. No drafts: an agent's write is a commit like a person's, restored from
the history if unwanted. Markdown is a subset of GitHub's, not CommonMark to
the letter; no HTML, no images from outside the documents, 4 MB each and 16
MB a document at most. A text is at most 1 MiB; an attachment's upload is
not resumed. A text being edited asks before a reload, its own links and
Cancel, not before Fleet's tabs, which lose it. Search reads every text at
each call (no index); the listing stops at 20 000 entries. PDF only through
the browser's printing. Two people editing one text: the second save is
refused, its changes carried over by hand.

## Ad-hoc

Arguments as one line in the page, stored in clear.

## Sets of variables

A secret variable is an extra variable, one value for every host of a run (a
value per group needs a name per group); its value is not in the inventory's
tree, so a clone used at a terminal lacks it; no "verify" field; the file of
a secret variable taken out of a set by a client other than the page or
`fleet` stays in `/etc/cockpit-fleet/secrets` (`fleet-secret delete` removes
it).

## Agents

`tools/list` while disabled audits a denial; `run.result` holds a process up
to 50 s; 219 of 534 parameters have no description (205 of 442 of the
tools); in the profile diagnostic, `setup` with `fact_path` runs that
directory's `*.fact` programs on the node; a draft is taken file by file (a
file changed in main too is a conflict, settled by hand), is not brought up
to date with main, nor exported; an agent's `inventory.create` and
`inventory.update` change the inventory's row at once (name, path, sets),
only its files wait in the draft, and an agent does not change a managed
inventory's format; accepting a profile's risks is not asked again when
their text changes; an inventory created by an agent, `fleetctl` or `fleet`
is not read until something reads it (the page does), so an agent sees it
with no hosts; `whoami` lists the role's commands, not the profile's; the
page's questions show a tool's description in English; without questions, an
agent cancels any run its role may (`run.cancel`, not only its session's)
and turns schedules off (`schedule.disable`, those of checks too), unasked
and not counted against its limits.

## Skills

A `SKILL.md`'s frontmatter is read for name and description only, not as
YAML; only `.md` and `.txt` files beside it, none in subdirectories; the
index made when a session starts, so a new skill or description waits for
the next (a text is read when asked for); a collection's only
when installed for the project's present requirements; at most 100 skills a
source, 50 files a skill; no page of their own beyond the chat's
instructions.

## Chat

- Plain text; conversations not deletable; model not choosable; one user
  can fill the sessions; a missing login is said only after a first
  message; a message not sent is lost on a reload; for a viewer or an
  operator the tab appears only after a reload once the agent is named
  (an administrator's guide looks again every 5 s); Claude's own `/login`
  is listed among past conversations.
- Attachments: no PDF nor other binary file; a text in another encoding
  (Windows-1252 with accents) is refused; images are reduced by Claude's
  CLI, not by the page, so another agent may refuse a large one; a text
  that begins with `[Fleet attachment]` is shown as one when replayed; not
  at a terminal. A conversation that goes on sends them again at each turn,
  as the rest of it.
- A change of profile restarts the agent (seconds, and the replay of the
  conversation), turns "Without questions" off, and is not offered by
  `fleet assistant` (`--profile` and the agent's own resume).
- A conversation begun before schema 43 has no session of Fleet
  recorded: opened again, its earlier runs are not shown beside it nor
  stopped from it (from the Runs page instead). One open in two pages
  shares its count of launches, which launches made at the same moment
  through both may pass (`autonomy.hold` counts the audit trail outside
  the transaction of the launch).
- "Without questions": in `assisted`, the launches confirmed before it
  was turned on count against its runs; it is lost on a reload; a
  conversation opened again keeps the runs it was given before when
  config.toml's are chosen now (0 sets nothing); the agent
  learns of it only from its instructions and from what the backend
  refuses; no cap of calls, so nothing but a person watching ("Stop
  everything") stops an agent steered by a node.
- Where Claude's program stopped the agent, the page knows it by the words
  it writes, in English: another version, or another agent, may be shown
  again as a message of the person and a call failed.
- The output of the runs beside the chat: the last 20 ended alone; a check cycle that a launch made due is not among them; with none
  running, the one followed is the last ended in the order of launch, not
  of ending; not on a frame narrower than 75rem.
- The web: the page holds it, not the backend (the agent runs as the user);
  a name is resolved again when the agent connects (DNS rebinding), and a
  name that does not resolve on the controller is let through (a proxy);
  redirects within a site are followed by `WebFetch` unseen (not tried
  towards the local network); nothing checks what a search or an address
  carries out; the calls are counted by nothing. Not at a terminal.
- The role `chat_agent`: tried on x86_64 only, versions pinned in the
  role, no script runs it, untried behind a proxy; controllers configured
  before `{allowed_tools}` ask about every call until the role is run
  again; Claude asks whether to trust its directory the first time (it
  says the agent may edit and run files: it may not).
- `fleet assistant` asks with Claude's own questions, whose "don't ask
  again" trusts one tool of any class (adhoc, config and code included)
  for the session, and knows only the tools the profile lets through
  when it starts (a template made later is asked about). It has neither
  "Allow more" nor "Stop everything" (its `fleet-mcp` session is not
  shown at the terminal: cancel its runs one by one), nor "Without
  questions" (it keeps `--permission-mode manual`).
- A check cycle that a launch of `check.run` makes due is not the
  session's, and "Stop everything" leaves it to end. The end of a run is
  told to the agent only while the page is open, not at a terminal, not
  for runs that ended within the answer that launched them, nor for those
  from before a change of profile. It is told from any tab of the plugin,
  in the person's name: without questions, a node whose output asks for
  another launch keeps the agent going with nobody at the page.
- Replayed, a message the person sent right after a notice of the page
  that got no answer is shown as part of the notice; a call the person
  refused is shown as "Interrupted", as one stopped (Claude writes the
  same words for both).

## AlmaLinux

No `ansible-lint`, so no lint ([install.md](install.md)); `selfcheck` leaves
`/var/lib/cockpit-fleet/.ansible`.

## Schedules

The builder knows few shapes; no end date or window; runs not filterable by
schedule; a calendar read error leaves no next time; a missed or failed
launch is not notified by itself.

## Notifications

One message per run, plain text; mail never via proxy; channels tried in
sequence (a dead one delays the rest ≥ 15 s); a refused test retried 24 h;
the default webhook body has no title; `fleet channel update` wants the name
again; the steps of a scheduled workflow carry no schedule, so a rule scoped
to a schedule hears of the workflow run only. The channels are not filtered; the
notifications sent are filtered by one channel and one state, not by text
nor by rule, and the page shows at most the newest 500 that match.

## Checks

Host facts only from cycles; relative times by the browser's clock (a skewed
one says "in 2 min" for what is due); a stale result is not counted on the
Overview nor told about; a check's page lists its last 50 cycles (the others
under Runs, by type) and 200 changes of state; what a cycle found host by
host is kept only for cycles ended after the upgrade to phase 22; one
`fleet_result` per host; thresholds per check, not per host; `state.list` is
not paged (the hosts grid asks for every state: 0.38 s at p95 for 5030; many
thousands more will need paging); maintenance windows not exported;
inventories re-read hourly, each a run; `certificates` on a Windows store
lists every expired root it keeps, in one long summary. Checks turned off
(3 December): a pause starts now, not later (a window that pauses the
checks does), and comes back within 90 days; a window that pauses checks
is of one inventory, so a whole site closed takes one per inventory; the
counts of the list of checks still have the hosts a window pauses, marked
only on the pages of hosts; when a pause ends, all its hosts are due at
once. Untried: pages as a viewer, Windows checks from Fedora or AlmaLinux,
multi-shard cycles on real nodes. A host that cannot be reached
(11 December): a problem only where a reachability check with
`down_is_problem` covers it (with none it is expected, silently); two
reachability checks on one host that disagree, the problem wins; the flag
read when shown, so turning it on tells at once about every host down then,
one notification per host and channel.

## Time series and maintenance

Ingest writes outside a transaction (0.12 s for 5000 values, half in one);
aggregates by UTC day; a filter of the audit by object or user scans it,
newest first, until a page is full, up to `[archive] audit_days` of it (a
creation's record names its object by name, not identifier, so it is not
among that object's records); deleting run output, archiving, giving
pages back, the integrity check and backups seen in unit tests, containers
and one Fedora controller, not yet under SELinux on the lab's VMs. An
archive is not read back by the interface: a file downloaded and read with
`zcat | jq`; the archive has no limit of its own and is not counted in the
system's health. A backup holds neither the store, the output of runs nor
the archive, sits on the controller's disk until copied away, and is put
back by `tar` over what is there (files made since stay); its hour is the
controller's, its times in the page the browser's. Nothing restores or
deletes a backup from the interface. A damaged database found by the
quick check is told, not repaired. "Compact" holds writers up to the
database's lock (30 s): on a database of many GB a run ending meanwhile
is taken up by the next tick, and the dialog's time is an estimate (3 s a
GB, measured once).

## Scale

SSH not weighed (3 nodes beside 500 local aliases are too few; connections
kept per group stay unbuilt until a test with tens of SSH nodes asks for
them); beyond ~1000 hosts every 10 minutes, `[checks] max_concurrent = 2`;
run directories levelling off after a day not seen (the 24 hours ended just
before the first deletion).

## Sizing

Per group, whatever checks a shard holds (one task per host, so close
enough); a host's time is the cycle's spread evenly; the fit of memory may
come out flat with few cycles, then all of it counts per fork; up to 1000
hosts it kept the configured shard and forks (half the interval far off), so
lowering them was seen in unit tests only.

## Falling behind

Counted per inventory and group, not per credential or `become` within them;
a group turned off while behind is never told back on time (its row goes
after 30 days); a slow playbook of the user shares the lane of the other
checks and makes them skip too.

## Health

The last day only, no history; three column headers of the cycles cut short
at 1400 px ("Inve…", "Interv…", "Durata, …").

## Overview

No filter by inventory; no history of what is kept as it is now (number of
hosts, updates, compliance), nor fleet-wide metrics; days in the browser's
offset of today, so a day across a change of summer time is an hour off, and
in UTC at a terminal; of how many runs a host that fails most was reached
in is found by its quoted name in the outcome's text, never parsed, which
another key equal to it would fool; a host is named, not linked, since a name may be in
several inventories; changes of state recorded before schema 32 (0.4.0) have
no hard state, so an unknown suppressed because the host was unreachable
counts as a problem, recovered only when the host is reached again: until
then "Problems and recoveries" can show problems with no recovery while none
is open (gone within 30 days of the upgrade). "To do" links the problems
to handle to the list of all open problems, there in their parts, not
filtered to those alone.

## Bar of filters

Runs' menus have no counts (paged by the backend, one value per facet);
Checks keep their own filters; one inventory at a time (a parameter of the
backend); the text of a list is kept in the browser, not in the address.

## Charts

Per check on a host's page and per host on a check's page, and the
Overview's; no zoom, no chosen dates, no thresholds drawn.

## Interface

From the audit of 25 October: A check's summary written by a node is English ("accounts 2 (warning 2)"),
as are the backend's messages; the counts of states on the hosts page are
headings; pages as a viewer or an operator, and the chat, not in that audit;
the header "Which check" of the tables of states cut short at 1440 px beside
Cockpit's menu; with a few hours of values a chart of a day is mostly empty.
A long form (`guardClose`) knows it was typed into, not that it changed: a
choice in a menu drawn outside it, or text typed and erased, does not count.
A run's notice says "waiting for an approval", not that it waits in series:
every run starts queued. Review of 3 December: a git project created whose
first sync fails to be queued keeps its dialog open, and saving again says
the name is taken (the project exists: close and sync it from the list);
"Attempts" and "Meanwhile, every" of a check, emptied, reach the backend,
whose refusal is the only message; pages that take `Button` from
PatternFly rather than `pf.tsx` have its spinner announced in English
("Loading...").
The checkbox of a row of a scan's hosts is labelled by PatternFly in
English ("Select row 3").

## CMDB

Zypper never had an update to find; dnf without `become` refetches metadata
into the account's cache; a security-update notification end to end not
seen.

## Network scans

IPv4 only; MAC addresses only of the controller's own segment, or given over
NetBIOS by a host beyond a router; a neighbour the kernel still holds as
stale 9 s after the sweep is shown as seen; a host beyond a router that
answers nothing is not found; the same ports for every scan (`[network]
scan_ports`); hosts appear only when a scan ends; an agent's scan is asked
about by the page or the agent's program, not held for an approval; ICMP
needs `net.ipv4.ping_group_range` to include the service account's group,
which the package does not set. `mac_address` is written only into
inventories written in Fleet, never a project's; one set in the inventory's
main file or in `group_vars` is not looked for (the one in `host_vars` wins
over them); `fleet_mac.yaml` is read before the other files of
`host_vars/HOST/`, so one of them setting `mac_address` wins; a host's file
is moved into `host_vars/HOST/`, which a person editing it may not expect. A
probe of an inventory holds `fleetctl` for some seconds and is in the
journal, not the audit log; it takes a name's first IPv4 address; the CMDB
is as last collected. What `net_probe` finds on a node stays in its run's
events, not among the hosts of scans, nor turned into an inventory; it has
no NetBIOS names.

## Approvals

One approver suffices (no quorum); an approval is notified to channels, not
to the approvers by name; a pending run shows its launch time as "Started".

## Workflows

The launch takes no answers of its own, nor does a schedule of one; its
forks, verbosity and limit are for every step but those with forks or
verbosity of their own, which a launch does not change, and tags are not
among them; an export with a step's forks or verbosity is refused by a
version before them (an unknown key of a step); a step's forks are checked
against `[runs] max_forks` when saved, not again if it is lowered later
(as the workflow's); a schedule's limit left empty is the workflow's, so a schedule
cannot drop the workflow's limit (a launch can);
a workflow with an approval at a step is never scheduled; its graph with
arrows is drawn where it fits, on a run's page and in the form (five
layers in either, on a frame of 1600 pixels); else, and in the chat's
panel, the steps are listed in layers or columns, how each is reached
written under it; the list of workflows and the launch dialog show columns;
the graph is not edited by dragging (the form edits it), and the arrows
into one step meet at one point, their heads over each other; `set_stats` per host is not passed on, nor
anything from a step that did not end well, even to the step its failure
link leads to; what a step passed on is kept in clear and masked only for
known secrets; the steps a workflow starts are not in the audit (its launch,
cancel and resume are); its commands are tools of fleet-mcp like any other
(deciding an approval is not); no rule scope for a workflow; an approval at
a step is seen on the Runs page, not the workflow's. A workflow's variables
are for all its steps, not one (a step has its survey's answers); the form
of a template shows what a run of it gets without them, the workflow's form
shows no merged view per step. In the form, the fields of a folded step
are not rendered, so the browser's search (Ctrl+F) does not find them.
A workflow run holds its projects as they were when it started, not its
inventories (a managed inventory changed meanwhile reaches its later
steps); a step's output no longer names the paths of a local project the
service account could not read (the copy at the start left them out, told
nowhere a person looks); the copies take the space of each project once
per workflow run under way. Steps of a resume run at the revision of the
resume, those it carries at theirs: told on the run's page.

## Terminal

Survey choices not pickable or completed; lists of ids (`--inventory-ids`,
`--vault-credential-ids`) take ids, not names; pushed commits keep the
clone's authors (who pushed is audited).

Extracted files: a file deleted from the project, or a directory extracted
whole that gains files later, is said (`gone from the project`) or not
seen: `extracted` follows the files that were extracted, not new ones
(extract the directory again). "Extract" in the page spawns `fleet` as the
Cockpit user, so an administrator of the machine who is in no role group
and reaches Fleet through administrative access gets fleet's refusal, not a
copy in root's home. Seen with the package installed (5 December); the
page's dialog has no scenario of `test/browser/` yet.

## Security

From the review of 24 October: a run directory swapped for a link between `fleet-unit`'s check and the
start binds another directory (needs the account itself); the backend shares
the runs' uid, so anything of a run it followed would reach their
credentials through `/proc/PID/root` (a run's files are read without
following links); webhook bodies carry what nodes said unescaped (Slack and
Discord markup, mentions); `http://` allowed for channels with a secret;
webhook URLs, template `extra_vars` and a set's plain variables visible to
viewers (none is for secrets); an administrator who writes a template or an
ad-hoc command can have a run print or send elsewhere a secret it takes
(masking the output is a net); the account can also replace
`runs/<id>/scratch/remote_tmp` with a link before the start, with no race,
and the unit binds what it leads to; `config.export` and `inventory.get` by an
administrator not audited; an operator can fill the 500 waiting secret
answers for an hour; `fleet` shows run output with its colours raw (escape
sequences of nodes); unpack jobs have no time limit.

From the review of 1 November: `fleetctl` without `SUDO_UID` is an administrator and a playbook can run it
(gaining nothing while the database is hidden by the tmpfs);
`ct-lifecycle.sh` picks a package with `ls`. The readable `[projects]
local_roots` and the journal's forgeable records:
[security.md](security.md).

From the review of 3 December: `netscan.probe` (operator) and `hostkey.scan` (administrator) are of the
class "read" for agents, though they send packets: an agent in a profile
that reads only may probe up to 256 hosts or connect to any `host:port`.
An approval that expires (at the tick, or sooner when `approval.list` is
read, by a viewer too) is recorded as decided by "system" in its row only,
with no record in the audit trail.

## Validation

From the negative tests of 25 October: a value typed in clear for a secret is masked in the audit wherever it
appears, so a short one masks other text of that record too; the fuzzer
gives one hostile value at a time, never two together; `chat.start`,
`state.ack`, `workflow.resume` and the deletes of things in use stop before
most of their checks in it.
