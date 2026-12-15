# Architecture

How cockpit-fleet is put together on the controller, why, and what was
measured before building on it: one file per area in
[architecture/](architecture/). The plan is in [TODO.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/TODO.md); the
decisions in [decisions.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/decisions.md). Read only the file of the area at
hand. How an area came to be (trials, measurements, what was found on the
way): [history/](https://github.com/lineadicomando/cockpit-fleet/tree/main/docs/history), one file per area, not needed to work on it.

| File | What it covers |
|---|---|
| [security-model.md](architecture/security-model.md) | The parts and how a run flows; the security model: privilege boundaries (why no polkit rule), secrets, the run sandbox |
| [backend.md](architecture/backend.md) | `fleetctl`: the registry of commands, roles and rights, the audit |
| [adding.md](architecture/adding.md) | What to touch when adding a command, a page, a job kind, a string |
| [jobs.md](architecture/jobs.md) | Runs and the other jobs, `fleet-run`, the queue and lanes, runs in series; what a launch is given: host keys, keys with a passphrase, vaults, sets of variables and secret variables, limits, ad-hoc commands, surveys, secret answers, masking |
| [projects.md](architecture/projects.md) | Projects (git, managed, uploaded, local), Galaxy, `ansible.cfg`, starters, duplicates |
| [inventories.md](architecture/inventories.md) | Inventories (files, directories of sources, scripts; written in the interface), the inventory chosen at launch |
| [files.md](architecture/files.md) | The page of the files, the editor, restore, download, import, diff, syntax checks, help on modules |
| [store.md](architecture/store.md) | The store: hard links and intake, uploads, downloads to the browser and from URLs, copies, archives, sources, SFTP, the page |
| [documents.md](architecture/documents.md) | Documents: texts in a history of their own, attachments, what agents read and write |
| [schedules.md](architecture/schedules.md) | The timer and `scheduler.tick`, missed times, overlap |
| [approvals.md](architecture/approvals.md) | Approvals and their modes |
| [workflows.md](architecture/workflows.md) | Workflows: steps, a workflow's variables, `set_stats`, failure, resume; the steps of a run, the graph, moving and folding a step in the form |
| [warnings.md](architecture/warnings.md) | Runs with warnings: hosts let pass by `rescue` or `ignore_errors`, steps of a workflow with warnings or whose failure a link handled |
| [notifications.md](architecture/notifications.md) | Channels, rules, the outbox and its delivery |
| [checks.md](architecture/checks.md) | The catalog, `fleet_result`, cycles, states, sizing, falling behind, measures at scale |
| [inventory-of-hosts.md](architecture/inventory-of-hosts.md) | CMDB, updates, drift |
| [network.md](architecture/network.md) | The scan of a subnet: subnets allowed, the job in the sandbox, what it keeps, the page |
| [time-series.md](architecture/time-series.md) | Metrics and their aggregates |
| [maintenance.md](architecture/maintenance.md) | Retention and `maintenance.tidy`; the archive (`archive.*`), integrity (`system.integrity`), backups (`backup.*`), `system.vacuum` |
| [health.md](architecture/health.md) | `system.health` |
| [overview-page.md](architecture/overview-page.md) | The Overview page: `overview.get`, what it sums, each figure found again in its list |
| [export.md](architecture/export.md) | Export and import of the configuration |
| [agents.md](architecture/agents.md) | `fleet-mcp`, classes of commands, profiles, questions by profile, autonomy, drafts, skills |
| [terminal.md](architecture/terminal.md) | The command `fleet`, projects at a terminal, a project's tools extracted into a home |
| [chat.md](architecture/chat.md) | `fleet-chat`, ACP, sessions, the web, instructions, profile of a session, questions, one consent per ad-hoc command, "Without questions"; at a terminal |
| [chat-page.md](architecture/chat-page.md) | The page of the assistant: the runs of a conversation and their output beside it, conversations, attachments, help with a run or a check |
| [events.md](architecture/events.md) | The callback and `events.jsonl` |
| [windows.md](architecture/windows.md) | Windows nodes over SSH |
| [packaging.md](architecture/packaging.md) | `.deb`, `.rpm`, versions, other distributions |
| [interface.md](architecture/interface.md) | Language, accessibility, navigation, long lists, their bar of filters and their pages |
| [tests.md](architecture/tests.md) | Unit, frontend and integration tests, negative tests, containers and the lab, CI and the release job |
| [browser-tests.md](architecture/browser-tests.md) | Tests in a browser: scenarios driven by Playwright |
| [acceptance.md](architecture/acceptance.md) | What each closed phase had to show, and how it was shown |
