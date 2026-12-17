# cockpit-fleet — plan

What is left. How each closed phase was shown:
`docs/architecture/acceptance.md`; a developer's workstation and lab VMs:
`CLAUDE.local.md` (not tracked).

## Status (11 December 2026)

Phases 0–24 closed; the freeze of features is suspended (`decisions.md`,
"Freeze of features"): refinements from field use, toward 1.0.0. Last
release 0.4.0 (18 November); the next is 0.5.0 (`[Unreleased]` has Added
and Breaking), `make release` only when asked. The history was rewritten
on 10 and 11 December: a clone made before must be cloned again, never
pushed from.

Last done (11 December): job templates and workflows grouped by project
by default, a mark per inventory for the last run there, the inventory in
the title of a template's launch form (`decisions.md`, "Job templates
list"); everything on `main` up to that installed in production (schema
48). Then the scenario `project-extract` for the dialog of extracting a
project's files, and every scenario of a container brought up to the
interface and passed (`history/tests.md`).

Then (11 December): forks, output detail and a host limit for every step
of a workflow, as its defaults, at launch and in a schedule (schema 49;
`decisions.md`, "Values of a workflow at launch"); `ct-test` of
`workflows` and `schedules` on the three. Then (12 December): a workflow
may list the inventories a launch chooses from (schema 50; `decisions.md`,
"Inventories of a workflow"); `ct-test` of `workflows` and `schedules` on
the three, the new scenario `workflow-inventories` passed. Then (15 December): forks and output detail of a step's own,
which win over the workflow's and the launch's (`decisions.md`, "Values of
a step of a workflow"; no schema change); `ct-test` of `workflows` and
`schedules` on the three. Then (15 December): the steps of a workflow
fold in its form (`decisions.md`, "Folding a workflow's steps"); the
scenarios `workflow-inventories` and `workflow-graph` passed. Everything
on `main` up to that installed in production (15 December, schema 50).

To resume: `git status`, `git log origin/main..`; `make check` (1024
backend, 508 frontend tests); `ct-test` on the three on 10 December;
`make browser-test`, the 13 scenarios of a container, on 11 December
(`workflow-inventories`, the 14th, on 12 December).

## Next

Each step designed in its architecture file first, then a commit. Nothing
planned: what field use asks for (below).

- "Assistance" on a run that seems stuck (`architecture/chat-page.md`, "A
  run that seems stuck: what is to come"): the button on a run running is
  done (14 December); next, `runner_start` and the times in `run.result`;
  then the module `processes` (Linux and Windows) and the lane of
  diagnostic ad-hoc commands.
- A workflow's steps at different revisions of a project (field use, 17
  December: a `win_edulab` workflow crossed a sync, its `wu_resume` ran at
  one commit and `wu_pause` at the next, so a pair of steps meant to work
  together did not, and a PC was left unpaused). Each step copies the
  project's tree as it is when it starts; `project.sync` does not wait for
  runs, and a managed or local project changes at any time. Two steps:
  - First (a minor change): the revision beside each step in the view of a
    workflow run (`workflow.progress` already gives it, through
    `run_row`), a warning when steps of one project ran at different
    revisions; the limit in `limits.md`, "Workflows".
  - Then, to decide here first (`decisions.md`): the project (and its
    collections) copied once at the workflow's launch into its run's
    directory, its steps copying from there, as the run already holds a
    copy of its graph. Open: whether a resume after a fix keeps the
    launch's revision or takes the new one; a copy per project for a
    workflow whose steps are of several; the space kept while it runs.
    A sync waiting for workflows under way was considered and set aside:
    it holds up an urgent fix and does not cover managed or local projects.

## Open: to see in the field

Installed in production; what to watch for.

- Runs with warnings (a `win_edulab` workflow with `wf_tolerant` and a PC
  off ends "Con avvisi", seen on 11 December): its steps framed yellow, a
  rule on `warned`; whether `ignore_errors` in real playbooks gives false
  alarms (then a signal of the playbook's own: `architecture/warnings.md`,
  "Left out"); the workflow's variables and the hosts a rescue let pass.
- Templates and workflows by project, their marks per inventory, not yet
  seen in a browser (`labs-launch` has a template on two labs).
- The review of the Overview (`architecture/overview-page.md`) and of the
  bar of filters of Hosts, Assets and Runs (`architecture/interface.md`,
  "Long lists"); the grid's choice of an inventory; the menu of
  inventories of Runs. Checks keep their own filters.
- A real workflow's graph (more than five layers fall back to the list)
  and its steps moved with the form's arrows; checks turned off and paused
  over a closure (`checks-off`) and the Italian of their list; no
  "database is locked" on a full disk (`architecture/backend.md`,
  "Database").
- The plugin's frame reloading on a message to the assistant: seen once
  on 1 December, not since (`history/chat.md`); if again, the browser's
  console and the journal.

- The values of a workflow at launch: the limit on a real workflow of
  `win_edulab`, its `wf_report` step marked to ignore it; how Ansible takes
  `hosts: localhost` under a limit there.

## Integration

Last runs: `docs/history/tests.md`; known failures:
`architecture/tests.md`. Nothing waits for the lab's VMs.

## Future

Only if field use asks for one.

- Ad-hoc commands: sets of variables chosen for one (today the inventory's).
- External triggers (git webhooks, auto-remediation); `ansible-pull` for
  very large fleets.
- PDFs for the assistant: whether a later adapter (0.113.0 in November;
  0.89.1 drops blob resources) takes them and what raising it costs; else
  their text or pages read in the browser or on the controller.
- Secrets on OpenBao or Bitwarden; export to Prometheus or InfluxDB.
- Execution environments in containers; other controller distributions.
- A limit on the rows of state changes (off by default).
- Store: credentials for downloads, parts kept for some projects;
  "Extract" of an ISO or an archive into the store (zip and tar from the
  standard library; a Windows ISO is UDF only: `7z` or a reader of our
  own), a person's action, not an agent's tool (2 December).
- Overview: a filter by inventory.
