# Runs with warnings

Designed and built on 10 December (schema 48); not yet seen in the field
([TODO.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/TODO.md), "Open"). The decision in
[decisions.md](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/decisions.md), "Runs with warnings".

A run ends `successful` or `failed` on the exit code of `ansible-playbook`
alone, and a workflow `failed` only when a step failed and no `failure`
link leaves it ([Workflows](workflows.md)). A playbook that lets hosts
fail on purpose so that the others go on (a `rescue`, `ignore_errors`; in
`win_edulab` every step run with `wf_tolerant`) then ends successful,
with nothing to tell it from a run where every host did its work, unless
a last step fails it (`wf_report.yaml`), which turns it into a failure.
A run with warnings is the state in between: successful, and something
was let pass.

## What it is built on

- **The counts.** The callback emits `stats.summarize(host)` for every host
  ([Events](events.md)), which `jobs._collect` keeps in `runs.stats`:
  `ok`, `changed`, `failures`, `unreachable`, `skipped`, `rescued`,
  `ignored`. Nothing new to collect, on old runs either.
- **What Ansible counts** (strategy plugin, ansible-core 2.16 and later):
  a task failed in a `block` whose `rescue` ran is `rescued`; a failed
  task with `ignore_errors` is `ignored`, and so is an unreachable host
  with `ignore_unreachable`. `failed_when: false` counts nothing: the task
  did not fail.
- **`win_edulab` gives both.** Its gate (`wf_step.yaml`) waits for each
  host with `ignore_errors`: a PC switched off is `ignored`. A host whose
  tasks fail is taken by the `rescue`: `rescued`. With `wf_tolerant` the
  step ends successful; without it, the last task fails those hosts. No
  change to the project is needed.
- **The interface shows them.** The line under a run's title and its
  recap colour rescued and ignored hosts yellow (`recapSummary`,
  `src/lib/runs.ts`): only the outcome of the run ignores them.

## The rule

| Run | `warnings` |
|---|---|
| `playbook` that ended `successful` | hosts whose counts have `rescued` or `ignored` above 0 |
| `workflow` that ended `successful` | steps that ended successful with warnings, plus steps that failed (or could not start) and that a `failure` link handled |
| any other, or any other status | 0 |

A run *with warnings* is one `successful` with `warnings` above 0. Only
playbook runs: an ad-hoc command has no `rescue` and no `ignore_errors`;
a check cycle has its own states ([Checks](checks.md)); the other jobs
are not playbooks of a project.

A failure handled by a `failure` link counts for the workflow: the run
ends successful with warnings (before, only its graph showed that a step
failed). A failure followed only by an `always` link fails the workflow,
as it did before.

## Not a status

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

## Backend

- **Schema** (migration 48): `ALTER TABLE runs ADD COLUMN warnings
  INTEGER NOT NULL DEFAULT 0`, then the old runs: playbook runs that ended
  successful from their `stats` (`json_each`, the rule above); workflow
  runs that ended successful from the steps that are theirs
  (`workflow_run_id`) with `warnings` above 0. That leaves out, for runs
  before the migration, the failures a link handled and the steps carried
  from the run a resume took up. Archived runs (`archiving.py` writes rows
  whole) take the column with them.
- **`jobs._collect`** computes `warnings` from the same `stats` it writes,
  in the same `_finish`. A small function `jobs.warned(stats) -> list[str]`
  gives the hosts; notifications use it too.
- **`workflows._advance`**, when it records the end, computes it from
  `states`, the steps' rows and `handled`, in the same place as `unhandled`.
  `workflow.progress` gives each step's `warnings` through `run_row`.
- **Output.** `run_row` gives `warnings`, so do `run.get`, `run.list`,
  `workflow.progress`, `workflow.list` (`last_run`, `last_runs`) and what
  the assistant's tools return.
- **`run.list`**: `outcome` takes `warning` (successful and `warnings` >
  0). `successful` keeps every successful run, with warnings or not, so the
  Overview's figures and their links stay the same. `host` (runs that
  failed on a host) is unchanged: a host let pass is not a failure there.

## Notifications

A new event `warned`, between `failed` and `changed` in `notify.EVENTS`
(preference when a run is more than one). A run with warnings is
`succeeded` too (and `changed`, if it changed something): a rule that
names `succeeded` alone matches it as before; one that names `warned`
tells about it as such, "Run with warnings" / "Run con avvisi". The payload
gains `warnings` and, in `hosts.warned`, which hosts were let pass (at
most 10, as the failed ones); the text says "Let pass: …" / "Lasciati
passare: …", and for a workflow "Steps with warnings: N". A webhook
template sees them in `"$events"`. A rule saved or imported with the old
events stays valid; the rule's form offers "With warnings" / "Con avvisi".

## Interface

- **The label.** `RunStatusLabel` takes `warnings` beside the status:
  successful with warnings is "With warnings" / "Con avvisi", tone
  `warning` (yellow, its icon; not colour alone). Given where a run's
  warnings are known: the list of runs and a run's page, the chat's panel,
  a workflow's steps, the last runs of templates and workflows. Not the
  last run of a schedule (`schedule.list` gives its status alone) nor
  check cycles and scans, which have none.
- **A run's page.** The line under the title already lists the hosts
  rescued and ignored; for a workflow, "N with warnings" in the steps'
  summary (`stepsSummary`: such a step is among the successful, and
  counted apart).
- **A workflow's steps.** `stepOutcome` gains `warning`: the card framed
  yellow (`fleet-wf-warning`), in the graph and in the list. A step that
  failed and was handled stays framed as failed. `stepFollowed` follows,
  after the one running and the first failed, the first with warnings.
- **Filters.** Runs: "With warnings" in the menu of statuses (`@warning`),
  the successful still all of them, as in `run.list`. Workflows and
  templates: "Last run with warnings" among the outcomes of the last run
  (`outcomeOfRun`), and its group when grouped by outcome, after the
  failed; there the outcomes are apart, so it is not among the successful.
- **The Overview** is unchanged: a run with warnings counts as successful
  in its days, as in `run.list`; its list names recent failures only.

## At a terminal and for the assistant

`fleet launch`, `fleet result` and the other shortcuts exit 0 for a run
with warnings (`terminal._status_code`), and print `successful, 2 hosts
with warnings` (a workflow: steps; `_status_text`), with the columns
`rescued` and `ignored` in the table of hosts where a host has them. `fleet
run list --outcome warning` lists them, its table of runs as ever. The
assistant's tools return `warnings` in each run; the description of
`run.result`, which the agent reads, says what it means and to tell the
person what was let pass: not the instructions sent with every message.

## For a project

`docs/projects.md`, "Workflows: passing data on" (its "Runs with
warnings"): a `rescue` or
`ignore_errors` that takes a failure makes the run one with warnings; a
probe that is not a problem (`command: test -f …`) says so with
`failed_when: false`, not `ignore_errors`. A workflow of tolerant steps ends
with warnings without a report step; with `wf_report.yaml` it still fails
when hosts failed: the stricter choice stays the project's.

## Left out, unless field use asks

- **A signal of the playbook's own** (`set_stats` of a reserved name, say
  `fleet_warnings`), should `ignore_errors` used for probes give false
  alarms. It would be added to the counts, never replace them.
- **A link condition on warnings** (`warning`, beside `success`,
  `failure`, `always`): today a step with warnings takes `success` links.
- **A series of its own in the Overview's chart of runs.**

## Tests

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
| browser | scenario `runs-warnings` ([Tests in a browser](browser-tests.md)) |
| field | `win_edulab`: a workflow of tolerant steps with a PC switched off |
