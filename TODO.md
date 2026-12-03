# cockpit-fleet — plan

What is left. How each closed phase was shown:
`docs/architecture/acceptance.md`; a developer's workstation and lab VMs:
`CLAUDE.local.md` (not tracked).

## Status (3 December 2026)

Phases 0–24 closed. After 21–24 features were frozen (`decisions.md`,
"Freeze of features"), then the freeze was suspended (3 December): field
use in production asks for refinements and features, toward 1.0.0.
Last release 0.4.0 (18 November); since then `[Unreleased]` of
`CHANGELOG.md`. `make release` only when asked.

To resume: `git status`, `git log origin/main..`; `make check` (933
backend, 372 frontend tests; passed on 3 December, CI too).

## Next

- Review of the Overview (3 December, `decisions.md`, "Overview: figures
  that can be found again"). Field use: no figure of the page could be
  found again in the section its link opens. A (each figure leads to the
  list whose total it is; a host that cannot be reached is no open
  problem) done 3 December: `architecture/overview-page.md`. Then, in
  order, a commit each:
  - B. Figures that count the right thing: open problems split into
    those acknowledged, in maintenance or paused; the hosts that cannot be
    reached in grey on the Overview too; the ring by hard state,
    "checks on N hosts", a sentence when one state is all of it.
  - C. The page: a card "To do" first (as Cockpit's Health card:
    sentences with links, the worst first); a definition on each figure,
    the window named where it counts and its toggle beside those cards;
    "failed in 7 of 28 runs" for a host that fails most.
  - D. Assets: the filter by updates came with A, the column and a host's
    updates were there; what field use still asks for, if anything.
  - E. Seen in production with the lab's PCs off.

- `README.md` reviewed, the assistant given more room (last but one of the
  list today, in no screenshot), and the screenshots of `docs/screenshots/`
  (25 October, light theme) made again in the dark theme, with at least two
  different uses of the chat among them, its panel of the runs' output in
  one. Data of a test setup only (`test/browser/setup/`): the repository is
  public. The chat needs a real agent (the one of the tests has no model):
  a VM of the lab with one logged in.
- The output of the runs beside the chat (`architecture/chat-page.md`): to
  see in the field in Firefox and with the steps of a workflow.
- The web for the assistant: a release of `win_workman` (role `uup_wim`)
  and its pin in `win_edulab` (skill `win-edulab-wim-repair`), then the
  whole way from the chat of a controller (so far by parts,
  `docs/history/chat.md`).

## Open

- Checks turned off and paused (3 December): seen in a browser in a
  container (`checks-off`); to see in the field, with the lab PCs off over
  a closure, and the Italian wording of the list read there.

- The variables of a workflow and the hosts a rescue let pass in a run's
  outcome (3 December): not yet seen in a browser with a real run (a step
  of `win_edulab` with `wf_tolerant` and a PC switched off shows both);
  `workflows.sh` not yet on Fedora and AlmaLinux.

- Store page (`StorePage.tsx`, read in the code, not reproduced): a poll of
  `store.list` started before a reload and ended after it puts back the
  older listing until the next poll (10 s); "Refresh" makes it reachable.
- To see in the field: a run that fills the disk (an image built in the
  store) no longer gives "database is locked"
  (`docs/architecture/backend.md`, "Database").
- The frontend test "a page polls while its tab is shown, not while it is
  hidden" depends on timing: it failed once in CI (29 November).
- `store.sh`, "a listing answers unchanged to its token", failed once on
  Debian in a container (3 December), passed when run again: likely the
  tick taking the digest of the 1.1 GB copy between the two listings.
- The plugin's frame alone reloaded within milliseconds of a message to
  the assistant (text only, 1 of 3 tries, Cockpit 337) said "Server has
  closed the connection" until "Retry"; a reload of the whole page not tried.

## Integration

The 22 scripts of `make ct-test` passed on the three on 29 November
(`checks` on Fedora only when run alone); on 30 November, after the fixes
of the database's lock, `store`, `runs` and `schedules` (`store` of
AlmaLinux on the VM). Not yet on the VMs: the fixes of the review of 29
November (`sandbox`, `runs` on `alma10`). `workflows.sh` with the
variables of a workflow: Debian only, in a container (3 December). After
the checks turned off and paused (3 December): all 22 on Debian and Fedora;
on AlmaLinux 18, the four that need the nodes (`checks`, `cmdb`,
`multihost`, `store`) failing because the nested podman of its container no
longer builds the nodes' image (overlay with `userxattr`: invalid argument,
on kernel 7.3.6); to look into, and `checks` there on the VM. Known failures:
`docs/architecture/tests.md`; earlier runs: `docs/history/tests.md`.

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
- Store: "Extract" on an ISO or an archive, into the store (drivers in a
  zip, `sources/install.wim` from a Windows ISO). zip and tar from the
  standard library; a Windows ISO is UDF only, so `7z` on the controller
  or a reader of our own. A person's action: the store's writes are no
  tools for agents, whose way stays a playbook (2 December).
- Overview: a filter by inventory.
