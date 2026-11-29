# Approvals

A job template, or a workflow step, says whether its runs wait for an
approval and from whom (`approval`, `approvals.MODES`): `none`; `confirm`,
a checkpoint that who launched the run may pass too, without the right to
approve; `other`, another person. A step waits as the stronger of its own
mode and its template's (`approvals.strongest`). The older `needs_approval`
(true is `other`) is still taken and given, so an older controller
importing an export keeps an approval (`approvals.mode_of`,
`workflows.step_mode`).

What waits is the run as it will be: `runs.launch` prepares its directory
as for any run (project copy, ciphertext of its secrets, a secret answer
from its ticket, `spec.json`) and records it as `pending_approval`, which
`dispatch` never starts. What is approved is what runs, whatever changes
meanwhile, and no secret is asked again. Approved, it is `queued`, keeping
its launch time; rejected or expired, it ends so and its directory goes,
ciphertext with it.

```
run.start ─▶ pending_approval ──approval.approve──▶ queued ─▶ running ─▶ …
                    │ approval.reject
                    ├──────────────▶ rejected          the directory is removed
                    │ [approvals] expire_hours (24), by the tick
                    ├──────────────▶ expired
                    │ run.cancel
                    └──────────────▶ canceled
```

**Who** (`approvals.may_decide`). An administrator, or a member of
`cockpit-fleet-approver` (the right `approve`) whatever their role, even
none: such a member gets `whoami` and `approval.list`, `approve`, `reject`,
and the page shows them only the waiting runs, with what each would do
(template, project and revision, inventory and limit, dry run, answers,
which secrets were given). In `confirm`, also who launched it. In `other`,
not who launched it, except an administrator while `[approvals]
admins_exempt` is true (default), who could change the template anyway. A
run of a schedule (`created_by` `schedule:NAME`) waits in `other` even in
`confirm` (`approvals.request`); hence only an administrator turns on a
schedule of such a template ([Schedules](schedules.md), "Roles").

**Agents.** An ad-hoc command an agent asks for waits in `confirm` for the
person it acts for (`run.adhoc`), unless diagnostic
(`profiles.is_diagnostic`; [Agents](agents.md), "Profiles of the
assistant"): nobody reads what an agent runs, and a node's output may steer
it. Two ways round it:

- consent in the chat page (`consent.py`, table `chat_consents`): on "once"
  to the question of `run_adhoc`, the page calls `chat.consent` (admin, not
  a tool) with the `fleet-mcp` session and the arguments shown before it
  answers the agent; the agent's `run.adhoc` in that session, for that
  user, with the same digest of its checked parameters, within 10 minutes
  (`CONSENT_SECONDS`), uses it once and starts with an approval already
  `approved` by the person in `confirm` (`approvals.confirmed_before`,
  comment "confirmed in the chat page"). It covers that very call only;
- the mode `unattended` ([Agents](agents.md), "Modes without questions"):
  the command starts at once, `unattended` in its options, with no
  approval row.

`run.result` gives a waiting run as not done, with its mode, at once. An
agent never approves nor confirms, not even its user's run: the commands
refuse a call made for one whatever its role; `approval.list` is a tool,
deciding is not. At a terminal, a person does it through `fleet`.

**Records.** Table `approvals`, one row per run that waited: who asked and
when, until when, the mode, the decision, who and when, a comment. A
decision is claimed by a conditional update: two approvers at once give one
decision and a `conflict`. Every decision of a person is audited; an expiry
is in the journal. `run.get` carries the approval and whether the caller may
decide.

**Telling.** A rule may ask for `approval`: a run that starts waiting is
told to its channel with a link. A rejected or expired run is told as
`canceled` ([Notifications](notifications.md)).
