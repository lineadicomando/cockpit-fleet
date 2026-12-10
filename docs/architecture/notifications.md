# Notifications

A rule (`notify.py`) names the ends of a run to tell about (`failed`, which
covers `error`; `warned`, successful with warnings, [Runs with
warnings](warnings.md); `changed`; `succeeded`; `canceled`, which covers a run
rejected or expired before it started), a run waiting for approval
(`approval`), which runs (all, or those of one project, template, schedule
or inventory) and a channel. What a rule says about checks and about check
cycles (`late`, `caught_up`, `unprepared`, `prepared`) is in
[Checks](checks.md); a damaged database (`damaged`) and a backup that failed (`backup_failed`),
for the scope `all` only, in [Maintenance](maintenance.md). Channels (`channels.py`, standard library only):
Telegram, webhook, mail (SMTP), Matrix. Only playbook runs, ad-hoc commands
and workflows are told about (`RUN_KINDS`), not project jobs, check cycles
or scans.

```
reconcile → _finish(run)  ── rules ──▶ notifications (the outbox, one row per channel)
                                           │ writes /var/lib/cockpit-fleet/notify.wake
cockpit-fleet-notify.path ─────────────────┘
   ▼
cockpit-fleet-notify.service    User=cockpit-fleet, secrets/notify/ decrypted by PID 1
   │ fleetctl notification.deliver
   ▼
Telegram, webhook, SMTP, Matrix
```

**Waking without privilege.** The service account can start no unit but
runs, through `fleet-unit`. A path unit needs nothing of it: writing
`notify.wake` is enough, and a write while the delivery runs starts it once
more when it ends. Retries need no timer: the scheduler's tick writes the
file when a retry is due (`notify.wake_if_due`). No root code.

**Secrets.** A channel has one secret (bot token, access token, password;
optional for webhook and mail), stored with `fleet-secret` as
`n-<channel>-token`. `fleet-secret` keeps names beginning with `n-` in
`/etc/cockpit-fleet/secrets/notify/`; the unit's
`LoadCredentialEncrypted=notify:` on that directory has PID 1 decrypt
those and nothing else, into `notify_n-<channel>-token.cred`.
`notification.deliver` refuses to run without `CREDENTIALS_DIRECTORY`, so
only the unit delivers. A secret is never in the database, the journal or
an error: Telegram's token is part of the URL, and every error text is
masked before it is stored. A webhook URL may hold `$secret` (Slack,
Discord); otherwise the secret goes in a header the channel names.

**The outbox.** One row per run and channel, however many rules match (a
workflow run and each step are runs of their own); a run with changes that
one rule wants as `changed` and another as `succeeded` is told once, as
`changed`; one with warnings, as `warned` before either (`EVENTS` is the
order). A run with warnings or changes is `succeeded` too: a rule that
names `succeeded` alone tells it as before. A delivery tries channels one after the other, each request step
waiting 15 s at most (`channels.TIMEOUT`), so one that does not answer
delays the next by that much and is not tried again in the same delivery
(the unit's `TimeoutStartSec=10min` bounds the rest). A failure is retried
after 1, 2, 4 … minutes, at most an hour apart, for a day, then `failed`
(`notification.retry` by an administrator). Matrix gets the same
transaction id on a retry, so a request whose answer was lost is not posted
twice. A redirect is an error, not followed (it would carry a token
elsewhere). Anything else that fails while sending (a server not speaking
HTTP, a header a secret makes invalid) is a failed attempt like the others,
told by the error's class only, since its text may quote the secret, and
the delivery goes on. An error keeps an API's own reason, never the raw
body (viewers read errors, and the URL may be internal). A mail subject is
made one line (a host name may hold a line break). A secret with a control
character, or a space for Telegram and Matrix, is refused before sending.
Ended notifications are kept 90 days (pruned by the delivery).

**Grouping and limit.** `window` (seconds, per channel, 0 to 3600) makes a
notification wait: whatever else comes meanwhile leaves in the same
message. Beyond `max_per_hour` (default 20) messages in the last hour,
notifications wait until one more may go, then leave as one. A test
(`channel.test`) goes at once and alone.

**Messages.** English or Italian per channel, written in the backend
(`notify._WORDS`): outcome, the run's id, template, project, inventory, schedule, who
launched, start, end (its time alone on the same day) and duration in the
controller's time zone, hosts by outcome, which failed and which were
let pass (a workflow: how many steps had warnings; the payload's
`warnings` and `hosts.warned`); a link
`<[notifications] url>/fleet#/runs/ID` only when `url` is set (a controller
is mostly reached on the local network, by a name a phone cannot open; 2
December), otherwise `$link` is empty. A webhook body is a JSON template whose
strings have `$title`, `$text`, `$link`, `$count` replaced, and a string
that is only `"$events"` becomes the list of events. Substitution is inside
the parsed strings, so a message cannot change the shape of the JSON.

**The unit** is the backend unsandboxed as `cockpit-fleet-finish@` is,
plus what a program that only talks to the network can bear:
`RestrictAddressFamilies`, `@system-service`, no capabilities, no access to
runs, projects and inventories. HTTP goes through `[network] proxy`; mail
goes straight to its server.

**Roles.** An administrator creates channels and rules (`channel.create`,
`update`, `delete`, `test`; `rule.create`, `update`, `delete`), sets secrets,
sends tests and retries; any role sees channels (not their secrets), rules
and notifications (`channel.list`, `rule.list`, `notification.list`). A
channel is deleted once its secret is (`conflict` otherwise; the page
deletes both); `max_per_hour` takes 1 to 600. A rule or a channel turned off (`enabled`; a rule also
from a switch in its row) matches nothing; a channel turned off fails what
it had pending and takes no test or retry. Channels and rules are exported without secrets
([Export](export.md)). Tests: `notify.sh` ([Tests](tests.md)).
