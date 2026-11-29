# Windows nodes

Reached over SSH with `ansible_shell_type: powershell`, never WinRM (rule
10 of `CLAUDE.md`). The `ansible.windows` collection is not part of
`ansible-core`: it comes from the `ansible` package, a copy inside the
project, or the project's requirements file ([Projects](projects.md),
"Collections from Galaxy"); the checks of the catalog and `net_probe` need
none of it (`win_checks.ps1`, `win_net_probe.ps1` of the bundled
collection).

The test nodes accept public keys only: the run uses a private key stored
as a secret, passed with `--private-key` (`test/integration/windows.sh`).

Every task on Windows costs 4 to 5 s whatever it does, against a fraction
of a second on Linux (fact gathering 10 to 11 s). A collection cycle
therefore gathers everything a Windows node reports in one task, with one
script, not one task per check ([Checks](checks.md), "One task per host";
measures:
[history](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/windows.md)).

`become` on Windows is `runas`, with `ansible_become_method: runas` and
`ansible_become_user: SYSTEM` in the inventory. It fails before any module
runs when `ansible_remote_tmp` is set to a directory such as
`C:\Windows\Temp\ansible`; it works with the default (`%TEMP%`). Windows
Update needs no `become` over SSH with a key.
