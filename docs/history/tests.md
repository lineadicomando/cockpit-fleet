# Tests: history

Archive: what was tried, measured and found while building the tests; not
needed to work on them.

## Containers in UTC

The containers run in UTC, which the test machines did not, and that found
a bug: `systemd-analyze calendar` prints a time "(in UTC)" only when the
local zone has an offset, and the schedules read only that line, so on a
controller in UTC no schedule was ever due.

## Known failures, as they came

- Since 1 November `cmdb.sh` fails on Fedora in a container (podman's
  netavark: "invalid namespace path" when it starts its nodes); it passes
  on the other two and on machines.
- Once on 26 November `checks.sh` failed on AlmaLinux in a container on a
  Fedora 44 host: podman in the container could not build the image of
  its nodes, so no node existed and every check was unknown. It passed
  there later the same day, and on the VM `alma10`. On 27 November it
  failed so in two runs in a row, for every script with nodes (`cmdb`,
  `multihost`, `checks`, `store`), while Debian passed them.

- On 30 November, on another Fedora 44 host, it failed so in two runs of
  `store` in a row, while `runs` and `schedules` (no nodes) passed; on the
  VM `alma10` `store` passed whole (78 checks, 51 s, SELinux enforcing, no
  denial).

## Runs of the integration scripts

- 18 December, containers: `runs` on the three after `runner_start` and
  the times in `run.result`; `measure-events` on Debian (200 hosts, 10
  forks, 4 tasks): 40 s without the callback, 44 s with it, 43 s with
  facts kept (noise of a few seconds); events 482 724 bytes, 1607 lines,
  2413 bytes a host, of which the 800 `runner_start` lines about 96 KB
  (120 bytes each, a fifth of the file).
- 11 December, browser, Debian container: the new scenario
  `project-extract` (setup `extract`) passed its 5 steps; it showed the
  button of an update said "Aggiornamento" (the noun of the column of
  Assets), now a string of its own. Then every scenario of a container,
  first since the renames: nine passed, four had fallen behind the
  interface: `checks-cycles` (the type of a run is a menu of the bar of
  filters, no longer a select), `files-elsewhere` (an alert's title holds
  a prefix for screen readers, so an exact match never found it; the wait
  for it hidden passed for nothing), `chat-attachments` and `chat-runs`
  (the risks of the profile accepted before starting). All 13 passed
  after. Frontend and tests only: no integration script.
- 9 December, containers: the nested podman of AlmaLinux (6.1.4) builds
  the nodes' image again once `/var/tmp` is a volume, as its storage was
  (the build context went under an overlay on the container's overlay:
  "invalid argument" with `userxattr`, kernels 7.3.6 and 7.3.8). Then on
  AlmaLinux `checks` (72 checks, 496 s), `cmdb`, `multihost`, `store`
  passed; `store` and `multihost` on Debian and Fedora too. `store` on
  Debian on 6 December, with the token taken after the digests.
- 9 December, the VM `alma10` (SELinux enforcing, its own kernel):
  `archive` (18), `integrity` (14), `backup` (14), `sandbox` (54) and
  `runs` (106) passed, no AVC denial: the files the tick writes in the
  state directory and `/var/backups`, runs that cannot list the backups,
  the fixes of the review of 29 November.
- 9 December, `make ct-lifecycle` from 0.4.0: Debian (40 checks, the
  backups left by a purge among them) and AlmaLinux (37) passed.
- 6 December, containers, to settle doubts of the review of the
  documents: `checks` on Debian passed alone in 502 s; on AlmaLinux it
  failed again because the nested podman no longer builds the nodes'
  image ("mounting an overlay over build context directory", kernel
  7.3.6, 1143 s of timeouts).
- 5 December, browser, Debian container: the new scenario `workflow-graph`
  (setup `workflow-graph`) passed its 4 steps after the last of the three
  commits of the graph; `chat-runs` again after the first (the panel keeps
  the list). It found two faults the unit tests could not: the places of a
  long link shared one key across layers, and the graph's rules had landed
  inside `.fleet-chat-column` (React's error 185, a measure that never
  settled). Frontend only: no integration script.
- 5 December, browser, Debian container: the new scenario `host-lists`
  (setup `lists`, 120 hosts) passed its 6 steps after each of the two
  commits of tables a page at a time. Frontend only: no integration script.
- 5 December, containers, after the integrity check, the backups and
  "Compact": `integrity`, `backup`, `archive`, `sandbox` (runs cannot list
  `/var/backups/cockpit-fleet`: it failed before `InaccessiblePaths`) on
  the three; all 31 on Debian, `netscan` failing once while the host was
  out of memory (swap full, a scan canceled not "canceled" within 60 s)
  and passing alone (73 s against 158 s).
- 4 December, containers, after the archive of old rows: the new
  `archive` on the three; on AlmaLinux `roles`, `negative`, `cli`, `runs`,
  `schedules`; on Debian `roles`, `cli`. All passed.
- 4 December, containers, the three: `cli` and `files` after the
  extraction of a project's files into a home (`cli.sh` extracts a tool
  of a local project).
- 3 December, after the review of the Overview: all 22 on Fedora
  (`checks` included); on Debian `runs` and `checks`, all 22 earlier that
  day; on AlmaLinux 18, the four that need the nodes (`checks`, `cmdb`,
  `multihost`, `store`) failing because the nested podman of its container
  no longer builds the nodes' image (overlay with `userxattr`: invalid
  argument, kernel 7.3.6).
- 29 November, containers, the three distributions, after the fixes of the
  general review: the 22 scripts of `make ct-test` (all but `windows`,
  `measure-events`, `load`) passed; `checks` on Fedora failed at times
  under the load of another script (its notifications late, 947 s) and
  passed alone (390 s).
- Earlier: `make ct-lifecycle` (from 0.3.0) on Debian; on the VMs `netscan`
  on the three (`win11` up), `windows` on `deb13`; at `0.4.0+82` `sandbox`
  with run D, `runs`, `workflows`, `schedules` on `alma10`, the last three
  on `fed44` (SELinux enforcing, no denial); at `0.4.0+96` `sandbox` with
  run D on `deb13`.

## The lab's VMs

A controller starts from the distribution's cloud image, with cloud-init
only for the name, the time zone and the admin account; the packages come
from a script run over SSH, where its errors show. The Windows node is
installed by Windows Setup with an answer file, on a SATA disk and an
e1000e NIC, which need no driver from outside the ISO.

## What the negative tests found

Nesting deep enough to stop the JSON parser, and objects of the wrong type
in the links of a workflow or in the host keys of an import, gave an
internal error; a secret typed in clear was refused but recorded with the
call; `hostkey.add` took a pattern that trusted its key for every host;
and `SUDO_UID` was read by `int()`.
