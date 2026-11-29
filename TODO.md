# cockpit-fleet — plan

What is left. How each closed phase was shown:
`docs/architecture/acceptance.md`; a developer's workstation and lab VMs:
`CLAUDE.local.md` (not tracked).

## Status (29 November 2026)

Phases 0–24 closed, and the assistant without questions. 21–24 were the
last to add features (`decisions.md`, "Freeze of features"): since then
fixes, minor changes (refinements of what exists) and field use, toward
1.0.0. Last release 0.4.0 (18 November); since then `[Unreleased]` of
`CHANGELOG.md`. `make release` only when asked.

To resume: `git status`, `git log origin/main..`; `make check` (888
backend, 285 frontend tests). Next: the renaming below. The review of
the interface (28–29 November, its steps in `[Unreleased]`) is done, and
`fleet-unit` opens no PAM session (`decisions.md`).

## Minor changes decided

- **Rename `overview.md` and `dashboard.md`** (`docs/architecture/`;
  decided 29 November): "Overview and security model" (what `CLAUDE.md`'s
  rules cite) and "The Overview" page (`overview.get`) are taken for each
  other, and a search for one finds the other. The names proposed:
  `security-model.md` for the first (and where its parts and flow go),
  `overview-page.md` for the second, neither to be taken for
  `docs/security.md`. To do with it: the references (7 to `overview.md` in
  5 files, 5 to `dashboard.md` in 4), `docs/history/overview.md` and
  `dashboard.md`, sections cited by name, links from installed documents
  and from the README on GitHub; released packages keep the old names, so
  a line at the old path on GitHub, if needed, points to the new one.

## Integration

Last runs. 29 November, containers, the three distributions: the 22
scripts of `make ct-test` (all but `windows`, `measure-events`, `load`;
`checks` on Fedora failed once under the load of another script and passed
alone). Earlier: `make ct-lifecycle` (from 0.3.0) on Debian; on the VMs
`netscan` on the three (`win11` up), `windows` on `deb13`; at `0.4.0+82`
`sandbox` with run D, `runs`, `workflows`, `schedules` on `alma10`, the
last three on `fed44` (SELinux enforcing, no denial); at `0.4.0+96`
`sandbox` with run D on `deb13`.

## Future

After the freeze, only if field use shows one blocking.

- Ad-hoc commands: sets of variables chosen for one (today the inventory's).
- External triggers (git webhooks, auto-remediation); `ansible-pull` for
  very large fleets.
- Secrets on OpenBao or Bitwarden; export to Prometheus or InfluxDB.
- Execution environments in containers; other controller distributions.
- A limit on the rows of state changes (off by default).
- Store: credentials for downloads, parts kept for some projects.
- Overview: a filter by inventory.
