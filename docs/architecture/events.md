# Events

The callback `lineadicomando.fleet.events` appends one JSON object per line:
`playbook_start`, `play_start`, `task_start`, `runner_start` (a host
starting a task: `host`, `task_uuid`; named so that no reader takes it for
an outcome, as it would `host_*`), `host_ok`, `host_failed`,
`host_skipped`, `host_unreachable`, `item_ok`, `item_failed`, `item_skipped`
(one per element of a loop), `stats`. Results are trimmed (long strings cut;
`invocation`, `diff` and, unless `keep_facts`, `ansible_facts` dropped). The
backend takes the totals per host and the artifacts from the last line,
`stats`, read backwards a chunk at a time (`jobs._last_line`, 64 MiB at most,
`MAX_STATS_LINE`): about 130 bytes a host, so the line of many thousands of
hosts is read whole. A successful playbook run counts in `warnings` the
hosts whose totals have `rescued` or `ignored` (`jobs.warned`; [Runs with
warnings](warnings.md)).

What a task changed, or would change in a dry run, is the field `diff` of the
host's event, or of the element's for a loop: a unified diff as text, as
`ansible-playbook --diff` prints it. The callback renders it from the whole of
`before` and `after`, which in the event would be cut like any string. One
result's diff is cut at 16 KiB (option `max_diff`; the event then has
`diff_cut`); the run's output has all of it. Ansible gives no diff for a task
with `no_log` or `diff: false`. The run's "Differences" tab groups them by
host and draws a host's only when opened. Like the output, they are for
operators and administrators: a diff shows the content of files.

`run.events` (operator) reads `events.jsonl` in chunks from a byte offset.

The callback costs about 3% of a run's time; an event file takes about 1.9
kB per host, 12.8 kB with facts kept. Without network delay a run costs about
0.6 s of wall time per host on two cores, so controller CPU, not storage, is
the first limit (sizing: [Checks](checks.md), "Sizing"; measures:
[history](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/events.md)).
