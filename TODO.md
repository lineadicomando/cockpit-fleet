# cockpit-fleet — plan

What is left. How each closed phase was shown:
`docs/architecture/acceptance.md`; a developer's workstation and lab VMs:
`CLAUDE.local.md` (not tracked).

## Status (10 December 2026)

Phases 0–24 closed; the freeze of features is suspended (`decisions.md`,
"Freeze of features"): refinements from field use, toward 1.0.0. Last
release 0.4.0 (18 November); the next is 0.5.0 (`[Unreleased]` has Added
and Breaking), `make release` only when asked.

Last done (10 December): runs with warnings (`architecture/warnings.md`;
schema 48, not yet in production, where schema 47 runs since 9 December);
its migration fixed for SQLite 3.46 (`5811b9f`, CI had been red since
`852d00d`); a review of the documentation against the code, the user
guides completed (schedules and notifications in `install.md`, workflows
and the store in `projects.md`, the README's list of features).

To resume: `git status`, `git log origin/main..`; `make check` (1006
backend, 479 frontend tests); `ct-test` on the three on 10 December; CI
green on `5811b9f`.

## Next

Each step designed in its architecture file first, then a commit.

- Production, when the user asks: runs with warnings; the review of the
  Overview (`architecture/overview-page.md`) and of the bar of filters of
  Hosts, Assets and Runs (`architecture/interface.md`, "Long lists"); the
  grid's choice of an inventory, not yet seen in a browser (the test setup
  has one); the menu of inventories of Runs. Checks keep their own filters.
- Files of a project extracted into a home (`architecture/terminal.md`,
  "A project's tools in a home"; works in production): a scenario of
  `test/browser/` for the dialog; in `win_edulab` (sibling repository)
  `docs/playbooks.md` to say `fleet project extract`, not `fleet file read`.

## Open: to see in the field

- Runs with warnings, once installed: a `win_edulab` workflow with
  `wf_tolerant` and a PC off ends "Con avvisi", its steps framed yellow, a
  rule on `warned`; whether `ignore_errors` in real playbooks gives false
  alarms (then a signal of the playbook's own: `architecture/warnings.md`,
  "Left out"). The same run shows the workflow's variables and the hosts a
  rescue let pass.
- Installed on 9 December: a real workflow's graph (more than five layers
  fall back to the list) and its steps moved with the form's arrows; hosts
  a page at a time (scenario `host-lists`; is 50 right?); checks turned off
  and paused over a closure (`checks-off`) and the Italian of their list;
  no "database is locked" on a full disk (`architecture/backend.md`,
  "Database").
- The plugin's frame reloading on a message to the assistant: seen once
  on 1 December, not since (`history/chat.md`); if again, the browser's
  console and the journal.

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
