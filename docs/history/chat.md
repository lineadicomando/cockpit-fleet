# The chat: history

Archive: what was tried, measured and found while building the chat; not
needed to work on it. The design is in
[architecture/chat.md](../architecture/chat.md); the phases as shown, in
[acceptance.md](../architecture/acceptance.md) (3b, 12).

**Measured** on the test controller with the adapter for Claude,
`@agentclientprotocol/claude-agent-acp` 0.89.1:

- The adapter wants Node.js 22 or later; Debian 13 has 20. The official
  Node 22 tarball is 203 MB, adapter and SDK 308 MB (about 540 with the
  build for musl, before it is removed); the role installs 511 MB on
  Debian 13, about 505 on Fedora 44 and AlmaLinux 10.
- One idle session takes about 360 MB: adapter 93, `claude` 256,
  `fleet-mcp` 12.
- With `_meta.disableBuiltInTools` the agent, asked for a shell command and
  a file, said it had neither (13 October).

**Found about the adapter** (13 October, as an operator): it names the
tool of a permission request in `_meta.claudeCode.toolName`, which is what
the page reads; `settingSources: []` and `strictMcpConfig` do not get in
the way of the login. A conversation was replayed after a reload and the
agent remembered the run.

**The role on the three distros.** Debian 13 (13 October, from a snapshot
with neither Node.js nor an agent): a second run changes nothing,
`chat_agent_configure` writes the section once, an agent of that name
written by hand is refused, a user who is not root is told so, `absent`
leaves `/opt` empty and `config.toml` as packaged; `ansible-lint` silent.
The page then started the agent and reached the missing login; with the
agent named and not installed it showed the command and opened the
terminal. Fedora 44 and AlmaLinux 10 (24 October, SELinux enforcing,
ansible-core 2.20 and 2.16): the role installs `xz` and the agent, a
second run changes nothing, `absent` empties `/opt`; `fleet-chat`, as an
operator with `[mcp] enabled`, started it with `fleet-mcp` and reached the
missing login, with no denial: the commands in `bin/` are `bin_t`, by the
policy's own rules for `/opt`.

**Why the terminal button opens a new tab** (14 October): `cockpit.jump`
replaced the page and ended the agent the user was logging in for. On
27 November the buttons of the chat's setup and login went back to the
same tab: the user found the tab left open in the way, and an agent not
installed or not logged in loses nothing.

**Why `--permission-mode manual`** at a terminal (20 October): without it
the CLI started in its "auto" mode, calling tools unasked, with an account
on a Max plan. The terminal was tried with the stand-in (`chat.sh`) and
with Claude on Debian 13 (a launch asked for, refused, audited as
`mcp:claude-code`), and with the stand-in on AlmaLinux 10 (6 November):
reads unasked and launches asked in `assisted`, both unasked in
`autonomous`, the risks told, refused, then accepted once and audited.

**Side findings of the profiles' trial** (13 November, Claude on Debian
13): the model's slips (an inventory's name for its id, a placeholder for
a run) were refused by the backend as `not_found`; the questions show the
tool's description in English, from its docstring. And a fault not of the
chat: ansible-lint ran its own syntax check, with no inventory, in the
environment that makes an unread inventory fail, and reported an
`internal-error` on every playbook with ansible-core 2.19; it now gets
that environment without it (`runner.lint_env`).

**An image for DISM from UUP dump, by hand** (30 November to 1 December, the
lab's Windows VM, 2 vCPU, 4 GB, an extra thin disk; build 26200.10075, Pro,
it-IT). The trial behind the role for the assistant's case of `[chat] web`.

- The list of `api.uupdump.net` gives a sha256 per file; addresses are plain
  http at Microsoft's and expire about 12 minutes after the list, which 8.2 GB
  (98 files) outlast: list again, resume, skip files of the right digest.
- The converter (v128m, `AutoStart=3`, `AddUpdates=1`, `AutoExit=1`), as
  SYSTEM: 2 h 11 min, an `install.wim` of 7.2 GB; about 43 GB allocated
  on the host for the extra disk.
- The cumulative update on the VM itself, by `DISM /Add-Package` of the
  folder with both `.msu`: exit 552 for the checkpoint KB5043080 (why,
  not looked into), yet the update was `InstallPending`. The exit code
  alone is no verdict: read the package's state.
- The build number changes before the last restart: one more came 30
  seconds after it, and ended the work started in between. Wait for the
  uptime to settle.
- The repair, VM and image at the same build: `notepad.exe` of the
  component store overwritten; `/ScanHealth` "repairable"; `/RestoreHealth`
  with no usable source and `/LimitAccess` failed with `0x800f0915` (not
  `0x800f081f`); with `/Source:wim:…:1 /LimitAccess` it succeeded in
  3 minutes, the file back to its digest, the last scan clean.
- The VM is Enterprise Evaluation, the image Pro: one component, common to
  both editions. Not tried: a component of one edition only, an image of
  another build, a network path as source.
- The role `uup_wim` then did the same (1 December): a missing, a truncated and
  a foreign file put right, a run cut off and followed by another, 1 h 34 min to
  convert, the image fetched with its digest; `maint_wim_repair.yaml` with
  `wim_repair_image` repaired the component. A run cut off during the fetch
  would have built again: found so, and corrected. The controller's copy must
  not go to a `/tmp` in memory: 7 GB there had the host kill a process.
