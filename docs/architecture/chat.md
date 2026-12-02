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
the point. The profile `_fleet/ready` names is shown in the message box and in
each question, and the page asks `mcp.tools` for its tools.

**Changing the profile.** The profile, a menu in the message box, opens
"Change the profile" on the one chosen while the agent is idle. That ends
the agent and, once its `fleet-chat` has gone (so that it is not
counted), starts another in the profile chosen, which reopens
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
unattended`), the message box has a switch that turns the questions off. The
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

The page itself (the runs of a conversation, conversations, attachments,
help): [The page of the chat](chat-page.md). Trials and measurements: [docs/history/chat.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/chat.md).
