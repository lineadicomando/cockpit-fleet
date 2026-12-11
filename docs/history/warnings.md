# Runs with warnings: history

Archive: how the design was weighed before building it (10 December); not
needed to work on it. The design in force: `architecture/warnings.md`.

## Why a column, not a status

`warnings` is a column beside `status`, not a tenth status. What reads
`status` stays right as it is, and only what wants to tell the
difference reads the new column:

| Reads `status` | With a new status it would have to change |
|---|---|
| the links of a workflow (`workflows._state`, `_fires`) | a step with warnings must still take `success` links |
| `workflow.resume` (`RESUMABLE`), what a resume carries (`_ENDED_WELL`), what is passed on (`_artifacts`) | a step with warnings is done and passes on |
| the `CHECK` constraint on `runs.status` (`db.py`) | a table rebuild, as schemas 5 and 16 did |
| `OUTCOMES` (`runs.py`): `run.list`, the Overview's counts, its links | every sum of successes |
| `fleet launch --wait` and the other shortcuts (exit status 0, `terminal._status_code`) | a script that tests 0 would break |
| notifications (`notify._run_events`), `system.health`, checks (`checks.py`, the last successful run of a group) | each one |


## The tests as planned

| Where | What |
|---|---|
| `test_phase2` | `_collect` with counts rescued, ignored, both, none; failed with rescued (0); a check cycle and an ad-hoc command (0) |
| `test_workflows` | the end of a run: a step with warnings, a failure handled by a `failure` link, one followed by `always` alone (failed, as today), a step carried by a resume |
| `test_phase2` | `run_row`; `outcome=warning`; `successful` still all |
| `test_db` | migration 48 on a database of schema 47 with runs of each kind |
| `test_notify` | `warned` chosen before `changed` and `succeeded`; a rule with `succeeded` alone; words in both languages; payload |
| `test_terminal` | the exit status and the line printed |
| frontend | `RunStatusLabel`, `stepOutcome`, `stepsSummary`, `stepFollowed`, the filters' options |
| integration | `runs.sh`: a `rescue`, an `ignore_errors`, a probe with `failed_when: false` (none), `outcome=warning`, `fleet result`; `notify.sh`: a webhook told `warned` with the hosts; on the three distributions (`make ct-test`) |
| browser | scenario `runs-warnings` ([Tests in a browser](../architecture/browser-tests.md)) |
| field | `win_edulab`: a workflow of tolerant steps with a PC switched off |

## Found after the build

- CI on Debian 13 failed the migration's test: SQLite 3.46 gives
  `json_each.fullkey` for a key with a `"` as `$."c \"x\""`, which its own
  `json_extract` does not read, so such a host went uncounted (3.51 on the
  workstation reads it). Migration 48, not yet released, was changed to
  read each host's `value` (commit "Count the hosts of old runs with
  warnings on SQLite 3.46 too").
