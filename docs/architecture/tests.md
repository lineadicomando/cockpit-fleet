# Tests

| What | Where | Runs on |
|---|---|---|
| Frontend unit tests | `test/*.test.ts` | development host, CI |
| Frontend component tests | `test/*.test.tsx` | development host, CI |
| Backend unit tests | `backend/tests/` | development host, CI |
| Negative tests over the whole registry | `backend/tests/test_negative.py` | development host, CI |
| Integration scripts | `test/integration/` | a controller, as root (below) |
| Scenarios in a browser ([browser-tests.md](browser-tests.md)) | `test/browser/scenarios/` | a controller of `make browser-up`, or a VM of the lab |

Component tests render a component or page in happy-dom (`test/dom.ts`,
imported first; English strings) and drive it through Testing Library's
roles and labels. The backend is the double of `cockpit.spawn`
(`test/mocks/cockpit.ts`): a test sees what the page sent to `fleetctl` or
`fleet-secret` (stdin and argv) and gives the session a role's commands.
The loader (`test/cockpit-loader.mjs`, `cockpit-resolve.mjs`) compiles
`.tsx` with esbuild as the bundle does, accepts JSON imported without
attributes and stubs PatternFly's style sheets. Call `cleanup()` after
each test: `node:test` does not.

## Integration scripts

They run as root on a controller with the package installed. Each
script's header says in detail what it shows and takes. Those that wipe
delete the database, the runs, the projects, the store, the documents,
the archive and the backups (`wipe` of `lib.sh`) and need `IT_WIPE=yes`. `IT_SSH_USER` and
`IT_SSH_PASSWORD` name an account of the controller that accepts password
logins over SSH.

| Script | What it shows (variables, time) | Wipes |
|---|---|---|
| `privileges.sh` | the service account reaches systemd only through `fleet-unit`, which reaches only run units and opens no session of root |  |
| `sandbox.sh` | run sandbox, secrets, SSH (IT_SSH_USER, IT_SSH_PASSWORD; optional) |  |
| `roles.sh` | roles, audit, sudoers (creates and removes test accounts) |  |
| `negative.sh` | hostile input to every command as each role (`negative-inputs.py`), the caller's environment, secrets typed in clear, an agent held to its profile | yes |
| `runs.sh` | a whole run through fleetctl, runs with warnings (a rescue, an error ignored) (IT_SSH_USER, IT_SSH_PASSWORD; IT_GIT_URL, IT_GIT_REF for a git project) | yes |
| `files.sh` | a project written in the interface, syntax checks, starters | yes |
| `upload.sh` | a project uploaded as an archive, hostile archives | yes |
| `archive.sh` | old audit records and a run archived by the installed tick, the directory's owner and mode, `archive.*` and `fleet archive` by role | yes |
| `backup.sh` | the installed tick's backup into `/var/backups/cockpit-fleet` (its unit may write there), its owner and mode, a sound database and the configuration without secrets in it, `backup.*` and `fleet backup read` by role | yes |
| `integrity.sh` | the installed tick's quick check and its file, `system.integrity` and `fleet system integrity` by role, a damaged database found, in the journal as critical; `system.vacuum` by role, at a terminal | yes |
| `store.sh` | put, read, a run's files taken in, downloads, copies, archives, `fleet store sftp` | yes |
| `documents.sh` | repository, roles, writes as commits, attachments, rendering, `fleet doc`, hidden from runs | yes |
| `galaxy.sh` | collections from a requirements file (IT_GALAXY_NET=yes for git) | yes |
| `adhoc.sh` | ad-hoc commands, the allowlist of modules (IT_SSH_USER, IT_SSH_PASSWORD) | yes |
| `netscan.sh` | a subnet scan on a dummy interface (IT_NETSCAN_SUBNET: a lab's subnet instead, without the inventories), a scan deleted, inventories from it, a probe, `net_probe` | yes |
| `inventories.sh` | inventory plugins, directories of sources, scripts off and on, a tree written in the interface | yes |
| `mcp.sh` | fleet-mcp: tools by role, ceiling, profiles, autonomy, an agent's ad-hoc confirmed, the help of `fleet`, via in the audit, forced-command key | yes |
| `chat.sh` | fleet-chat with `fake-agent.py`: start, limit on sessions, tools by role; `fleet assistant` with `fake-terminal.py` | yes |
| `cli.sh` | `fleet` at a terminal: setup, launch, exit statuses, roles, secrets on stdin, completion | yes |
| `workflows.sh` | an approval by another user, a confirmation by who launched it, set_stats passed on, a failure step, resume, the variables of a workflow, its forks, verbosity and limit (a step ignoring it, a step with forks and verbosity of its own), cancel | yes |
| `schedules.sh` | the timer, ten schedules on one minute, a workflow, missed times, overlap (about 3 min) | yes |
| `notify.sh` | stand-ins of the four channels (`notify-sinks.py`), a retry by the tick (about 3 min), a run with warnings told | yes |
| `checks.sh` | checks on container nodes, a playbook of the user, a full disk told about, a cycle falling behind, a check turned off until a time and a host paused by a window (IT_KEEP; about 9 min) | yes |
| `cmdb.sh` | CMDB, updates and drift of container nodes, changes by hand (IT_KEEP; about 6 min) | yes |
| `multihost.sh` | IT_NODES container nodes (5): vaults, passphrase key, key changes | yes |
| `windows.sh` | a Windows node over SSH, a run and the checks (IT_WIN_HOST, IT_WIN_USER, IT_WIN_KEY, IT_KEEP) | yes |
| `load.sh` | real check cycles on many aliases and a few SSH nodes, the interface timed (`IT_LOAD_*` in its header, IT_KEEP; `load-sample.py`) | yes |
| `measure-events.sh` | callback cost on HOSTS simulated hosts (arguments `[HOSTS] [FORKS]`) |  |
| `nodes.sh` | the container nodes themselves: `up N KEYS`, `recreate I KEYS`, `down`, `address I` |  |
| `lifecycle.sh` | upgrade, removal, purge (IT_PKG_OLD, IT_PKG_NEW; package not installed), through `make ct-lifecycle` |  |

Container nodes are podman containers (`nodes.sh`) on podman's default
network, at 10.88.0.101 onwards.

## Running them

- **Containers**: `make ct-test DISTRO=debian|fedora|alma [TESTS="a b"]`
  builds the package (`make deb` or `rpm`); `scripts/ct-test.sh` installs
  the newest one in `deb/` or `rpm/` in an image of `test/containers/`
  (systemd as PID 1, podman for the nodes) and runs each script as root in
  a fresh container, `CT_JOBS` at a time (2), with `IT_WIPE=yes` and an SSH
  account; the caller's other `IT_*` are passed on; logs in
  `it-results/DISTRO/`. `windows`, `measure-events` and `load` run only
  when named; `lifecycle` only through `make ct-lifecycle [OLD=REF]`, which
  builds the package of REF (default: the latest tag) as version 0.0.0
  (`CT_OLD_VERSION=X.Y.Z` for another, where an upgrade depends on it;
  `CT_KEEP_PACKAGES=DIR` keeps both, to run it on a VM). Needs rootless
  podman on cgroup v2. Run two distributions one after the other, not
  together.
- **The lab**: `test/vm/lab.sh deploy TARGET` installs the work tree's
  package, `test/vm/lab.sh it TARGET SCRIPT...` runs scripts the same way,
  logs in `it-results/vm-TARGET/` (skill `vm-lab`).
- **Another machine**: copy `test/integration` there and run one as root,
  e.g. `sudo env IT_WIPE=yes IT_SSH_USER=USER IT_SSH_PASSWORD=... sh
  integration/runs.sh`. Through `systemd-run` (to outlive the session) on
  Fedora or AlmaLinux, pass `-p
  SELinuxContext=unconfined_u:unconfined_r:unconfined_t:s0` and redirect
  output in the shell, not with `StandardOutput=`: a unit runs in
  `initrc_t`, where `ssh-keygen` cannot write in `/run`.

A controller needs `cockpit`, the package, `podman`, `sshpass` and `acl`
(for `cli.sh`). Windows nodes are reached over SSH with a key: authorise a
key pair made for the test and store its private half as the secret
`it-win-key`, which `windows.sh` expects.

Scripts that go through `fleetctl` share `lib.sh` (`admin`, `get`,
`expect_run`, `wipe`, `prepare`…); a failed `expect_run` prints the end of
the run's output. With `IT_KEEP=yes`, `windows.sh`, `checks.sh`, `cmdb.sh`
and `load.sh` leave their data to look at in the interface; the webhook
stand-in of `checks.sh` and `cmdb.sh` then stays up (`pkill -f
notify-sinks.py` as root).

Installing by hand: [install.md](../install.md); `dnf reinstall` for the
same version. When `config.toml` changed on both sides dpkg stops to ask:
put the packaged file back first, or use `--force-confold`. After a deploy
a Cockpit tab runs the old bundle until reloaded, and a copy in
`~/.local/share/cockpit` (from `make devel-install`) shadows the package's.

### Containers and machines

A container behaves as a machine through two things. It is privileged
within the user's namespace: unprivileged, the run unit fails at
`NAMESPACE` (no namespaces nor a new `/proc` for `PrivatePIDs`;
`PrivateIPC` ignored with a warning). And `/` is made a shared mount at
boot (`make-rshared.service`): systemd moves a unit's credentials into
`/run/credentials` from a namespace of its own, which reaches the unit
only through shared propagation; on podman's private `/` a run silently
gets no secret. Nested podman keeps its storage and `/var/tmp` on volumes:
on the container's own overlay, AlmaLinux's podman 6 cannot build the
nodes' image ("mounting an overlay over build context directory ...
invalid argument"), and every script with nodes fails.

Left to machines: SELinux and the kernel (a container has the host's and
reports SELinux disabled), the interface in a browser on a VM, Windows
nodes. Nested nodes read the host's `/proc/meminfo` and `/proc/stat`, so
`checks.sh` gives memory and processor checks no thresholds.

The machines are the lab's VMs, built from scratch by `test/vm/`
(`lab.sh`, skill `vm-lab`): a controller per distribution, in Europe/Rome
(containers are in UTC, so both are covered), and a Windows 11 node. A
test starts from snapshot `baseline`, without the package, and deploys
that of the commit under test.

Known failures: under the load of another script (`CT_JOBS` 2),
`checks.sh` may miss a timing of its own (Fedora, 29 November; passes
alone). The Fedora image keeps root's linger so that
`/run/user/0` stays mounted for the nodes' podman (without it, netavark's
"invalid namespace path" in `cmdb.sh`).

## Negative tests

`test_negative.py` takes the registry as a whole, so a command added later
is covered with no test of its own. Its table gives every command its
least role and whether it is audited: a new command or a lowered role
fails until the table says so. Every command is called below its role, by
an approver alone, for an agent above the ceiling, and with a `via`
claiming more: each must be refused, audited, its handler never reached.

A fuzzer gives each parameter, and each leaf of its objects (every form of
commands with several), values of the wrong type, out of bounds, too long,
and strings made to become an option, leave a directory, run a shell or
render a template, aimed at a directory nothing may write to; a controller
with one of everything lets an id reach past its lookup. It must not
cause an internal error, a write there, one of those strings as an
argument before `--` in any spawned command line (git really runs), or a
redacted value in the audit or the journal. The same is done to
`spec.json` for each builder of `runner.py`, which `fleet-run` reads back:
every value is checked again, no command line gets an option or a path
outside the run. Secrets are planted where they live (the store, the
channels', waiting answers, a run's `creds/`); no command called by any
role allowed answers with one, nor does the journal or the database hold
it. `fleet-unit` and `fleet-secret` are loaded from `backend/libexec` and
given every form of their arguments (findings:
[history/tests.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/tests.md)).

`negative.sh` gives every command, through sudo as each role, an empty
object, one hostile value per parameter and input that is not an object,
and checks what the caller's environment and working directory cannot
bring into fleetctl.

## CI

Both workflows run the same steps and are kept in step. On Debian 13: type
check, build, frontend and backend unit tests, translation catalogs
regenerated and compared with those committed, ruff, a native `.deb` with
lintian failing on errors and warnings. On Fedora 44 and AlmaLinux 10, one
job each: build, a native `.rpm` checked with rpmlint. Tool versions are
pinned in the workflow (`NODE_VERSION`, `RUFF_VERSION`), installed by
`scripts/ci-tool.sh`. Actions are pinned by the commit of their release,
the version in a comment (`actions/checkout@<sha> # v7.0.1`), since a tag
can be moved and `release` may publish; raised by hand, both workflows
together.

- **Gitea** (`.gitea/workflows/ci.yml`): runners labelled `cockpit-fleet`,
  `cockpit-fleet-fedora`, `cockpit-fleet-alma`, arm64 containers where jobs
  run as a user that is not root; the pinned tools stay in `/data/tools`
  between runs. No `release` job.
- **GitHub** (`.github/workflows/ci.yml`): each job in a container of its
  distribution (`debian:trixie`, `fedora:44`, `almalinux:10`) on
  `ubuntu-latest`, as root, nothing kept between runs; the packages are
  artifacts. At a tag `vX.Y.Z` (pushed by Gitea's mirror) a `release` job,
  after the others pass, checks the tag (`release.mjs verify`) and the
  packages' version, and publishes them with `SHA256SUMS` as the tag's
  GitHub release, notes from `release.mjs notes`; run again, it replaces
  the assets. An older tag is published with `gh workflow run ci.yml -f
  tag=vX.Y.Z`: packages built at the tag, notes from main's `CHANGELOG.md`.

Integration scripts are not in CI: they need podman able to start
privileged containers, which the runners (containers, jobs not as root)
were not set up for.
