# Schedules

A schedule (`schedules.py`) launches a job template or a workflow at the
times of an OnCalendar expression. For a template it stores what a launch
may give (limit, dry run, diff, survey answers, and in place of the
template's: tags, skipped tags, forks, verbosity; `runs.OVERRIDES`); for
both, a priority, an overlap, a catch-up and a random delay of up to 6 h
(`MAX_RANDOM_DELAY`).

One static timer, `cockpit-fleet-scheduler.timer`, fires every minute on
the minute; its service runs `fleetctl scheduler.tick` as the service
account (caller `system`, role admin), like `cockpit-fleet-finish@`. A unit
per schedule was discarded: root would write units from what a user typed,
and the queue and its limit are needed anyway. The package enables the
timer; `selfcheck` warns when it is not active.

**Times.** `systemd-analyze calendar` reads the expression, so it means
what it means in a unit; an optional tz-database zone follows it
(`timezone`, empty for the controller's). The answer is read in UTC (the
`(in UTC):` lines, `LC_ALL=C.UTF-8`). `next_at` is computed when a schedule
is saved or turned on, and by the tick from the current time after each
firing, random delay included, so the list shows the real time. An
expression with no time left is refused. `schedule.preview` (viewer) gives
the next times of `calendar`, or converts a `cron` line (five fields, day
and month names, steps, the `@daily` family; `from_cron`): a line that
restricts both day of month and day of week is refused (cron runs when
either matches, OnCalendar wants both), and weekdays are always listed,
never written as a `/step`, which systemd refuses there.

**The tick.** Under `scheduler.lock` in the state directory, taken without
waiting (a second tick does nothing), it calls `jobs.reconcile` (a run
lost by a reboot is recorded, a queued one started), `approvals.expire`
and `notify.wake_if_due`. Then, for each due schedule, highest priority
first, it moves `next_at` on with a conditional update (a schedule changed
meanwhile by an administrator is left to the change; a launch that fails
unforeseen is not retried every minute) and:

- more than five minutes late (`MISSED_AFTER`): `missed`, unless it catches
  up, in which case it launches once for all the times lost;
- a run of the same schedule still `pending_approval`, `queued` or
  `running`: `overlap` decides, `skip` (default), `queue` this one too, or
  `cancel` the previous;
- otherwise `runs.launch` (the code of `run.start`) with the stored answers,
  or `workflows.launch`; the run's `created_by` is `schedule:NAME`, and it
  carries `schedule_id` and the priority.

Then `checks.cycle` ([Checks](checks.md)), `jobs.check_remotes` (git
projects due, [Projects](projects.md)) and `maintenance.tidy`
([Maintenance](maintenance.md)).

The outcome is kept with the schedule (`last_outcome`: `launched`,
`skipped`, `missed`, `error`; `last_error`, `last_run_id`) and sent to the
journal (`FLEET_SCHEDULE`, `FLEET_OUTCOME`). The tick is not a mutating
command: the audit trail has who created, changed, turned on or off and
ran a schedule, not a record per minute.

**Roles.** An administrator creates, changes and deletes; an operator turns
a schedule on or off (only an administrator turns on one of a template that
needs an approval, or the operator could approve what it launches;
[Approvals](approvals.md)) and runs it now (`schedule.run`: as the caller,
with the stored answers, times unchanged); a viewer sees the list. A
template or workflow a schedule uses cannot be deleted (foreign key).

**Workflows.** A schedule names `template_id` or `workflow_id`, exactly one
(a `CHECK` of the table). Nobody is there when it fires, so it launches only
a workflow that runs unattended: no step, nor its template, asks for an
approval (`workflows.unattended`). Checked when saved, at each launch (a
change since makes the time `error`, naming the step), and when the run
starts each step, against its copy: a template that came to need an
approval fails its step instead of holding it. A template, instead, may be
scheduled with an approval: one waiting run is not a chain stopped halfway.
A schedule of a workflow refuses what only a template takes
(`_TEMPLATE_ONLY`: check, diff, answers, tags); its limit, forks and
verbosity replace the workflow's defaults ([Workflows](workflows.md),
"Values at launch"). Overlap looks
at the workflow run, running until its last step ends; its steps carry no
`schedule_id` (canceling the workflow cancels them) but take its
`created_by` and priority. The export names it as `workflow` in place of
`template`.

**Inventory.** `inventory_id`: one the template allows, or for a workflow
that names none, one every step allows; checked when saved and at each
launch. Null means the template's default, or each step's own, refused
when the template or a step has none (and `workflow.update` then refuses a
step with no default: `conflict`). So one template updates every lab, each
on its own day, with a schedule each.

**Answers.** Checked against the survey when saved and at each launch (the
template may have changed: the time is `error` with the reason, and the
schedule goes on). A secret is never stored: a template with a required
secret question cannot be scheduled; an optional one is left unanswered.
