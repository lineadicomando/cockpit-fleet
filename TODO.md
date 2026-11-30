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

To resume: `git status`, `git log origin/main..`; `make check` (899
backend, 319 frontend tests). Nothing decided is left: field use and
fixes. Done last (29 November): a general review of the code (security,
backend, assistant, frontend, packaging), its findings fixed, each with a
test (`[Unreleased]`, `Fixed` and `Security`); the documents checked
against the code and shortened, what they no longer need in `history/`.

## Open

- Suspected by that review, not confirmed: the Store page may put back an
  older listing when a `store.list` started before a reload ends after it
  (`StorePage.tsx`); a failed merge of a draft resets the paths chosen
  (`Drafts.tsx`).
- The frontend test "a page polls while its tab is shown, not while it is
  hidden" depends on timing: it failed once in CI (29 November).

## Integration

Last runs. 29 November, containers, the three distributions, after the
fixes of the review: the 22 scripts of `make ct-test` (all but `windows`,
`measure-events`, `load`) passed; `checks` on Fedora fails at times under
the load of another script (its notifications late, 947 s) and passes
alone (390 s). Earlier: `make ct-lifecycle` (from 0.3.0) on Debian; on the
VMs `netscan` on the three (`win11` up), `windows` on `deb13`; at
`0.4.0+82` `sandbox` with run D, `runs`, `workflows`, `schedules` on
`alma10`, the last three on `fed44` (SELinux enforcing, no denial); at
`0.4.0+96` `sandbox` with run D on `deb13`. 30 November,
after the fixes of the database's lock: `store`, `runs`, `schedules` in
containers on the three (`store` of AlmaLinux on the VM `alma10`). Not yet
on the VMs: the fixes of the review (`sandbox`, `runs` on `alma10`).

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
