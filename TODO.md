# cockpit-fleet — plan

What is left. How each closed phase was shown:
`docs/architecture/acceptance.md`; a developer's workstation and lab VMs:
`CLAUDE.local.md` (not tracked).

## Status (30 November 2026)

Phases 0–24 closed, and the assistant without questions. 21–24 were the
last to add features (`decisions.md`, "Freeze of features"): since then
fixes, minor changes (refinements of what exists) and field use, toward
1.0.0. Last release 0.4.0 (18 November); since then `[Unreleased]` of
`CHANGELOG.md`. `make release` only when asked.

To resume: `git status`, `git log origin/main..`; `make check` (914
backend, 352 frontend tests). The attachments of the assistant are done and
tried with a real agent (1 December, `docs/history/chat.md`). Under way:
the web for the assistant (`decisions.md`): done in Fleet (`chat`, `mcp`,
`negative` passed on the three on 30 November; tried from the page of a
controller with a real agent the same day), and outside this repository:
the role `uup_wim` of `win_workman` and the skill `win-edulab-wim-repair`
of `win_edulab`, tried on the lab's Windows VM (1 December,
`docs/history/chat.md`). Left: a release of `win_workman` and its pin in
`win_edulab`, and the whole way from the chat of a controller.

## Open

- Store page (`StorePage.tsx`, read in the code, not reproduced): a poll of
  `store.list` started before a reload and ended after it puts back the
  older listing until the next poll (10 s); "Refresh" makes it reachable.
- Suspected, not confirmed: a failed merge of a draft resets the paths
  chosen (`Drafts.tsx`).
- To see in the field: a run that fills the disk (an image built in the
  store) no longer gives "database is locked"
  (`docs/architecture/backend.md`, "Database").
- The frontend test "a page polls while its tab is shown, not while it is
  hidden" depends on timing: it failed once in CI (29 November).

- The plugin's frame alone reloaded within milliseconds of a message to
  the assistant (text only, 1 of 3 tries, Cockpit 337) said "Server has
  closed the connection" until "Retry"; a reload of the whole page not tried.

## To do

- The output of the runs beside the chat (`decisions.md`): done, the output
  of a run taken out of its page (`lib/run-output.ts`, `Output.tsx`). Next:
  the panel (`ChatRunPanel.tsx`) with its tests; a scenario `chat-runs` in a
  browser, at three widths, splitter and keyboard included; the documents.
- `README.md` reviewed, the assistant given more room (last but one of the
  list today, in no screenshot), and the screenshots of `docs/screenshots/`
  (25 October, light theme) made again in the dark theme, with at least two
  different uses of the chat among them. Data of a test setup only
  (`setup/*.sh`): the repository is public. The chat needs a real agent: the
  one of the tests has no model behind it. After the panel above.

## Integration

The 22 scripts of `make ct-test` passed on the three on 29 November (`checks`
on Fedora only when run alone); on 30 November, after the fixes of the database's lock, `store`, `runs` and
`schedules` (`store` of AlmaLinux on the VM). Not yet on the VMs: the fixes
of the review of 29 November (`sandbox`, `runs` on `alma10`). Known
failures: `docs/architecture/tests.md`; earlier runs: `docs/history/tests.md`.

## Future

After the freeze, only if field use shows one blocking.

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
- Overview: a filter by inventory.
