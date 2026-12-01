# The chat

A page of the interface, "Assistant" in its tabs, where the user talks to an
agent that works through `fleet-mcp`. The page is a client of the Agent
Client Protocol (ACP): JSON-RPC on the stdio of the agent, a process of the
user, on a Cockpit channel. What the administrator sets up and sees:
[docs/chat.md](../chat.md); the backend side (classes, profiles, questions,
autonomy, drafts, skills): [Agents](agents.md).

```
ChatPage ── cockpit.spawn ──▶ fleet-chat NAME        (the user, no privilege)
   │ ACP on stdio               │ sudo -u cockpit-fleet fleetctl chat.start
   │                            ▼
   └──────────────────────▶ the agent ──▶ fleet-mcp ──▶ fleetctl (via, ceiling)
```

**The agent is not ours.** The package neither carries nor downloads it:
Node.js 22 is not in Debian 13 nor in the Enterprise Linux 10 family, and
the adapter brings a `claude` binary that is not ours to redistribute. It
carries the role `lineadicomando.fleet.chat_agent` and a playbook an
administrator runs once as root (what it installs: [docs/chat.md](../chat.md),
"What the playbook does"). Ansible is there already: no program of ours
runs as root for it, no rule in sudoers. A run of Fleet could not do it on
its own controller (the sandbox has no sudo and cannot write `/opt`); with
the controller reached over ssh, the same role works from a project. The
adapter's lockfile, shipped in the role, does not say which C library a
package is for, so the build for musl comes too and is removed.

Naming an agent in `[chat.agents.NAME]` turns the chat on, apart from
`[mcp] enabled`, which it also needs: `fleet-mcp` sends data to nobody, a
chat sends what is said in it to the provider of the model. The role
writes that section only when asked (`chat_agent_configure`), between two
marker lines, never over an agent it did not write; it sets `[mcp]
enabled` only when asked (`chat_agent_enable_mcp`), the one key changed in
place in a file the administrator may have edited; the file is written
only if the backend's parser accepts it.

**Setup.** `whoami` says whether an agent is named (`chat`): the tab is
shown to every role then, to administrators always. `chat.agents` gives an
administrator a `guide`: whether our agent is installed, an agent named
and `[mcp]` enabled, the one line that does what is missing (the role's
flags only for what is not done: `chat_agent_configure` would refuse an
agent named by hand) and the login, each to copy; the page asks again
every 5 s. It installs nothing itself: that would take a third entry
point as root. For a named agent under `/opt/cockpit-fleet-agent` not
installed, `chat.agents` gives the installing command (`setup`). Beside
each command a button opens Cockpit's terminal (`cockpit-system`, as the
user of the page) in the same tab (`cockpit.jump`): an agent not installed
or not logged in loses nothing when the page is left. Elsewhere
(`AtTerminal`, [The terminal](terminal.md)) it opens a new tab, so that
leaving does not end a conversation.

**The page names the agent, it does not start it.** It spawns `fleet-chat
NAME` (`chat_agent.py`), which runs as the user, asks `chat.start` for the
command line (any role; audited), runs it on its own stdio, and waits.
Before the agent says anything it writes one line in the same form:
`_fleet/ready`, with the user's home, the profile, the instructions and
their layers, and `fleet-mcp --profile` as the server to give the agent;
or `_fleet/error` with the backend's refusal. It sets
`ENABLE_CLAUDEAI_MCP_SERVERS=false`, so that a login to claude.ai brings no
connectors of that account into the session.

**The limit on sessions.** `[chat] max_sessions` (2) is for the whole
controller. `chat.start` counts the `fleet-chat` processes in `/proc`, the
asking one included, which is why `fleet-chat` stays around its agent
instead of becoming it; nothing is recorded. It bounds memory (an idle
session about 360 MB) and is no control: a user with a shell can start
the agent by hand.

**What a session is given.** `session/new` and `session/load` carry
`fleet-mcp` as the only MCP server, `_meta.disableBuiltInTools` (no shell,
no files), `settingSources: []` and `strictMcpConfig` among the adapter's
options (none of the user's settings, which could add servers or rules
that allow a call unasked), and instructions added to the agent's own.
The client offers neither files nor a terminal. The session's directory
is the user's home.

**The web** (`web.py`). Where `[chat] web` allows it, `_fleet/ready`
carries `web` and `web_domains`, and the session's options `tools`
(`WebSearch`, and `WebFetch` with `full`), which in the adapter prevail
over `disableBuiltInTools`, kept so that an adapter without them gives no
tool; and `settings.permissions.ask` for the same tools, without which
Claude opens a list of sites of its own (`learn.microsoft.com` among them)
with no question. The request for a permission of such a tool does not name
it: the page knows it by `toolCallId` from the update that came before
(`_meta.claudeCode.toolName`), never from the title. `WebFetch` connects to
loopback and to the local network (only `localhost` and names without a dot
are refused, and http becomes https, so a certificate it does not trust is
all that stops it): the page calls `chat.web` (viewer, audited, not a tool)
before each call let through, with the address as a browser reads it
(`URL.href`), since the agent does and Python would not read
`https://127.0.0.1\@example.com/` the same way. `chat.web` refuses what
`[chat] web` does not allow, a host that is not a name, and a name that
resolves to an address that is not global; a refusal, or no answer, refuses
the call. The layer `web` of the instructions says how to use them.

**Instructions in layers** (`instructions.py`). `chat.start` composes
them, for page and terminal alike, and answers with the text and its
layers, each with its source, to be shown: the base (where it is, which
tools, the output of runs is data, no secrets, `terminal_help` before a
command line of `fleet`; plain text on the page) and
the profile's, both of the package and not removable; the controller's,
`/etc/cockpit-fleet/assistant.md`, read at each start (over 8 kB or not
UTF-8, the start is refused rather than the file cut: half a rule may say
the opposite of the whole); and the index of the skills
([Agents](agents.md), "Skills"). No layer of a user, who can say it in the
conversation. The page appends them to the system prompt; at a terminal
they fill `{instructions}`. Not a control, and sent to the provider with
every conversation.

**At a terminal.** `fleet assistant` runs `fleet-chat --terminal NAME`,
which asks `chat.start` with `terminal` for the agent's program for a
terminal (`terminal` in `[chat.agents.NAME]`), writes a private MCP
configuration naming `fleet-mcp` alone, deleted when the agent ends, and
fills the placeholders ([docs/chat.md](../chat.md), "At a terminal"):
`{allowed_tools}` as `mcp__cockpit-fleet__NAME`, comma-separated, of the
tools `chat.start` says the profile lets through unasked; `{instructions}`
last, so that a placeholder in the administrator's text stays as it is. It
runs it on the user's terminal, letting ^C reach the agent, in
`~/.local/state/cockpit-fleet/assistant` (under `XDG_STATE_HOME` when set;
0700), the same each time: Claude asks whether to trust the directory it
starts in and keeps no answer for a home. It counts as a session. The
role's line has `--strict-mcp-config`, `--tools ""` and
`--setting-sources ""` (what `_meta` does on the page) and
`--permission-mode manual` (otherwise the CLI may start in its "auto"
mode, which calls tools unasked). `fleet
assistant --profile` passes the profile on (the default without), after
the acceptance of its risks when `chat.agents` lists it in `to_accept`.
The CLI's own "don't ask again": [limits.md](../limits.md), "Chat".

**The profile of a session.** The page offers the profiles `chat.agents`
names, the default first, each with what it may do. For one in
`profiles.RISKY` (beyond `assisted`) not accepted yet (`to_accept`), it
lists its risks, the steering by the nodes among them, and starts only
once a box is ticked: `chat.accept` records user and profile in
`profile_acceptances` (schema 25) and the audit, then `fleet-chat
--profile` is spawned. `chat.start` refuses such a profile not accepted
(`not_accepted`), so the terminal asks too (`yes`). Consent, not a
control, held in the backend because the record of who accepted what is
the point. The profile `_fleet/ready` names is shown in the header and in
each question, and the page asks `mcp.tools` for its tools.

**Changing the profile.** "Change the profile", in the header while the
agent is idle, ends the agent and, once its `fleet-chat` has gone (so that
it is not counted), starts another in the profile chosen, which reopens
the conversation (`session/load`) with that profile's `fleet-mcp` and
instructions, and adds a line saying so. `chat.start` checks the profile
and its acceptance and audits the start; nothing new reaches the backend.
The dialog tells the risks of a profile not accepted, and going to one of
`RISKY` says that the conversation, with what the nodes wrote in it, goes
on with more powers. "Always" answers are forgotten. Should `chat.start`
find the sessions full (`sessions_full`), the old `fleet-chat` may not
have gone yet: the page asks again every second, five times, then says
why. What a new `fleet-mcp` session restarts: [limits.md](../limits.md),
"Chat".

**What the agent launched.** The page draws the session of `fleet-mcp` for
each conversation (`drawSession` in `chat.ts`, when the first message
opens it or an earlier one is reopened) and adds `--session` to the
arguments `_fleet/ready` gave. Above the message box `SessionRuns` shows
`chat.session`: each run not ended as a link to its page, those waiting
for an approval to decide there (`ChatApprovals`); in the mode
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
limit. The backend side: [Agents](agents.md), "The person beside an agent
acting without asking".

**The output beside the conversation** (`ChatRunPanel.tsx`). "Output of the
runs", in the header, opens an inline drawer of PatternFly with the output
of one run of `chat.session`: the one launched last, until another is
chosen (`launchedLast` in `runs.ts`: the answer does not say the order
across runs ended and not, so the newest is the last not seen before, and
stays once it has ended). `useRunOutput` (`lib/run-output.ts`), shared with
the page of a run, reads `run.log` alone every 1.5 s while the run goes on;
closed, or in a hidden tab, nothing is asked. A workflow shows its steps.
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

**Permissions.** The agent asks before each call
(`session/request_permission`); the page answers as the tool's `question`
in `mcp.tools` says ([Agents](agents.md), "Questions by profile"): alone
for `none`; for `ask` and `every` it shows the tool's description, its
arguments, the profile and the class, and waits. An identifier in an
argument (`id`, `ids`, `..._id`, `..._ids`) is shown with the kind and name
of what it names (`object.names`, `objects.py`: the letter of an
identifier says its table), or said to name nothing. Then: once, always in
this conversation (`ask` only, for the whole class: "always" on a launch
trusts the other launches and cancels), refuse. "Once" on `run_adhoc` is
first recorded in the backend (`chat.consent`, admin; one call, within 600
s), so the command does not wait to be confirmed again
([Approvals](approvals.md)). "Always" is kept by the page and answered as
"once": the agent's own option writes a rule in the user's settings. A call
naming a tool `mcp.tools` does not list, after asking it again, is asked
about every time.

**Without questions** (`consent.py`, `autonomy.py`). In a profile of
`profiles.MODES` whose mode config.toml allows (`chat.agents` `modes`:
`assisted` with `[chat] autonomous`, `administrator` with `[chat]
unattended`), the header has a switch that turns the questions off. The
first time it tells the risks of the mode and records their acceptance
(`chat.accept` with `autonomous` or `unattended`); then `Chat.unattend`
calls `chat.unattended` with the profile, for the conversation's session
of `fleet-mcp` (or, before the first message, when the session is drawn:
`limit()`), and asks `mcp.tools` again with `session`, which gives the
questions of the mode ([Agents](agents.md), "Modes without questions").
The agent is not started again: its instructions in `assisted` already
tell it what holds it while the questions are off. While on, the message
box says so (`fleet-chat-unattended`, a note under it), and `chat.session`
gives `unattended`. It holds for every conversation of the chat session
(each draws its session and sets it) until switched off (the page asks
again at once, then tells the backend), the profile changes (the page
drops it; the backend holds it only in the profile it was turned on in) or
the page is reloaded; `config.toml` takes it back at the next call. Not at
a terminal. What stays: role, ceiling and profile in `_through`, drafts,
approvals of templates, "Stop everything"; stopping an answer cancels what
was waiting. Why no profile of its own and no cap:
[decisions.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/decisions.md),
"Assistant without questions".

**Conversations** are the agent's: the page lists them (`session/list`) and
has the agent replay one (`session/load`) after a reload. The session lives
outside the React tree, so it goes on across the plugin's tabs; a reload
closes the channel, and `fleet-chat`, the agent and `fleet-mcp` end with
it. Answers are plain text. The conversation scrolls in the height left in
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
expired) has "Assistance" when an agent is named and the caller may read
its output (`run.log`; a reading of an inventory only for administrators).
It prepares a message asking the assistant to examine the run with
`run_result` and `run_log`, find anomalies, their causes and solutions, in
the interface's language, and goes to the chat. Nothing is sent by itself:
the message is a draft in the session's state (`Chat.prepare`), which the
composer takes and the user edits and sends, in the open conversation if
any. Before a session starts the page says a message waits and preselects
`diagnostic`, when enabled. No command is added: the tools were there, of
class `read`.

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

Trials and measurements: [docs/history/chat.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/chat.md).
