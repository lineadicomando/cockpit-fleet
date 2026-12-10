# cockpit-fleet — plan

What is left. How each closed phase was shown:
`docs/architecture/acceptance.md`; a developer's workstation and lab VMs:
`CLAUDE.local.md` (not tracked).

## Status (9 December 2026)

Phases 0–24 closed; the freeze of features is suspended (`decisions.md`,
"Freeze of features"): refinements from field use, toward 1.0.0. Last
release 0.4.0 (18 November); the next is 0.5.0 (`[Unreleased]` has Added
and Breaking), `make release` only when asked. Last done: runs filtered by
inventory (`architecture/interface.md`, "Long lists"; schema 47), installed
in production on 9 December; before it, the documents checked against the
code and `README.md` with its screenshots made again (6 December).

To resume: `git status`, `git log origin/main..`; `make check` (996
backend, 475 frontend tests; passed on 9 December, CI green on `bc98276`).

## Next

Each step designed in its architecture file first, then a commit.

- **Runs with warnings** (`architecture/warnings.md`, designed on 10
  December; `decisions.md`, "Runs with warnings"). A commit per step,
  each with its tests and its line under `[Unreleased]` (Added):
  1. Backend of a run: migration 48 (`runs.warnings`, old runs from
     their `stats`), `jobs.warned`, `_collect`, `run_row`, `run.list`
     `outcome=warning`; `test_db`, `test_phase2`.
  2. Workflows: the count at the end of `_advance` (steps with warnings,
     failures a link handled), `workflow.list`'s last runs; `test_workflows`.
  3. Notifications: event `warned`, its words, the payload, the rule's
     form; `test_notify`, `notify.sh`.
  4. Interface: `RunStatusLabel` on the run, `stepOutcome`,
     `stepsSummary`, `stepFollowed`, the filters of runs, templates and
     workflows; `po/it.po` ("Con avvisi"); frontend tests.
  5. Terminal and assistant: the line printed, exit 0; the agent's
     instructions; `test_terminal`.
  6. Documents for administrators (`projects.md`: `failed_when: false`
     for probes, `wf_report.yaml` stays the stricter choice) and the
     architecture files the steps touched (`jobs.md`, `workflows.md`,
     `notifications.md`, `interface.md`), `warnings.md` no longer "not
     built"; `runs.sh` with a `rescue` and an `ignore_errors`; `make
     ct-test` on the three; a scenario of `test/browser/` for the label
     and the steps framed yellow.
  7. Field: a workflow of `win_edulab` with `wf_tolerant` and a PC off,
     in production when the user asks.

- Production, when the user asks: the review of the Overview
  (`architecture/overview-page.md`) and of the bar of filters of Hosts,
  Assets and Runs (`architecture/interface.md`, "Long lists"); the grid's
  choice of an inventory not yet seen in a browser (the test setup has
  one); the new menu of inventories of Runs. Checks keep their own filters.
- Files of a project extracted into a home (`architecture/terminal.md`,
  "A project's tools in a home"; works in production): a scenario of
  `test/browser/` for the dialog; in `win_edulab` (sibling repository)
  `docs/playbooks.md` to say `fleet project extract`, not `fleet file read`.

## Open

- To see in the field (installed on 9 December): a workflow's graph with a
  real one (`win_edulab`: more than five layers fall back to the list), and
  its steps moved with the arrows of the form;
  tables of hosts a page at a time (scenario `host-lists`), whether 50 is
  the right default; checks turned off and paused over a closure
  (`checks-off`), and the Italian of their list; the variables of a
  workflow and the hosts a rescue let pass (a step of `win_edulab` with
  `wf_tolerant` and a PC off shows both); a run that fills the disk no
  longer gives "database is locked" (`architecture/backend.md`,
  "Database"); whether the plugin's frame ever reloads again on a message
  to the assistant (seen once on 1 December, not reproduced since:
  `history/chat.md`), and then the browser's console and the journal.

## Integration

Last runs: `docs/history/tests.md`; known failures:
`architecture/tests.md`. Nothing waits for the lab's VMs.

## Future

Only if field use asks for one.

- Ad-hoc commands: sets of variables chosen for one (today the inventory's).
- External triggers (git webhooks, auto-remediation); `ansible-pull` for
  very large fleets.
- PDFs for the assistant, a study of its own: whether a later adapter
  (0.113.0 in November; 0.89.1 drops blob resources) takes them and what
  raising it costs; else their text or pages read in the browser or on the
  controller; size, tokens, what a replay shows.
- Secrets on OpenBao or Bitwarden; export to Prometheus or InfluxDB.
- Execution environments in containers; other controller distributions.
- A limit on the rows of state changes (off by default).
- Store: credentials for downloads, parts kept for some projects.
- Store: "Extract" on an ISO or an archive, into the store (drivers in a
  zip, `sources/install.wim` from a Windows ISO): zip and tar from the
  standard library; a Windows ISO is UDF only, so `7z` on the controller
  or a reader of our own. A person's action: the store's writes are no
  tools for agents, whose way stays a playbook (2 December).
- Overview: a filter by inventory.
