# Packaging

The `.deb` is built in a Debian 13 container (`make deb`, output in `deb/`)
and checked with lintian; `scripts/build-deb.sh --native` does the same on a
Debian 13 system. The `.rpm` for Fedora 44 and AlmaLinux 10 comes from
`packaging/cockpit-fleet.spec`, built in a container of each (`make rpm`,
output in `rpm/`; `scripts/build-rpm.sh --native` on the system it runs on)
and checked with rpmlint, whose exceptions are in
`packaging/cockpit-fleet.rpmlintrc`, each with its reason. The frontend
bundle is built beforehand with npm, since the package build has no network.

Both install the same files through `make install-files`: the bundle into
Cockpit's directory; the Python package into `/usr/lib/cockpit-fleet`;
`backend/libexec/*` (`fleetctl`, `fleet-run`, `fleet-unit`, `fleet-secret`,
`fleet-askpass`, `fleet-mcp`, `fleet-chat`) into `/usr/libexec/cockpit-fleet`;
`fleet` into `/usr/bin` with its bash completion and manual; the bundled
collection and the starters into `/usr/share/cockpit-fleet`; the units, the
slice, the sudoers file, `config.toml`, and the `sysusers.d` (the account and
the role groups) and `tmpfiles.d` (state, backup and secret directories) files. Of the
units only `cockpit-fleet-scheduler.timer` and `cockpit-fleet-notify.path` are
enabled and started (on rpm through `system/cockpit-fleet.preset` and `%post`,
on the first install). rpm 4.19 creates the account and groups from the
`sysusers.d` file before installing the files that belong to them; the rpm also
owns the directories `tmpfiles.d` creates, with the same modes, but
`/var/backups/cockpit-fleet`.

Both depend on `cockpit-bridge` ≥ 337, `ansible-core` ≥ 2.16, Python ≥
3.12, systemd ≥ 257 (`PrivatePIDs`), sudo, git and the OpenSSH client;
they recommend `ansible` and `sshpass`, and suggest `ansible-lint`
(`debian/control`, the spec).

The documentation installed is `README.md`, `SECURITY.md`, `CHANGELOG.md`
and `docs/`, less the screenshots, `decisions.md` and `history/`, to which
the documents link by their GitHub address (as to `TODO.md`). On Debian
`CHANGELOG.md` is copied after `dh_installchangelogs`, which would otherwise
install it as a native package's changelog in place of `debian/changelog`
(lintian refuses that).

**Versions.** A package carries its version in what it installs, so that a
controller says which build it runs. At a release tag that is `X.Y.Z`.
Between releases `scripts/version.sh` derives it from `git describe`:
`0.1.0+3.gabc1234` for dpkg, `0.1.0^3.gabc1234` for rpm (commits since the
tag, the commit, `.dirty` for uncommitted changes). Both sort above `0.1.0`
and below `0.1.1`, so moving to the next release or a later build is an
upgrade, not a reinstall. The build scripts write it into their copy of the
tree (`__init__.py`, an entry of `debian/changelog` or `%changelog`), never
into the repository; a building container has no git, so the host passes
`FLEET_DESCRIBE`. The Overview shows a build as `0.1.0-3-gabc1234`.

**Upgrade, removal, purge.** An upgrade keeps the database, the projects,
the secrets and a changed configuration (a conffile on Debian,
`%config(noreplace)` with an `.rpmnew` beside it on rpm), restarts the timer
and the path unit, and leaves a running run alone: it keeps its unit and is
recorded when it ends. The database migrates on the first backend call that
opens it, which the timer makes within a minute. Removal stops what the
package's programs would no longer serve: running runs (recorded failed,
their units reset so as not to leave the system degraded), the scheduler,
a delivery of notifications, the slice of the runs (`prerm` of the `.deb`,
with a lintian override since only a pattern names those units; `%preun`).
Data, secrets and configuration stay; dnf removes the directories it owns
that are empty and saves a changed `config.toml` as `.rpmsave`. On AlmaLinux
10 removed units stay loaded until a reload, so `%postun` reloads systemd.
`purge` of the `.deb` also deletes `/var/lib/cockpit-fleet`,
`/etc/cockpit-fleet` (the secrets with it) and `/run/cockpit-fleet` (a disk
mounted on one is emptied and stays, with a warning); rpm has no purge
([install.md](../install.md) says what to delete). The controller's backups
(`/var/backups/cockpit-fleet`) stay on both, and so do the account and
groups: files elsewhere (a directory of local projects) may belong to them.

`make ct-lifecycle DISTRO=… OLD=…` (`scripts/ct-lifecycle.sh`) checks all of
it, running `test/integration/lifecycle.sh` in a container where the package
was never installed: a package from an older commit (default the latest tag),
its version set below the current one, installed and used (a project, an
inventory, a secret, templates, a schedule, a run); the current package
installed over it with a run going; removal with a run going, reinstall,
purge. On Debian it removes the images' `policy-rc.d`, which forbids
starting services. `CT_OLD_VERSION`, `CT_KEEP_PACKAGES`: [tests.md](tests.md).

## Releases

Only when the user asks: `make release` (`scripts/release.mjs`) on a clean
`main`. It runs the checks, computes the version from the kinds of change
under `[Unreleased]` of `CHANGELOG.md` (`make next-version` says it
beforehand; `VERSION=X.Y.Z` can only go higher), moves those entries under
`## [X.Y.Z] - YYYY-MM-DD` with the links at the end of the file, sets the
version in the files that carry it (`backend/cockpit_fleet/__init__.py`,
`package.json`, `package-lock.json`, the collection's `galaxy.yml`, the
spec's `Version:` and `%changelog`, `debian/changelog`; listed in
`scripts/versions.mjs`, checked by `test_version.py`), commits `Release
X.Y.Z` and tags `vX.Y.Z`. Nothing is pushed unless asked: then `git push
origin main vX.Y.Z`. The mirror brings the tag to GitHub, whose CI publishes
the packages built at it as the tag's release ([tests.md](tests.md), "CI");
check it did (`gh release view vX.Y.Z -R lineadicomando/cockpit-fleet`).

## Other distributions

The same code runs on the three controllers; what differs:

| | Debian 13 | Fedora 44 | AlmaLinux 10.2 |
|---|---|---|---|
| ansible-core | 2.19 | 2.20 | 2.16 (AppStream); no `ansible`, no `ansible-lint` |
| Python | 3.13 | 3.14 | 3.12, so the code keeps to 3.12 (ruff's `target-version`) |
| systemd, Cockpit | 257, 337 | 259, 368 | 257, 356 |
| SELinux | none | enforcing | enforcing |

The units, the helpers and sudo need no SELinux policy of their own: what
systemd starts from `/usr/libexec` runs unconfined, and
`LoadCredentialEncrypted`, the tmpfs over the state and `PrivatePIDs`
behave as on Debian. ansible-core 2.16 is the minimum of both packages and
of `selfcheck` (`_MIN_ANSIBLE` in `system.py`, with `_MIN_SYSTEMD` 257); it
is no longer supported upstream, so the integration scripts run on AlmaLinux
at every phase.

- `module.list` lists the modules again when the package database changes:
  `/var/lib/dpkg/status` or the directory of rpm's SQLite database
  (`/usr/lib/sysimage/rpm`, whose writes go to a write-ahead log), and the
  collections of the `ansible` package, in `dist-packages` or the
  `site-packages` of the Python Ansible runs on (`moduledocs.py`).
- AlmaLinux's `nsswitch.conf` asks DNS before `myhostname`: if the
  controller's name is not in DNS, `socket.getfqdn()` takes seconds, so the
  name in a channel's test message is looked up once per process (once
  per delivery); `[notifications] url` avoids the lookup.
- The test nodes of `nodes.sh` need the key file relabelled (`:z`) where
  SELinux is enforcing, and `CAP_AUDIT_WRITE`, which EL's podman does not
  give: Debian's sshd closes a session with a terminal when it cannot write
  its audit record, and ansible-core 2.16 asks for a terminal (`-tt`). Real
  nodes are not concerned.
