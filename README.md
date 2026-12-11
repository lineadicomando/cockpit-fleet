# cockpit-fleet

Cockpit plugin to run Ansible from the web console and to watch a fleet of
nodes through Ansible alone, without installing an agent on them. In
English and Italian.

> **Status: early releases (0.x).** Tested on Debian 13, Fedora 44 and
> AlmaLinux 10; what changed is in [CHANGELOG.md](CHANGELOG.md), what is
> planned in [TODO.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/TODO.md).

![The Overview: hosts, open problems, runs, the state of the checks and what is coming up](docs/screenshots/overview.png)

| | |
|---|---|
| ![The problems of the hosts, with what can be done about each](docs/screenshots/hosts.png) | ![A host: what it is and the state of its checks](docs/screenshots/host.png) |
| Problems of the hosts | A host and its checks |
| ![A job template launched with the answers to its survey](docs/screenshots/launch.png) | ![A run: its outcome by host and its output](docs/screenshots/run.png) |
| Launching a template | A run |
| ![A workflow run drawn as a graph of its steps](docs/screenshots/workflow.png) | ![A project written in the browser, in its editor](docs/screenshots/editor.png) |
| A workflow | Writing a playbook in the browser |
| ![Runs, and a run waiting for approval](docs/screenshots/runs.png) | ![Assets: system, hardware, packages and updates of each host](docs/screenshots/assets.png) |
| Runs and approvals | Assets |

## Documentation

- [docs/install.md](docs/install.md): installing a controller, giving
  people access, the configuration, the first steps
- [docs/security.md](docs/security.md): what it protects, from whom, and
  what it does not
- [docs/checks.md](docs/checks.md): watching nodes, and writing a check as a
  playbook
- [docs/projects.md](docs/projects.md): writing a project that uses what
  the controller adds: variables, the store, workflows, skills
- [docs/backup.md](docs/backup.md): what to back up and how to restore it
- [docs/chat.md](docs/chat.md): turning on the assistant
- `man fleet`: the command for a terminal
- [docs/architecture.md](docs/architecture.md): how it is built, and why

## What it does

- **Run playbooks** — projects from git, a local directory, an in-browser
  editor (empty, from a starter or a copy of another) or an uploaded
  archive; inventories, credentials, sets of variables (secret ones too),
  trusted host keys, job templates with survey forms, dry runs with diff,
  ad-hoc commands with the help of each module, schedules, workflows
  (resumed from the step that failed) and approvals; runs that let a host
  pass tell so.
- **Keep files for the nodes** — a store of installers and images of any
  size, uploaded from the browser or an SFTP client (WinSCP, sshfs) or
  written by playbooks, that every run can copy to nodes.
- **Keep documents** — reports and notes in Markdown, written by people
  or the assistant, in folders, each change in a history of its own;
  linking runs and hosts, printed or saved as PDF.
- **Watch the fleet** — health checks with states, hardware and software
  inventory, pending updates, configuration drift, with history and charts;
  checks paused by maintenance windows or turned off while PCs are off.
- **See it at a glance** — an Overview of hosts, how many PCs are on in
  each office or classroom, open problems, runs by
  day and outcome, what fails most and what is coming up; each figure
  opens the list it counts.
- **Find the hosts** — scan a subnet for the hosts that answer (names,
  MAC addresses, open ports), make an inventory of them, and probe the
  hosts of an inventory to tell why one does not answer.
- **Notify** — Telegram, generic webhook, email, Matrix: failed runs, runs
  with warnings or changes, approvals, problems of the checks, a damaged
  database or a failed backup.
- **Who may do what** — four roles from Unix groups (viewer, operator,
  administrator, approver), and an audit log of every change.
- **Look after itself** — a daily backup, an archive of old runs and
  records, a check of the database, all in the System tab.
- **Ask an assistant** (optional) — below.
- **Work at a terminal** — the command `fleet`, within the same roles as the
  page (`man fleet`).

Managed nodes can be anything Ansible reaches: Linux, Windows over SSH,
network devices.

## The assistant

Optional, and off until an administrator installs an agent (Claude, through
its ACP adapter) with one command the page gives. It works through Fleet's
own commands, as the user who talks to it and never with more than their
role, within a profile the administrator allows and the user chooses for the
session: from reading only to changing templates and inventories. It asks
before what that profile does not let through, and the backend decides
again whatever the answer.

- **Examine** a failed run or a check that is not ok: "Assistance" on
  either writes the request into the chat.
- **Launch and follow** templates and workflows, their output beside the
  conversation, the runs it started above the message box and "Stop
  everything" to cancel them.
- **Write** documents, and playbooks and inventories as drafts a person
  merges; follow the skills of a project or of the documents.
- **Help at a terminal** — `fleet assistant`, or the line of `fleet` to
  paste.

| | |
|---|---|
| ![The assistant launched a template, asked first, and follows its output beside the conversation](docs/screenshots/chat-run.png) | ![The assistant ran a workflow and sums up its steps, shown down the panel](docs/screenshots/chat-workflow.png) |
| A template launched from the chat | A workflow, and what it did |

What is said in a conversation goes to the model's provider: what leaves
the controller, the profiles and how to turn it on are in
[docs/chat.md](docs/chat.md).

## How it works

No daemon and no listening port. A run is a systemd unit started on demand,
sandboxed, under an unprivileged account; secrets are encrypted with
`systemd-creds` and only PID 1 can decrypt them, for the one run that needs
them. Details and measurements: [docs/architecture.md](docs/architecture.md).

## Build and install

The packages of each release are on the
[releases page](https://github.com/lineadicomando/cockpit-fleet/releases);
what a controller needs, how to install it and give people access:
[docs/install.md](docs/install.md).

To build the packages from the sources (Node.js ≥ 22.6, npm, Make,
Python ≥ 3.12, podman):

```bash
npm install
make deb    # deb/cockpit-fleet_<version>_all.deb, built in a Debian 13 container
make rpm    # rpm/cockpit-fleet-<version>-1.{fc44,el10}.noarch.rpm
```

## Development

```bash
make watch          # rebuild the frontend on change
make check          # frontend and backend unit tests
make devel-install  # symlink dist/ into ~/.local/share/cockpit (frontend only)
make help           # all targets
```

Anything beyond the frontend (unit, helpers, sudoers) needs the package
installed: `make ct-test DISTRO=debian|fedora|alma` runs the integration
scripts of `test/integration/` (privilege boundaries, the run sandbox) as
root in a container of that distribution, with rootless podman; the
scenarios of `test/browser/` drive the interface in a browser. What each
test shows: [docs/architecture/tests.md](docs/architecture/tests.md).

Translations: strings are English in the source; `make pot` extracts them,
`po/it.po` holds the Italian text and `make po-compile` compiles it.

## License

Same license as the Cockpit project: **GNU LGPL v2.1 or later**
(`LGPL-2.1-or-later`). See [LICENSE](LICENSE).
