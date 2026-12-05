# cockpit-fleet — plan

What is left. How each closed phase was shown:
`docs/architecture/acceptance.md`; a developer's workstation and lab VMs:
`CLAUDE.local.md` (not tracked).

## Status (5 December 2026)

Phases 0–24 closed; the freeze of features is suspended (`decisions.md`,
"Freeze of features"): refinements from field use, toward 1.0.0. Last
release 0.4.0 (18 November), then `[Unreleased]` of `CHANGELOG.md`;
`make release` only when asked. Last done: the order of a workflow's
steps in its form (`architecture/workflows.md`, "Order of the steps in
the form").

To resume: `git status`, `git log origin/main..`; `make check` (996
backend, 456 frontend tests; passed on 5 December, pushed with this file).

## Next

Each step designed in its architecture file first, then a commit.

- Filters and pages for Schedules and Notifications, as those of Resources
  (`architecture/interface.md`, "Long lists"; done for Resources on 5
  December).
- Production, when the user asks: the review of the Overview
  (`architecture/overview-page.md`) and of the bar of filters of Hosts,
  Assets and Runs (`architecture/interface.md`, "Long lists"); the grid's
  choice of an inventory not yet seen in a browser (the test setup has
  one). Checks keep their own filters.
- Files of a project extracted into a home (`architecture/terminal.md`,
  "A project's tools in a home"; works in production): a scenario of
  `test/browser/` for the dialog; in `win_edulab` (sibling repository)
  `docs/playbooks.md` to say `fleet project extract`, not `fleet file read`.
- `README.md` reviewed (the assistant given more room) and
  `docs/screenshots/` (25 October, light) made again in the dark theme,
  two uses of the chat among them, one with the panel of the runs' output,
  one with a workflow's graph. Data of `test/browser/setup/` only (public
  repository); the chat needs a real agent: a lab VM with one logged in.

## Open

- To see in the field (installed on 5 December): a workflow's graph with a
  real one (`win_edulab`: more than five layers fall back to the list), and
  its steps moved with the arrows of the form;
  tables of hosts a page at a time (scenario `host-lists`), whether 50 is
  the right default; checks turned off and paused over a closure
  (`checks-off`), and the Italian of their list; the variables of a
  workflow and the hosts a rescue let pass (a step of `win_edulab` with
  `wf_tolerant` and a PC off shows both); a run that fills the disk no
  longer gives "database is locked" (`architecture/backend.md`,
  "Database").
- Store page (read in the code, not reproduced): a poll of `store.list`
  started before a reload and ended after it puts back the older listing
  until the next poll (10 s); "Refresh" fixes it.
- Flaky once: the frontend test "a page polls while its tab is shown, not
  while it is hidden" (CI, 29 November); `store.sh`, "a listing answers
  unchanged to its token" (Debian, 3 December; likely the tick digesting a
  1.1 GB copy between the two listings).
- The plugin's frame alone reloaded within milliseconds of a message to
  the assistant (1 of 3 tries, Cockpit 337): "Server has closed the
  connection" until "Retry"; a reload of the whole page not tried.

## Integration

Last runs: `docs/history/tests.md`; known failures:
`architecture/tests.md`. Not yet on the lab's VMs (the containers passed
them on the three): under SELinux on `alma10` or `fed44`, `archive`,
`integrity` and `backup` (files the tick writes in the state directory and
`/var/backups`); `sandbox` on its own kernel (runs cannot list the
backups; also the fixes of the review of 29 November, with `runs`, on
`alma10`); `make ct-lifecycle` (a purge leaves the backups). On AlmaLinux
the nested podman of the container no longer builds the nodes' image
(kernel 7.3.6): `checks`, `cmdb`, `multihost`, `store` to look into, and
to run on `alma10`.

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
