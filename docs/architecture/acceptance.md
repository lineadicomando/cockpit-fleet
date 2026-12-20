# Acceptance of the phases

What each closed phase had to show, and the decisive proof. The full
accounts (what each check found and fixed):
[history/acceptance.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/acceptance.md).

- **3, complete runner** (13 October): `ansible-win_edulab` ran unmodified
  on a Windows 11 node: uploaded as an archive, its collections installed,
  its vaulted inventory read, `win_wm.yaml` launched by an operator with a
  survey, an ad-hoc `win_command`, a task delegated to the controller.
- **3b, agents** (13 October): Claude Code over ssh (key forced on
  `fleet-mcp`) as an operator launched `win_wm.yaml` and reported the
  outcome; an ad-hoc call, also sent with `via` and as an administrator
  under the ceiling, refused and audited.
- **4, schedules** (14 October): ten schedules on one minute with
  `max_concurrent = 2` never ran more than two (`schedules.sh`); after a
  shutdown the first tick failed the cut run, started the queue, caught up
  one schedule and recorded the other as missed.
- **5, notifications** (14–15 October): stand-ins of the four channels in
  one delivery, a refused fifth retried (`notify.sh`); real Telegram, mail
  over TLS and Matrix; no token in the database or the journal.
- **6, checks** (16 October): the same disk metrics from Debian and
  Windows, a full disk told about within two intervals.
- **7, inventory of hosts** (16 October): `cmdb.sh` on the three
  distributions' machines, drift at the next cycle, Windows by
  `windows.sh`.
- **8, time series and scale** (23 October): 500 hosts × ten checks every
  10 minutes for 24 hours on 2 vCPUs and 4 GB, no backlog, every call of
  the interface under 0.4 s at p95 (`load.sh`).
- **9, workflows and approvals** (24 October): `workflows.sh` (an approval
  by an approver-only account, `set_stats` passed on unrendered, a failure
  step, resume, cancel) on containers and the three machines, SELinux
  enforcing with no denial; approvals in a browser.
- **10, release 0.1.0** (25 October – 2 November): security review and
  negative tests over the registry (`test_negative.py`, `negative.sh`),
  what was left in [limits.md](../limits.md); Lighthouse 100 for
  accessibility on every tab, light and dark; `make ct-lifecycle` on the
  three; packages built and linted in both CIs.
- **11, files and inventories as trees** (2 November): `files.sh`,
  `inventories.sh`, `cli.sh` on the three, `sandbox` on Fedora and
  AlmaLinux machines with no denial; the tree in a browser, by mouse and
  keyboard, Lighthouse 100.
- **12, profiles of the assistant** (13 November): with Claude, each of
  the five profiles allowed and asked what it should, in the page and in
  `fleet assistant`; every call audited as the user's, with the profile
  ([The chat](chat.md)).
- **13, the store** (14 November): `ansible-win_edulab` with
  `win_workman_storage_path` = `{{ fleet_store }}`: a download taken into
  the store and reused by a later run (same inode); a 7 GB ISO uploaded
  whole; folder drop and Ctrl-drag copy in Chrome and Firefox.
- **14, starters** (14 November): `files.sh`, `inventories.sh`,
  `negative.sh` on the three (AlmaLinux with ansible-core 2.16); in a
  browser in Italian, projects and inventories from starters, run on the
  Windows node.
- **15, secret variables** (14 November): in a browser, a set with secret
  variables edited, merged into a template, its launch stopped on a value
  not set; the run got the value unevaluated and masked, none in clear in
  the database, the files or the journal.
- **16, the store over SFTP** (15 November): `store.sh` on the three
  (`fleet store sftp`, operator writes, viewer refused, audited); WinSCP
  from `win11` (300 MB, resume) and `sshfs` on `deb13`.
- **17, duplicate and starters kept here** (15 November): `files.sh` on the
  three, `make ct-lifecycle` on AlmaLinux from 0.3.0; in a browser, a
  project and an inventory duplicated, kept as starters and used.
- **18, the Overview as a dashboard** (18 November): `test_overview.py`,
  `overview.test.ts`, measured at 500 hosts
  ([The Overview page](overview-page.md)); Lighthouse 100 in the dark
  theme, the figures on a controller in use (135 hosts, 292 runs).
- **19, network discovery** (26 November): `netscan.sh` on the lab's
  subnet on the three VMs, no SELinux denial; `net_probe` from `win11`;
  scenario `network-scan` on `deb13`.
- **20, documents** and **23, skills of projects** (27 November): on
  `deb13` with Claude (profile administrator), asked in Italian for a
  maintenance of the disks of a lab's inventory, the assistant read the
  project's skills, proposed and made two templates and a workflow, ran it, and
  wrote the report in `labs/` as commits by `mcp:claude-code`.
- **21, inventory chosen at launch** (27 November): unit and frontend
  tests, `ct-test` on the three; scenario `labs-launch`; the workflow
  launched with no inventory, and by the assistant on either of two
  inventories.
- **22, check cycles in view** (27 November): scenario `checks-cycles` in
  a container; on `deb13`, cycles of the timer reaching the list by
  themselves, a cycle's page, "Check now".
- **24, skills in the documents** (27 November): containers and `deb13`;
  a skill written by the assistant waited for approval, was approved
  (`Fleet-Approves`, audited) and was read by a new session, which
  launched nothing since that month's work was done.
- **Assistant without questions** (27 November, admitted under the
  freeze): one consent per ad-hoc command, "Without questions" in
  `administrator` (`[chat] unattended`); `ct-test` (`mcp chat adhoc
  negative`) on the three; with Claude on a Windows node, on and off.
- **Admitted under the freeze since** (30 November, 1 December): the web
  for the assistant (`chat`, `mcp`, `negative` on the three, a real agent
  on the page), attachments (`chat-attachments`, a real agent), the output
  of the runs beside the chat (`chat-runs` on Debian; no real agent yet).
- **Refinements from field use** (11–18 December; `decisions.md` by
  topic): templates and workflows grouped by project, marks per inventory
  (schema 48); a workflow's forks, output detail and limit at launch
  (schema 49), its inventories to choose from (schema 50), a step's own
  values, its steps folding; `ct-test` of `workflows` and `schedules` on
  the three, scenarios `project-extract`, `workflow-inventories`,
  `workflow-graph`. Then a workflow run's projects held at one revision,
  and `runner_start` with the times in `run.result` (`runs` on the three,
  `measure-events`); the module `processes` (`windows.sh` on `win11`), a
  queue of its own for ad-hoc commands that only read, and the description
  of a template (schema 51, 20 December; unit and frontend tests, not yet
  in a browser); installed in production up to `87d070d`.
