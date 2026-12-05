# cockpit-fleet — plan

What is left. How each closed phase was shown:
`docs/architecture/acceptance.md`; a developer's workstation and lab VMs:
`CLAUDE.local.md` (not tracked).

## Status (5 December 2026)

Phases 0–24 closed; the freeze of features is suspended (`decisions.md`,
"Freeze of features"): refinements from field use, toward 1.0.0. Last
release 0.4.0 (18 November), then `[Unreleased]` of `CHANGELOG.md`;
`make release` only when asked.

To resume: `git status`, `git log origin/main..`; `make check` (996
backend, 426 frontend tests; passed on 5 December, pushed with this file).

## Next

In this order; each step designed in its architecture file first, then a
commit.

1. The database's upkeep (`architecture/maintenance.md`):
   1. The archive of old runs, state changes and audit ("The archive"):
      done, `archive.sh` passed in containers on the three, the System
      tab's section in a browser (scenario `system-archive`). The
      integrity check ("Integrity"): done, `integrity.sh` in containers on
      the three, scenario `system-integrity`. Left for both, under SELinux
      on `alma10` or `fed44`: `archive.sh` and `integrity.sh` (the files
      the tick writes in the state directory).
   2. A backup made by the controller itself ("Backups"): done,
      `backup.sh` and `sandbox.sh` (runs cannot list the backups) in
      containers on the three, scenario `system-backup`. Left: on the
      VMs, `backup.sh` under SELinux (the tick writes `/var/backups`) and
      `sandbox.sh` on its own kernel.
   3. A `VACUUM` on request ("Compacting on request"): done, tested in
      units and in `integrity.sh` in containers on the three.
2. Smaller items left:
   - Production, when the user asks: the review of the Overview
     (`architecture/overview-page.md`) and of the bar of filters of Hosts,
     Assets and Runs (`architecture/interface.md`, "Long lists"). The
     grid's choice of an inventory not yet seen in a browser (the test
     setup has one). Checks keep their own filters.
   - Files of a project extracted into a home (`architecture/terminal.md`,
     "A project's tools in a home"), in production: a scenario of
     `test/browser/` for the dialog; in `win_edulab` (sibling repository)
     `docs/playbooks.md` to say `fleet project extract` instead of
     `fleet file read`, once its project is synced.
   - `README.md` reviewed (the assistant given more room) and
     `docs/screenshots/` (25 October, light theme) made again in the dark
     theme, two uses of the chat among them, one with the panel of the
     runs' output. Data of `test/browser/setup/` only (public repository);
     the chat needs a real agent: a lab VM with one logged in.
   - The output of the runs beside the chat (`architecture/chat-page.md`):
     to see in the field in Firefox (a workflow's steps and the output of
     one seen in a container, scenario `chat-runs`).
   - The web for the assistant: a release of `win_workman` (role
     `uup_wim`), its pin in `win_edulab` (skill `win-edulab-wim-repair`),
     then the whole way from the chat of a controller (so far by parts,
     `history/chat.md`).
3. The graph of a workflow (`decisions.md`, "Graph of a workflow";
   `architecture/workflows.md`, "The interface", for what is there now):
   1. Its layout, a pure function of `workflow.ts`: a layer and a place in
      it for each step, empty places where a link crosses a layer, places
      ordered to cross less (barycentres); tests.
   2. The graph on the run's page, where it fits: cards in a CSS grid,
      arrows in an SVG over it measured from the cards (`aria-hidden`), a
      link's condition by its stroke and a mark; the list of layers
      elsewhere (the chat's panel).
   3. In a run, the links taken, left and still waiting.
   4. The same graph as the preview of the workflow's form; a step's card
      leads to its fields. A scenario of `test/browser/` with a branched
      workflow, both themes; the limit gone from `limits.md` ("Workflows").

## Open

- To see in the field: checks turned off and paused over a closure (seen
  in a container, `checks-off`), and the Italian of their list; the
  variables of a workflow and the hosts a rescue let pass (a step of
  `win_edulab` with `wf_tolerant` and a PC off shows both); a run that
  fills the disk no longer gives "database is locked"
  (`architecture/backend.md`, "Database").
- Store page (read in the code, not reproduced): a poll of `store.list`
  started before a reload and ended after it puts back the older listing
  until the next poll (10 s); “Refresh” fixes it.
- Flaky once: the frontend test "a page polls while its tab is shown, not
  while it is hidden" (CI, 29 November); `store.sh`, "a listing answers
  unchanged to its token" (Debian, 3 December; likely the tick digesting a
  1.1 GB copy between the two listings).
- The plugin's frame alone reloaded within milliseconds of a message to
  the assistant (1 of 3 tries, Cockpit 337): "Server has closed the
  connection" until "Retry"; a reload of the whole page not tried.

## Integration

Last runs: `docs/history/tests.md`; known failures:
`architecture/tests.md`. On AlmaLinux the nested podman of the container no
longer builds the nodes' image (kernel 7.3.6): `checks`, `cmdb`,
`multihost`, `store` to look into, and to run on `alma10`. Not yet on the
VMs: the fixes of the review of 29 November (`sandbox`, `runs` on
`alma10`).

## Future

Only if field use asks for one.

- After 1.0.0, if use misses it: editing a workflow by dragging arrows in
  its graph (`decisions.md`, "Graph of a workflow"), with a way by the
  keyboard as good.
- Ad-hoc commands: sets of variables chosen for one (today the inventory's).
- External triggers (git webhooks, auto-remediation); `ansible-pull` for
  very large fleets.
- PDFs for the assistant: a study of its own. Whether a later adapter
  (0.113.0 in November; 0.89.1 drops blob resources) takes them, and what
  raising it costs; else their text or pages read in the browser or on the
  controller; size, cost in tokens, what is shown on a replay.
- Secrets on OpenBao or Bitwarden; export to Prometheus or InfluxDB.
- Execution environments in containers; other controller distributions.
- A limit on the rows of state changes (off by default).
- Store: credentials for downloads, parts kept for some projects.
- Store: "Extract" on an ISO or an archive, into the store (drivers in a
  zip, `sources/install.wim` from a Windows ISO). zip and tar from the
  standard library; a Windows ISO is UDF only, so `7z` on the controller
  or a reader of our own. A person's action: the store's writes are no
  tools for agents, whose way stays a playbook (2 December).
- Overview: a filter by inventory.
