# Parts and security model

## Parts and how a run flows

```
Browser (React, PatternFly)
   │ cockpit.spawn → sudo -u cockpit-fleet fleetctl COMMAND < params.json
   ▼
service account cockpit-fleet (unprivileged, no login shell)
   │ writes /var/lib/cockpit-fleet/runs/<id>/{spec.json, project/, creds/, known_hosts}
   │ sudo fleet-unit start <id>          cockpit-fleet-finish@<id> records the outcome
   │                                     cockpit-fleet-scheduler.timer launches what is due
   │                                     cockpit-fleet-notify.path sends what the rules say
   ▼
cockpit-fleet-run@<id>.service        sandboxed, User=cockpit-fleet
   │ PID 1 decrypts creds/ (copied by fleet-unit, as root) into /run/credentials/<unit>/
   │ fleet-run builds the ansible-playbook command line from spec.json
   ▼
ansible-playbook
   │ lineadicomando.fleet.events → events.jsonl      one JSON object per line
   │ stdout → stdout.log and the journal
```

`fleet` at a terminal and the assistant (`fleet-mcp`, `fleet-chat`) reach
`fleetctl` through the same sudoers line, as the user who runs them. No
daemon, no listening socket: short commands, and units started on demand.

## Privilege boundaries

Two programs run as root. Both validate the name or id they take against
`[a-z0-9][a-z0-9_-]{0,63}` and accept nothing else.

| Helper | Called by | Does |
|---|---|---|
| `fleet-unit start\|stop ID` | `cockpit-fleet`, through one sudoers line (`system/cockpit-fleet.sudoers`) | `systemctl start\|stop cockpit-fleet-run@ID.service`; before a start, copies the run's `creds/` into `/run/cockpit-fleet/creds/ID` (below) |
| `fleet-secret set\|delete NAME`, `list` | administrators | encrypts stdin with `systemd-creds` into `/etc/cockpit-fleet/secrets/NAME.cred` (`secrets/notify/` for a name beginning with `n-`, a notification channel's) |
| `fleet-secret answer` | operators and administrators | encrypts stdin into `/run/cockpit-fleet/answers/`, under a name it chooses and prints |

### Why not a polkit rule

A polkit rule matching unit names (`cockpit-fleet-run@*.service`) also
authorises `StartTransientUnit` of that name, which carries the same
details as a start: arbitrary code as root for any matching name with no
unit file. `fleet-unit` builds the unit name itself, and is out of reach
from inside a run, where `NoNewPrivileges` disables sudo.

The sudoers line of `fleet-unit` has `!pam_session`: called from outside
any login session (the scheduler, the units that finish runs), where sudo's
PAM stack has `pam_systemd` (Fedora, AlmaLinux) each call would open a
logind session of root. `fleet-unit` needs nothing of PAM; sudo still logs
the command.

## Secrets

**Credentials** (`resources.py`; `credential.create`, `update`, `delete`,
admin, class `code`) are rows of three kinds, each with the secret fields
it may have (`CREDENTIAL_FIELDS`): `machine` (a user name; `private_key`,
`key_passphrase`, `password`, `become_password`), `vault` (a vault id;
`vault_password`), `source`, for git (`private_key`, `key_passphrase`,
`token`). The row holds no secret: each field is a file of `fleet-secret`,
entered afterwards by a person (the Credentials page, `fleet secret`);
`credential.list` tells which are set, never their value. A credential
that a project, an inventory, a template or a check names
(`_CREDENTIAL_USERS`) is not deleted, nor one whose secrets are still
there.

- `fleet-secret set` encrypts with `systemd-creds` (host key, plus the
  TPM2 when usable), without an embedded name, since one secret is loaded
  under different credential names by purpose; at most 64 KiB. Nothing
  reads a value back. The ciphertext is readable by the service account
  and useless to it: only PID 1 decrypts.
- When a run is queued, the ciphertext files it needs are copied into its
  `creds/` directory, named after their purpose: `private_key`,
  `key_passphrase`, `connection_password`, `become_password`,
  `vault_password_N`, and `survey_N`, `secret_var_N` ([Jobs](jobs.md)).
- The unit has `LoadCredentialEncrypted=fleet:/run/cockpit-fleet/creds/%i`.
  `fleet-unit`, as root, fills that directory from the run's `creds/` just
  before `systemctl start` and empties it once the start returns
  (`Type=exec`: the credentials are read by then). The units that start
  runs through it (`cockpit-fleet-finish@`, the scheduler) list it in
  `ReadWritePaths`: `fleet-unit` runs in their mount namespace, where
  `ProtectSystem=strict` leaves `/run` read-only. systemd decrypts each
  file into `/run/credentials/<unit>/fleet_<purpose>`, mounted for that
  unit only and removed when it stops.
- Why the copy: PID 1 reads those paths as root and (systemd 257) follows
  links, so a `creds/` the account turned into a link would have it
  decrypt root's own credentials (`/etc/credstore.encrypted`) into a run.
  `credstage.py` reaches each part of the path without following a link
  and takes only regular files of the account with one link, 256 KiB and
  128 files at most. The run directory itself is still bound by path: an
  account that swapped it for a link before the start could bind another
  directory, which the run reads only as far as the account may.
- `fleet-run` passes those files to Ansible with `--private-key` (or loads
  it into an `ssh-agent` when it has a passphrase),
  `--connection-password-file`, `--become-password-file` and `--vault-id
  ID@FILE`. A secret never appears in argv or in the environment.

What this guarantees, and what it does not (the service account decides
which ciphertext goes into which run): [security.md](../security.md),
"Secrets".

## The run sandbox

`system/cockpit-fleet-run@.service`. `systemd-analyze security` rates it 1.7.

Every run executes as the same account, so the sandbox also separates runs
from each other: each has its own PID namespace (`PrivatePIDs=yes`, systemd
257) and IPC namespace, and sees no process but its own, so no run reaches
another's decrypted secrets through `/proc/PID/root`
(`test/integration/sandbox.sh` tries that path).

| A playbook can | A playbook cannot |
|---|---|
| read and write its own run directory | see the database, the projects the backend keeps, other runs, the controller's backups (`InaccessiblePaths`: the account owns them) |
| read its own decrypted secrets | read the secret store or another run's credentials |
| open network connections | reach D-Bus or systemd (`/run` is a read-only tmpfs with only the resolver's directory) |
| write to a private `/tmp` and a throwaway home | use sudo or setuid binaries, write `/etc` or `/usr`, read `/home` |
| leave processes running while it runs | outlive its run, or change its outcome (`jobs.md`) |

Four settings are less strict than they could be, each for a measured reason
([history](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/security-model.md)):

- **Home is a writable tmpfs**, not read-only: with the local connection,
  Ansible creates its temporary directory under the account's home. That
  directory, `~/.ansible`, is the run's `scratch/remote_tmp` on disk, bound
  there: a module run on the controller keeps its temporary files in it,
  and `get_url` the whole download, which in the tmpfs would be bounded by
  memory.
- **`SystemCallErrorNumber=EPERM`**, no deny list on top of
  `@system-service`: modules on the controller call `chown()` even when
  nothing changes, and a seccomp kill fails them.
- **No `ProcSubset=pid`**: fact gathering on the controller reads
  `/proc/meminfo` and `/proc/cpuinfo`.
- **No `RestrictSUIDSGID`**: its filter refuses `openat2()` whole (ENOSYS),
  which tar extracts with on Fedora 44, so `unarchive` on the controller
  failed. A filter cannot be loosened for one call. The setuid file a run
  may now make is the service account's, never root's, and of no use to
  another user: the state directory is 0750 with an empty group, `/tmp`
  and `/var/tmp` are private; the runtime directory is the run's, which
  may open it to others, but `/run` is mounted nosuid by systemd
  (`sandbox.sh` tries the run's directory and the runtime one).

The network is the controller's (runs reach the nodes): a playbook also
reaches what listens on the controller's loopback and its abstract Unix
sockets (`@name`), which no file permission guards and the tmpfs over
`/run` does not hide, and may listen there for another run to connect.
What runs hold of their own (the SSH control sockets, the agent) is in
their runtime directory, private to the unit; a service on the controller
must not trust a local connection for being local.

`ANSIBLE_CONFIG` points to a `.cfg` generated for the run, which also keeps
an `ansible.cfg` inside the project from being loaded.

Runs go in `system-cockpitfleet.slice`, whose `CPUWeight=20` puts them
behind the interface and the units that record results when the processor
is contended, and leaves them all of it otherwise; without a weight the
cpu controller stays off in `system.slice` and a check cycle's forks made
each `fleetctl` call ten times slower ([Checks](checks.md), "At scale").
The slice holds only runs; it changes no isolation.

SSH uses `StrictHostKeyChecking=yes`, the run's `known_hosts` and no global
file: a host with an unknown key is refused, with a password too.
`ControlPersist=60s` works in the sandbox: several tasks, one login.
