# Time series

The values the checks measure are kept over time (`metrics.py`), for the
charts and for sizing.

```
ingest ── a result's metrics ──▶ metric_series      one per host, check, metric, instance
                                 metric_points      (series, time) → value, as it came
                                 metric_hourly      (series, hour) → count, lowest, highest, sum
                                 metric_daily       (series, day)  → the same
```

**Narrow rows.** A series is a metric of a check on a host with its
instance (a mount point, a certificate). Its values are rows of a time in
whole seconds and the value, in `WITHOUT ROWID` tables keyed on series and
time: about 25 bytes a value, reached through the key. The time is the one
of the event that brought the result if within five minutes of the cycle
(`_SKEW`), else when it arrived. A second value of a series at the same
second is left out. An unreachable host, a failed task, a suppressed result
record nothing: a gap is a gap.

**Aggregates as values arrive.** Each value is added to the bucket of its
hour and of its day (UTC) by an upsert, so no pass reads values back and
the current hour is already in the charts; an average is sum over count.
Retention is deletion only: `[metrics] raw_days` (14), `hourly_days` (90),
`daily_days` (730), refused if they decrease. `metrics.prune` (from
`maintenance.tidy`) deletes one series after another through the key
(`series_id IN (…) AND ts < ?`); a series that stopped reporting goes a day
after its daily values. Deleting a host or a check takes its series.

**Reading.** `metric.query` (viewer) returns a host's series, narrowed by
check, metric and instance, over `since`–`until` (default the last day):
`auto` gives values as they came for a span up to two days within
`raw_days`, hourly up to 62 days within `hourly_days`, daily beyond; or
`raw`, `hour`, `day` as asked. At most 5000 values a series
(`MAX_POINTS`), saying when it was cut.

**Charts.** A host's page draws them under a check once its row is opened:
a day, a week, a month or a year (`SPANS`), one chart per metric, one line
per instance, loaded again when the check has new values. Aggregates of a
single line are drawn as their average with a band from lowest to highest.
A line breaks where the gap from the previous value is over 2.5 times the
usual one (the median, or the bucket of an aggregate), so an unreachable
host shows as a gap. A percentage is drawn from 0 to 100, anything else
from 0 unless it goes below; bytes get ticks at round binary sizes. What
turns the answer into lines: `src/lib/metrics.ts`, tested apart.

They use `@patternfly/react-charts` 8 (Victory 37), the major that goes
with PatternFly 6: about 380 kB minified, so the bundle is split
(`splitting` in `build.js`) and all charts, with those of the
[Overview](overview-page.md), are one chunk (`charts.tsx`; one each would
carry the same styles, which rpmlint refuses), loaded the first time a
chart is shown. `build.js` empties `dist/` before a build, since chunks are
named by hash and the package copies the whole directory. A page loaded
before an upgrade that asks for a chunk no longer there says to reload.

Growth at scale: [Checks](checks.md), "At scale"; timings:
[history](https://github.com/lineadicomando/cockpit-fleet/blob/main/docs/history/time-series.md).
