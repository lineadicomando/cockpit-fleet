# cockpit-fleet — plan

What is left. How each closed phase was shown:
`docs/architecture/acceptance.md`; a developer's workstation and lab VMs:
`CLAUDE.local.md` (not tracked).

## Status (3 December 2026)

Phases 0–24 closed; the freeze of features that followed is suspended
(`decisions.md`, "Freeze of features"): field use in production asks for
refinements, toward 1.0.0. Last release 0.4.0 (18 November); since then
`[Unreleased]` of `CHANGELOG.md`. `make release` only when asked.

To resume: `git status`, `git log origin/main..`; `make check` (945
backend, 395 frontend tests; passed on 3 December, CI too at `a796cb9`).

## Next

- Seen in production, with the lab's PCs off and their checks turned off
  (the user, during the maintenance of 4 December): the review of the
  Overview (`decisions.md`, "Overview: figures that can be found again";
  `architecture/overview-page.md`) and the bar of filters of Hosts, Assets
  and Runs ("Filters of Hosts, Assets and Runs"; `architecture/interface.md`,
  "Long lists"). Then what the user asks to change; the grid's choice of an inventory not yet seen in a browser (the
  test setup has one inventory). Checks keep their own filters, to bring
  to the bar later if asked.
- Files of a project extracted to an administrator's home (decided 4
  December, `decisions.md`, "Files of a project in a home"): the case in
  mind is `tools/win_usb.sh` of `win_edulab`, a git project, run at the
  controller's terminal. To do:
  - `file.download` (and `file.list`, for an icon) give `executable`, the
    bit the checkout keeps (`_executable` in `files.py`).
  - `fleet project extract PROJECT PATH [--to DIR]`, a file or a directory
    (its tar through the `data` filter), into `DIR/<project>/<path>`;
    directories `0700`, files `0700` or `0600`; noted in
    `~/.local/state/cockpit-fleet/extracted.json` (project, path, target,
    sha256, revision). `fleet project extracted [--update]`: what is
    behind, then brought up to date showing what changes; a file changed
    in the home is skipped and said, never overwritten. Any `fleet`
    command says in one line when extracted files are behind.
  - The default `DIR` from `[projects] extract_dir` (`~/fleet`), which
    `fleet` reads as the user (`config.toml` is world-readable).
  - `FilesPage.tsx`: "Extract" beside "Download" and in the menu of the
    tree, a dialog with the target, the state (up to date, behind,
    changed here) and "Update"; it spawns `fleet` as the user
    (`--json`), the one place a component does not go through `call()`.
  - Docs: `architecture/files.md`, `terminal.md`, `fleet.1`, `install.md`
    (the key), `CHANGELOG` (`Added`); tests: backend (traversal, conflict,
    mode, a file changed here), component, `make ct-test` on the three.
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
  container (`checks-off`); to see in the field over a closure, and the
  Italian wording of the list read there.
- The variables of a workflow and the hosts a rescue let pass in a run's
  outcome (3 December): not yet seen in a browser with a real run (a step
  of `win_edulab` with `wf_tolerant` and a PC switched off shows both).
- Store page (`StorePage.tsx`, read in the code, not reproduced): a poll of
  `store.list` started before a reload and ended after it puts back the
  older listing until the next poll (10 s); "Refresh" makes it reachable.
- To see in the field: a run that fills the disk (an image built in the
  store) no longer gives "database is locked"
  (`docs/architecture/backend.md`, "Database").
- Flaky once: the frontend test "a page polls while its tab is shown, not
  while it is hidden" (CI, 29 November); `store.sh`, "a listing answers
  unchanged to its token" (Debian, 3 December; likely the tick taking the
  digest of a 1.1 GB copy between the two listings).
- The plugin's frame alone reloaded within milliseconds of a message to
  the assistant (text only, 1 of 3 tries, Cockpit 337) said "Server has
  closed the connection" until "Retry"; a reload of the whole page not tried.

## Integration

`make ct-test` on 3 December, after the review of the Overview: all 22 on
Fedora (`checks` included); on Debian `runs` and `checks`, all 22 earlier
that day; on AlmaLinux 18, the four that need the nodes (`checks`, `cmdb`,
`multihost`, `store`) failing because the nested podman of its container no
longer builds the nodes' image (overlay with `userxattr`: invalid argument,
kernel 7.3.6): to look into, and those four there on the VM. Not yet on the
VMs: the fixes of the review of 29 November (`sandbox`, `runs` on
`alma10`). Known failures: `docs/architecture/tests.md`; earlier runs:
`docs/history/tests.md`.

## Future

Only if field use asks for one.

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
