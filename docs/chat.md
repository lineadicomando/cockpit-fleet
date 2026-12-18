# The chat

A page of Fleet, "Assistant" in its tabs, where a user talks to an
assistant that works on the controller through Fleet itself: it reads what
that user may read, launches what that user may launch, within the profile
the user chose for the session, and asks before the actions that profile
does not let through. This page is for the administrator who turns it on;
how it is built: [architecture/chat.md](architecture/chat.md).

## What leaves the controller

The assistant is a language model at its provider. Everything said in a
conversation is sent there: what the user writes, and what the tools of
Fleet answer, which means the names of projects, inventories, hosts,
templates and credentials, the outcome of runs task by task with the error
messages of the nodes and, when the user asks for it, the output of a run.
So is what the user attaches to a message, images and texts as they are:
Fleet masks nothing in them, and a screenshot may show a password. Secrets
are not among the tools: no value of a credential can be read, and those
handed to a run are masked in its output, as a net and not as a guarantee.
Do not turn the chat on where that is not acceptable.

## Turning it on

Until it is set up, the "Assistant" tab is shown to administrators of Fleet
only, and says what is missing with the lines to paste in a terminal, each
with a button to copy it and one that opens Cockpit's terminal (which runs
as whoever is logged in). The page looks again every few seconds and shows
the chat once nothing is missing.

1. An administrator of the machine (one who may use `sudo`) installs the
   agent, names it in `config.toml` and lets agents reach the backend, with
   one line:

   ```sh
   sudo env ANSIBLE_COLLECTIONS_PATH=/usr/share/cockpit-fleet/collections ansible-playbook -i localhost, -c local lineadicomando.fleet.chat_agent -e chat_agent_configure=true -e chat_agent_enable_mcp=true
   ```

   The page leaves out `chat_agent_configure` when an agent is named
   already, and `chat_agent_enable_mcp` when `[mcp]` is enabled already.
   Without the latter, set it by hand:

   ```toml
   [mcp]
   enabled = true          # as the user who starts them
   #max_role = "admin"     # and never with more than this role
   ```

2. Each user logs in to the model, once, as their own user and without
   `sudo` ("The login of each user", below).

Once an agent is named, the tab appears for every role, after a reload. The
agent runs as the user who opens the page.

## What the playbook does

It is part of the package (the collection `lineadicomando.fleet`, role
`chat_agent`) and installs the ACP adapter for Claude under
`/opt/cockpit-fleet-agent`, about 510 MB. The package itself downloads
nothing: this does, when an administrator runs it.

- **Node.js 22**, which the adapter needs and Debian 13 and AlmaLinux 10
  do not have, from `nodejs.org`, checked against the checksum published
  with the release (x86_64 and aarch64).
- **The adapter**, `@agentclientprotocol/claude-agent-acp` 0.89.1, from
  `registry.npmjs.org` with `npm ci`: a lockfile in the package names each
  of its 114 packages with its hash, so nothing else can be installed, and
  no install script of a package is run. It brings its own `claude` binary.
- **`xz`** (`xz-utils` on Debian), from the distribution's repositories,
  to unpack Node.js; removing the agent leaves it.
- **Two commands** in `/opt/cockpit-fleet-agent/bin`: `claude-agent-acp`,
  the agent, and `claude`, for the login.
- With `-e chat_agent_configure=true`, the agent in `config.toml`, between
  two marker lines (`terminal`: "At a terminal", below):

  ```toml
  [chat.agents.claude]
  command = ["/opt/cockpit-fleet-agent/bin/claude-agent-acp"]
  label = "Claude"
  login = "/opt/cockpit-fleet-agent/bin/claude /login"
  terminal = [...]
  ```

  Without it, the playbook prints these lines for you to add. It refuses to
  write over an agent of the same name that it did not write.
- With `-e chat_agent_enable_mcp=true`, `enabled = true` in `[mcp]` and
  nothing else: the line there is changed, or the commented default, or
  the key is added under `[mcp]`, or `[mcp]` at the end of the file. The
  file is written only if the backend accepts it.

Running it again changes nothing; a later package may name a newer Node.js
or adapter, which running it again then installs. Its
other variables: `chat_agent_dir` (`/opt/cockpit-fleet-agent`),
`chat_agent_name` and `chat_agent_label` (`claude`, `Claude`: the agent's
name and label in `config.toml`), `chat_agent_node_version`. `-e
chat_agent_state=absent` removes everything it wrote, but leaves `[mcp]`
as it is, since other agents may use it. Behind a proxy, add
`https_proxy=…` after `env` in the command (not tried). A named agent that
is not installed shows in the page with this command and the terminal
button.

The keys of `[chat]`, with their defaults (the rest of this page, and the
comments of `config.toml`, say what each does):

```toml
[chat]
#max_sessions = 2            # open at once, all users: one takes about 360 MB
#profiles = ["observer", "assisted", "diagnostic", "administrator"]
#default_profile = "assisted"
#autonomous = true           # allow "Without questions" in assisted
#autonomous_runs = 30        # its launches per conversation
#autonomous_dry_run = false  # its templates in check mode only
#autonomous_writes = 20      # changes to the documents per conversation
#unattended = false          # allow "Without questions" in administrator
#web = "off"                 # "search", or "full": also open pages ("The web")
#web_domains = []            # sites whose pages it opens unasked
#[chat.agents.NAME]          # command, label, login, terminal
```

`autonomous` is `true` only while `profiles` is left out, or lists the
old profile `autonomous` (now `assisted` with that mode): a `profiles`
written without either turns "Without questions" off. At most 8 agents, each named with lower case letters, digits, `-` and
`_` (32 at most); `command` and `terminal` are lists whose first item is
an absolute path; `label` one line of 60 characters at most, `login` of
200. `web_domains` names 100 sites at most.

`[mcp] adhoc_modules` lists the modules of the ad-hoc commands of
`diagnostic`, full names (by default `ansible.builtin.ping`,
`ansible.builtin.setup`, `ansible.builtin.service_facts`,
`ansible.builtin.package_facts`, `ansible.windows.win_ping`,
`ansible.windows.setup`, `lineadicomando.fleet.net_probe` and
`lineadicomando.fleet.processes`, less those `[adhoc] modules` leaves
out). An agent is any program that speaks the Agent Client Protocol on its
stdio: another one can be named in the same way, installed by other means.

To install the agent on other controllers from this one, use the role in a
playbook of a project, with the controllers as hosts and a credential that
may become root:

```yaml
- hosts: controllers
  become: true
  roles:
    - lineadicomando.fleet.chat_agent
```

## The login of each user

The model wants a login, the user's own, made once in a terminal on the
controller, as that user:

```sh
/opt/cockpit-fleet-agent/bin/claude /login
```

The first time, it asks for a style of text and a way of logging in (an
account with a subscription, or one billed by use), then gives an address
to open in a browser and takes the code shown there. The login is made when
it says "Login successful"; press Enter there, or the first `fleet
assistant` asks its questions of first use again; what it shows afterwards
is for its own use at a terminal: Ctrl+C leaves it. The login is kept in
the user's home (`~/.claude`). Until it is made the page says so, with this
command and a button that opens the terminal in the same tab: once logged
in, open Fleet again from Cockpit's menu and send the message again.

## What a user gets

- The role they have in Fleet, lowered to `[mcp] max_role` (`admin`): set
  it to `operator` for an administrator's assistant to be an operator's,
  since the output of a run is written by the nodes.
- Within that, the profile of the session, among `[chat] profiles` (all
  four as installed; list fewer to keep the others from users). The
  backend refuses what is outside it; `fleet-mcp` started by hand gets
  `default_profile` (or, if the role may not have it, `assisted` or the
  first it may).

  | Profile | Offered to | May | Asked |
  |---|---|---|---|
  | `observer` | every role | read | changes to the documents |
  | `assisted` (default) | operators and administrators | also launch and cancel what is defined: templates, workflows, checks, schedules on or off; acknowledge problems, open and close maintenance windows, turn checks off and on | launches and cancels, with "always" for the conversation |
  | `diagnostic` | administrators | also ad-hoc commands of `[mcp] adhoc_modules`, without become or `{{ }}` in their arguments (run without become whatever the inventory says); scans of a subnet allowed by `[network]` ([security.md](security.md)) | as `assisted`; those ad-hoc commands unasked, each scan every time |
  | `administrator` | administrators | whatever the role allows: ad-hoc commands, changes to templates, inventories and the rest, files, projects, credentials, deletes | launches as `assisted`; scans, ad-hoc commands, changes, files, deletes every time, never "always" |

  "Administrators" means of Fleet, under `max_role`; a viewer gets one
  profile, `observer` (or `assisted` when `observer` is not enabled).
  Every profile reads, searches and writes the documents (Resources,
  Documents); a change to them is asked, with "always", deleting one every
  time. Questions are a convenience: the backend decides again, whatever
  the answer.
- The user picks the profile when starting a session and may change it
  within the conversation ("Change the profile"): the agent starts again
  with the same conversation, and "always" answers are asked again. Before
  the first session in `diagnostic` or `administrator` the page tells what
  it may do and its risks (the nodes can steer an assistant through what
  they write), and the user accepts them once (`chat.accept`, in the audit
  log); until then the backend refuses such a session. Enabling a profile
  is the administrator's decision; accepting its risks, each user's.
- "Without questions", a switch in the message box, turns the questions off for
  the conversations of that session until it is turned off, the profile
  changes or the page is reloaded. Not at a terminal. Each user accepts its
  risks once (`chat.accept`); each turning on or off is audited
  (`chat.unattended`), and so is every call made without questions (the
  mode, `autonomous` or `unattended`, beside the profile). What it means
  depends on the profile:
  - In `assisted`, where `[chat] autonomous = true` (as installed):
    launches and changes to the documents are no longer asked about, and
    the backend holds the agent instead: at most `autonomous_runs`
    launches per conversation (or what the user chose when turning it on,
    and more allowed from the page), counting those made before it was
    turned on; none on an inventory in a maintenance window; no
    acknowledging, no maintenance window, no check turned off or on, no
    schedule turned on; with
    `autonomous_dry_run`, templates launched as dry runs, checks run, and
    no workflow, resume, schedule run or ad-hoc command; at most `autonomous_writes` changes to
    the documents, deletes included, each restored from their history.
    Cancelling a run (any its role may cancel) and turning a schedule off
    (those of checks too) stay unasked and uncounted. Role operator.
  - In `administrator`, only where `[chat] unattended = true` (off as
    installed): every question off but those about deleting, as the mode
    of Claude Code that bypasses permissions. Its ad-hoc commands start
    without a confirmation, marked "unattended" in the run's options;
    changes are made at once; a delete (of a template, an inventory, a
    credential, a host key, a file, a document…) is still asked about,
    every time. Files still go to a draft a person merges, a template that
    needs approval still waits for a person, and "Stop everything" cancels
    its runs.
- Above the message box the page shows the runs the assistant launched in
  the conversation and not ended, each a link to its page. Without
  questions in `assisted`, how many it may ("Runs launched in this
  conversation: 30 of 30"); once spent, the agent stops and says so, and
  "Allow 30 more" (`autonomous_runs` more each time; role operator) lets it
  go on. In any profile, "Stop everything" stops the answer and cancels
  those runs, queued, running or waiting for an approval, workflow steps
  included. These, and the runs chosen with the switch, are the user's
  decisions, audited (`chat.limit_runs`, `chat.grant_runs`,
  `chat.cancel_runs`); an agent cannot call them.
- A run that has ended, and a check whose result is not ok (in the checks
  of a host and in Problems), have a button "Assistance": it writes in the
  chat a request to investigate it, which the user edits and sends; nothing
  is sent by itself. `diagnostic` is suggested for a new session, when
  enabled.
- When the page asks before an action, an identifier among its arguments
  shows the kind and name of what it names (a template, an inventory, a
  credential…), or "Nothing in Fleet has this identifier": read those
  before allowing.
- An ad-hoc command the assistant asks for, other than a diagnostic one
  (above), does not start until the user confirms it (unless "Without
  questions" is on): "Allow once" when the page asks, or later above the
  message box, in the runs waiting for approval, or `fleet approval
  approve`. The assistant cannot confirm it, an answer written in the chat
  confirms nothing, and it expires as approvals do.
- On a wide window (1200 pixels for Fleet, the menu apart), "Output of the
  runs" opens beside the conversation the output of the runs the assistant
  launched in it, as they write it: the newest one running (not one
  queued behind another), else the last one ended, or the one chosen. A
  workflow shows its steps and, below them, the output of the step
  running, else of the one that failed; a step's name shows its own. It
  is closed at first, then as the user left it; the line between the two
  moves. The output goes to the browser alone: opening it sends
  nothing more to the model.
- When runs the assistant launched end after it has answered (a command
  confirmed later, a long playbook), the page tells it in a message marked
  "Fleet", which it answers with how they went. The page does this while
  it is open, in any tab of Fleet; runs stopped with "Stop everything" are
  not told. Each such message is a turn of the model, sent to its provider
  as any other.
- Files the assistant writes in a project or inventory written in Fleet
  (profile `administrator`) go to a draft of its session, which no run
  uses. The page of the assistant and the files of the project say when a
  draft waits: an administrator reviews it (what changes, the syntax
  checks), edits it on the page of the files if needed, and merges it,
  whole or a file at a time, or discards it; at a terminal, `fleet draft
  list`, `diff`, `merge` and `discard`. The assistant can do neither.
- Every start of a session is in the audit log (`chat.start`), and so is
  everything the assistant changes, as the user's own action with `mcp:`
  and the name of the agent in the "via" column and the profile beside it.
- A message may carry images (PNG, JPEG, GIF, WebP; 5 MB each, 5 a
  message) and texts (UTF-8, or UTF-16 as Windows PowerShell writes it;
  256 KB in all, and of one over 128 KB its end): a screenshot pasted in
  the message box, files dropped on the page or chosen with "Attach". No
  PDF: a screenshot of its page. They are kept by the agent with the
  conversation, in the user's home, not by Fleet nor in its audit log.
- The agent runs while the page is open and ends when it is closed or
  reloaded, or with "End the session" in the menu of the header, which
  goes back to the start of the page. Conversations are kept by the agent
  in the user's home and can be continued from the page, with the runs
  the assistant launched in them
  (Fleet keeps which session of its own each conversation had).

## Help with the command `fleet`

Asked how to do something at a terminal, or for what it has no tool for (an
upload to the Store, a launch that needs a secret, the merge of a draft), the
assistant reads the help of `fleet` as installed and writes the line to
paste. It cannot run it: whoever pastes it does, with their own role and not
the ceiling or the profile of the assistant, so read it first.

## What the assistant is told

Before the first message, the agent is given instructions in layers: a base
and a part for its profile, and where `[chat] web` allows the web a part
on how to use it, which come with the package and cannot be
removed, then the controller's own, if there is a file
`/etc/cockpit-fleet/assistant.md`, and last the index of the skills
("Skills" below). Write there what every assistant of this controller
should know: the inventories not to touch, who to ask about what, the
conventions of the projects. Plain text or Markdown, up to 8 kB, in UTF-8;
read at the start of each session, so a change applies to the next one. A
file larger than that, or not UTF-8, stops every session from starting,
with a message that says so. The layers are shown on the user's page,
under "Instructions the assistant was given", in the menu of its header.

Instructions guide the assistant, they do not hold it: what it may do is
decided by the role, the profile and `[chat]`. And they are sent to the
provider with every conversation: put no password, address or name in them
that should not leave the controller.

## Skills

What a project, its collections and this controller know of their own work
(how a role is driven, the conventions of the labs, how a report is
written) reaches the assistant as *skills*, in Claude's format: a directory
with a `SKILL.md` whose frontmatter says when to use it (`description`)
and may repeat its name (`name`).
How a project is written for the assistant (its skills, its templates as
tools): [projects.md](projects.md), "For the assistant".

```
.fleet/skills/lab-maintenance/SKILL.md     in the tree of a project
.fleet/skills/task-strings/SKILL.md        in a collection a project installs
/etc/cockpit-fleet/skills/site/SKILL.md    on this controller
skills/patching/SKILL.md                   in the documents
```

```markdown
---
name: lab-maintenance
description: Maintaining a lab: wake the PCs, update them, shut them down,
  and write the report.
---

# Maintaining a lab
...
```

- The name is the directory's: lower case letters, digits and hyphens
  (not first or last), 64 at most; a frontmatter that says another name,
  or no description, leaves the directory out, and so does a `SKILL.md`
  over 64 kB or not in UTF-8. The frontmatter is read for `name` and
  `description` only. The description is what the assistant chooses by: say
  *when* to use the skill, in a sentence or two (past 1024 characters it is
  cut).
- Each session is told the index, names and descriptions, after the
  controller's instructions; it reads a skill's text, and the `.md` or
  `.txt` files beside it (not in a subdirectory; 50 at most) that the
  text points to, with `skill_read` when the work at hand is what the
  description says. A text is 64 kB at most; the index (the controller's,
  the documents', then each project's by name, with its collections),
  past 16 kB, says that the rest is in `skill_list`. At most 100 skills
  per source; a starter's are left out.
- The index is made when a session starts: a new skill or a changed
  description reaches the next session. A text is read when the assistant
  asks for it, as the project is then. A link is never followed, on the
  way or at the end.
- Every role reads them, viewers included, and they go to the provider like
  the instructions: no password, address or name that should not leave the
  controller. They guide the assistant; what it may do is held by its role
  and profile, whatever a skill says.
- At a terminal, `fleet skill list` and `fleet skill read --source ...
  --name ...` show what the assistant sees.
- The skills of the documents (Resources, Documents, the folder `skills`)
  are written there like any document, with their history, and only their
  texts (`.md`) count. The assistant may propose one, for a task that
  recurs: it writes it there and says so. A skill whose last change the
  assistant made waits for a person: it is not in the index, nor read with
  `skill_read`, until an operator or an administrator opens it and chooses
  "Approve", after reading it or the changes since the last approved
  version, or saves it themselves. The approval is in the history of the
  documents and in the audit log (`skill.approve`; `fleet skill approve
  --name NAME --revision ID` at a terminal, the revision that `fleet skill
  list` gives); an agent can never give it.

## The web

With `[chat] web`, off as installed, the assistant of the page may use two
tools of the agent's own (Claude's):

- `"search"`: `WebSearch`. The provider of the model makes the search and
  answers with titles, addresses and excerpts.
- `"full"`: also `WebFetch`, which opens a page from the controller, as the
  user, and gives the model its text or a summary.

Each call is asked about, showing the search or the whole address, with
"always" for searches or for that site in the conversation. The pages of
the sites of `web_domains`, and of the names under them, are never asked
about; searches are not while "Without questions" is on, pages of other
sites still are. An address that is not a site's name, or a name that
resolves on the controller to an address of its own or of a private
network, is refused (one that does not resolve there is let through). Every call
let through is in the audit log (`chat.web`), and one that cannot be
recorded is refused.

Before turning it on:

- A search and an address leave the controller. The assistant is told to
  put no name, address, user or output of the network in them; nothing
  checks that it does not.
- Anyone may have written a page. One that steers the assistant can do what
  its profile and the questions let it do: without questions in
  `administrator`, ad-hoc commands on the nodes that nobody reads first.
- A site in `web_domains` is one that may be read, not one whose files may
  be run: what a playbook downloads, it checks.

Not at a terminal (`fleet assistant`). An agent other than Claude ignores it.

## At a terminal

`fleet assistant` starts the same agent in a terminal on the controller (an
SSH session, or Cockpit's terminal), for a user who works at the command
line. It runs the agent's own program for a terminal, which the playbook
names in `config.toml` beside the one of the page:

```toml
terminal = ["/opt/cockpit-fleet-agent/bin/claude", "--mcp-config", "{mcp_config}",
            "--strict-mcp-config", "--tools", "", "--setting-sources", "",
            "--permission-mode", "manual", "--allowedTools", "{allowed_tools}",
            "--append-system-prompt", "{instructions}"]
```

`{mcp_config}` becomes a file, private to the session and deleted at its
end, naming `fleet-mcp` as the only server; `{allowed_tools}` the tools the
profile lets through with no question, as the page would, comma-separated;
`{instructions}` those of the session. The options keep the agent to the
tools of `fleet-mcp`, with none of its own and none of the user's settings.
The rest is as on the page: the role under `[mcp] max_role`; the profile
(`--profile`, or the default), whose risks `fleet assistant` tells at the
first session and waits for `yes`; the start in the audit log
(`chat.start`, with `terminal`); a session counted in `max_sessions`. Other
calls are asked in the agent's own way: its "don't ask again" trusts one
tool for the session, whatever its class, which the page never does for
ad-hoc commands, changes and files; a line without `{allowed_tools}` makes
it ask about every call. No "Without questions", "Allow more" or "Stop
everything" there.

It starts in `~/.local/state/cockpit-fleet/assistant`, the same each time:
Claude asks there, the first time, whether to trust it (answer yes: its own
tools are off, whatever the question says); conversations held at a
terminal are there, resumed with `/resume`. `fleet assistant NAME` chooses
among agents, `--profile diagnostic` the profile; an agent without
`terminal` is for the page only. Installed by hand, add the line to its
section. A controller set up before this line, or before
`{allowed_tools}`, gets it by running the playbook again with
`chat_agent_configure=true`, which replaces the section it wrote (remove
one written by hand first).
