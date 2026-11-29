# Notifications: history

Archive: what was tried, measured and found while building notifications;
not needed to work on it.

- A path unit restarts its service when the file is written while the
  service runs: relied on with systemd 257, so a notification queued during
  a delivery is not left until the next tick.
- `systemd-analyze security` rated `cockpit-fleet-notify.service` 1.5.
