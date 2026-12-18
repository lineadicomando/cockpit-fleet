# The page of the chat

What "Assistant" shows and does around a conversation: the runs the agent
launched, conversations, attachments, the help asked from other pages. The
agent, its session, permissions and "Without questions":
[The chat](chat.md).

**Layout.** As agents' chats have it, what acts on the message is in its
box, under the text: attach (an icon), the profile (a menu that opens
"Change the profile"), "Without questions", and send, or stop while the
agent answers (icons with a tooltip, `aria-label` their name; send stays
focusable when it cannot be used, so that its tooltip is read). The
header keeps what chooses the conversation (earlier ones, a new one), the
toggle of the output beside it, on that side, and a menu (⋮) with what is
used seldom: the instructions the agent was given, in a dialog, and
ending the session, which goes back to the start of the page with the
conversation kept (an agent that ends by itself leaves the conversation in
sight, where it stopped). The conversation takes the rest of the height.

**What the agent launched.** The page draws the session of `fleet-mcp` for
each conversation (`drawSession` in `chat.ts`) when its first message
opens it, adds `--session` to the arguments `_fleet/ready` gave, and once
the agent has named the conversation records the pair with
`chat.conversation` (viewer, audited; table `chat_conversations`, schema
43, by user). Reopened, after a reload or a change of profile too, the
conversation goes on in the session recorded, asked before `session/load`:
its runs, the launches counted and allowed, its draft of an administrator's
files and what "Stop everything" reaches go on with it. The command turns
off acting without asking in a session it finds, which a reload had shown
off while the backend still held it on; `limit()` turns it on again after
it when the person has it on. A conversation from before, or one the call
fails for, has a session drawn, as before. Above the message box `SessionRuns` shows
`chat.session`: the runs not ended, how many, which opens the output
beside the conversation where that is offered (its runs link to their
pages), and elsewhere each run as a link to its page; those waiting for
an approval to decide there (`ChatApprovals`); in the mode
`autonomous` the launches of those allowed and, once spent, "Allow N more"
(`chat.grant_runs`, N = `autonomous_runs`); in any profile, while runs
have not ended, "Stop everything", which asks first, then sends
`session/cancel` and calls `chat.cancel_runs`. Turning the questions off
in `assisted` asks for the runs of each conversation (`autonomous_runs` to
begin with); `Chat` keeps them (`runs`, 0 for config.toml's, which needs
no call) and calls `chat.limit_runs` before `chat.unattended`: at once for
the open conversation, and whenever it draws a session, before
`session/new` or `session/load`; a failure stops the sending, with the
error in the conversation, rather than let the agent go on under another
limit. The calls of `chat.unattended` go one after another
(`writeUnattended`), each a `fleetctl` of its own: an "on" for a session
drawn is written only if the page still has the questions off when its
turn comes, so turning them on while a conversation opens is not undone.
The backend side: [Agents](agents.md), "The person beside an agent
acting without asking".

**The output beside the conversation** (`ChatRunPanel.tsx`). "Output of the
runs", in the header, opens an inline drawer of PatternFly with the output
of one run of `chat.session`: the newest running, else the newest ended,
else the newest queued or awaiting approval, until another is chosen
(`runFollowed` in `runs.ts`; each list of the answer is in the order of
launch). A run the assistant queued behind another is not shown before it
starts. `useRunOutput` (`lib/run-output.ts`), shared with
the page of a run, reads `run.log` alone every 1.5 s while the run goes on;
closed, or in a hidden tab, nothing is asked. The panel has no title: the
button, filled while it is open, names it and says its state. A workflow shows its steps
(down where the panel is narrow: [Workflows](workflows.md), "The interface"),
in at most half the panel's height, and below them the output of one: the
step running, else the first that failed, else the last ended
(`stepFollowed` in `workflow.ts`), its name said as it changes
(`aria-live`), until another is chosen by its name, which there shows its
output instead of opening its page ("Follow the workflow" goes back; "Open
the step's run" leaves the chat). The step shown is scrolled into sight.
Open or closed (closed at first) and how wide are kept per user in
`localStorage` (`cockpit-fleet.chat-runs-open.USER`, `-width`). Offered to
who may read the output, where the frame is 75rem wide or more: narrower,
the drawer would squeeze the conversation, or cover it with its message
box. The panel leaves the conversation 34rem, whatever width was kept on a
larger screen. The conversation stays mounted as it opens and closes; the
focus stays where it is, and goes back to the button from its "Close".
PatternFly keeps the first `onResize` it is given, so that must not depend
on state, and calls it for the pointer but not for the arrows, whose width
is read when the key is released.

**Telling the agent that runs ended.** An agent works only within a turn:
nothing wakes it once it has answered. The page is the observer, with no
process of its own: `Chat` (outside the React tree, so it goes on in the
other tabs) asks `chat.session` (runs not ended, and the last 20 ended)
every `WATCH_MS` (5 s) while the agent answers or runs have not ended. A
run seen not ended while the agent was idle, then ended, is told to it
once idle again, in a prompt of the page (`watch.tell`, in the interface's
language, those ended together in one), shown as "Fleet" and marked by
`NOTICE_MARK` so that a replay shows it the same. Not told: runs that end
within the answer that launched them, and those "Stop everything"
cancels. The base instructions on the page say what the message is and not
to ask the person to report an end.

**Conversations** are the agent's: the page lists them (`session/list`) and
has the agent replay one (`session/load`) after a reload. Where the agent
was stopped within a turn (the page closed or reloaded, "Stop", a question
refused), Claude's program writes a message in the person's name
(`[Request interrupted by user…]`) and ends the call under way as refused;
`applyUpdate` (`acp.ts`) shows the first as the page's line that it was
interrupted, the second as "Interrupted" rather than "Failed", known by
their words (`CLAUDE_INTERRUPTED`, `CLAUDE_REJECTED`). The session lives
outside the React tree, so it goes on across the plugin's tabs; a reload
closes the channel, and `fleet-chat`, the agent and `fleet-mcp` end with
it. A conversation left for another, or for a new one, is closed in the
agent (`session/close`, where it says it can): Claude's agent otherwise
keeps a program of Claude and a `fleet-mcp` for each one opened until
the page goes. Answers are plain text. The conversation scrolls in the height left in
the window (measured: what is above it changes), so the message box stays
in sight. It follows what comes (`useFollowEnd`, as the output of a run
does) until who reads scrolls up, told by a
scroll that goes up and not by the distance from the end, which what comes
changes before the event of the last scroll arrives. What is typed and not
sent is kept by `Chat` (`typed`, outside its state, so a keystroke does not
redraw the conversation): it outlives a visit to another tab and a new
conversation or session, not a reload, and is never in the browser's
storage, shared by the users of a controller.

**Attachments** (`attachments.ts`, `Attachments.tsx`). A message may carry
images and texts, pasted in the message box, dropped anywhere on the page
(elsewhere the browser would open the file and end the session) or chosen;
a clipboard that holds a text too is pasted as a text. They go from the
page to the agent in `session/prompt` after the text, and nowhere else: no
command, no copy on the controller, no audit, as for what is written. An
image is known by its first bytes (PNG, JPEG, GIF, WebP), 5 MB at most, 5
a message, only where the agent declares `promptCapabilities.image`;
Claude's CLI reduces it by itself. A text is UTF-8, or UTF-16 with its
mark, 256 KB a message; of one over 128 KB the end is sent, and the page
and the block say so. It goes as a `text` block that begins with
`[Fleet attachment] NAME`, not as an ACP resource, which the adapter
replays in a form of its own. A replay gives each block back
(`attachmentOf`), an image without its name, as reduced; of an image only
those types are drawn (never SVG, nor one by address), as `data:`, which
Cockpit's policy lets in. What is attached and not sent is kept by `Chat`
as what is typed. The instructions of the page say that attachments are
data. `Connection.feed` searches only the new piece of a line, which an
image makes megabytes long.

**Help with a run.** The page of a run that has ended (not rejected or
expired), or that is running (not queued nor waiting for an approval: the
page says what it waits for), has "Assistance" when an agent is named and
the caller may read its output (`run.log`; a reading of an inventory only
for administrators). Of an ended run it prepares a message asking the
assistant to examine it with `run_result` and `run_log`, find anomalies,
their causes and solutions; of a run running, one that says for how long
it has run and asks whether it is going on or seems stuck (which task holds
it, on which hosts, since when: `run_result` without `wait`, of a workflow
`workflow_progress` first; the end of the output with `run_log`), to look
at those hosts with ad-hoc commands that only read where the profile
allows, and to propose waiting, cancelling or acting on the hosts, never
cancelling. Either in the interface's language; then it goes to the chat.
Nothing is sent by itself: the message is a draft in the session's state
(`Chat.prepare`), which the composer takes and the user edits and sends,
in the open conversation if any. Before a session starts the page says a
message waits and preselects `diagnostic`, when enabled. No command is
added: the tools were there, of class `read`.

**A run that seems stuck: what is to come** (14 December; the first step
built on 18 December). Steps, so that the assistant tells "slow" from
"stuck", and why:

- *Since when, and who has not answered* (built). The callback writes
  `runner_start` (host, `task_uuid`, `ts`) from `v2_runner_on_start`; not
  `host_start`, which `events.ts` and `summarize()` would take for an
  outcome. `run.result` gives each task `started_at` and `pending` (host:
  since; the 50 waiting longest, `pending_count` all), the run
  `last_event_at`, and `now` while it runs; times in seconds since the
  epoch, as the run's own. One more line per host and task in
  `events.jsonl`, about 120 bytes: a fifth of the file, no time measured
  (`measure-events`, 18 December, `history/tests.md`).
- *What runs on the node* (built 18 December). The action
  `lineadicomando.fleet.processes`, read only, chooses by the host's shell
  between `processes` (Linux, from `/proc`) and `win_processes` (CIM over
  SSH), as `net_probe`. One schema: `processes`, a list of `pid`, `ppid`,
  `name`, `user`, `state` (Linux only, else null), `cpu` (percent of one
  CPU over `interval`, 1 s by default), `cpu_seconds`, `memory` (resident
  bytes), `started` (seconds since the epoch) and `command` (cut at 1024
  characters; the callback masks it as any output); `matched`, how many
  matched before `limit` (20, at most 200), first by CPU. Choice: `name`
  (part of the name, any case), `pid` (that process and its descendants),
  `ansible` (the processes of Ansible's tasks on the node and their
  descendants, less the module's own: a shell (`sh -c`) whose line carries Ansible's
  marks `AnsiballZ_`, `BECOME-SUCCESS-` or `sleep 0`, on Windows a
  PowerShell with `-EncodedCommand` under `sshd`); together they narrow.
  Without become another user's command line may be hidden (Windows,
  `hidepid`): then null. Among the modules of `[adhoc]` and of
  `diagnostic` by default; where `[mcp] adhoc_modules` is written by hand,
  the administrator adds it. Command lines are kept (decided 14 December):
  a node's may hold secrets not of Fleet, and they reach the agent's model;
  `docs/security.md` says so.
- *Not behind what it diagnoses* (built 18 December, `jobs.md`). An
  ad-hoc command of a diagnostic module takes a lane of its own (`jobs.lanes`, one place by default), so that
  runs filling `[runs] max_concurrent` do not hold it; config.toml may
  instead send it to the lane of the runs with a higher priority (decided
  14 December: the lane by default, the priority a choice).

**Help with a check.** In the checks of a host, in Problems and among the
hosts of a check, a check whose last result is not ok (soft or confirmed)
has the same button, for anyone when an agent is named. The message names
check and host with their ids and what was found, and asks to read them
with `check_get` and `host_get`, the check cycles of that host
(`run_list` of kind `check`, `run_log` with `match`: only for those who
may read a run's output), and the node with ad-hoc commands that only read
where the profile allows; then to say whether it is a real problem or an
expected change, its cause and solutions. A check's state does not keep the
run of its last result, so the assistant finds the cycle by time. Draft and
suggestion as for a run.

**No login to the model.** The adapter says so (`_auth/status_update`, and
error -32000 to a prompt): the page shows the login command of
`config.toml`, to run once in a terminal, with the same button. The message goes back to
the message box with what was attached, unless the agent answered part of
it or another is being written (`giveBack` in `chat.ts`).
