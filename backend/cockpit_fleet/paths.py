"""Fixed locations used by the helpers and the systemd units."""

from pathlib import Path

STATE_DIR = Path("/var/lib/cockpit-fleet")
RUNS_DIR = STATE_DIR / "runs"
PROJECTS_DIR = STATE_DIR / "projects"
# The trees of the inventories written in the interface, each with its repository.
INVENTORIES_DIR = STATE_DIR / "inventories"
# The store: files that playbooks copy to nodes (storage.py). Beside it, on
# the same file system: uploads on their way in, and what each run was given.
STORE_DIR = STATE_DIR / "store"
STORE_UPLOADS = STATE_DIR / "store-uploads"
STORE_FARMS = STATE_DIR / "store-farms"
STORE_LOCK = STATE_DIR / "store.lock"
# Documents (documents.py): the tree, out of every run's reach; beside it the
# repository of its text, and what is being uploaded into it.
DOCUMENTS_DIR = STATE_DIR / "documents"
DOCUMENTS_REPO = STATE_DIR / "documents.git"
DOCUMENTS_UPLOADS = STATE_DIR / "documents-uploads"
DOCUMENTS_LOCK = STATE_DIR / "documents.lock"
# Old runs, state changes and audit records out of the database
# (archiving.py): read by administrators alone.
ARCHIVE_DIR = STATE_DIR / "archive"
# What can be computed again: the list of the installed modules.
CACHE_DIR = STATE_DIR / "cache"

# Encrypted credentials: written by root only, readable by the service user.
SECRETS_DIR = Path("/etc/cockpit-fleet/secrets")
# The secrets of notification channels, apart: cockpit-fleet-notify.service
# has PID 1 decrypt this whole directory, and nothing else.
NOTIFY_SECRETS_DIR = SECRETS_DIR / "notify"
NOTIFY_SECRET_PREFIX = "n-"  # noqa: S105  (a prefix of names, not a secret)

# Secret answers to a survey, encrypted, between the moment they are typed and
# the launch of the run that takes them. On tmpfs: what is never used is gone
# at the next boot, and tmpfiles removes it after an hour.
ANSWERS_DIR = Path("/run/cockpit-fleet/answers")
# The ciphertext of a run being started, copied there by fleet-unit, as root,
# for PID 1 to read: see credstage.py.
CREDS_STAGING_DIR = Path("/run/cockpit-fleet/creds")

COLLECTIONS_DIR = Path("/usr/share/cockpit-fleet/collections")
# Starters (starters.py): the package's, and an administrator's own.
STARTERS_DIR = Path("/usr/share/cockpit-fleet/starters")
LOCAL_STARTERS_DIR = Path("/etc/cockpit-fleet/starters")

DATABASE = STATE_DIR / "fleet.db"
# Held by the tick of the scheduler, so that two never launch the same thing.
SCHEDULER_LOCK = STATE_DIR / "scheduler.lock"
# Written when there is something to deliver: cockpit-fleet-notify.path
# starts the service that does it.
NOTIFY_WAKE = STATE_DIR / "notify.wake"
NOTIFY_LOCK = STATE_DIR / "notify.lock"
# Touched when the tick last looked for run directories with no run.
SWEEP_STAMP = STATE_DIR / "sweep.stamp"
# The outcome of the last check of the database (integrity.py).
INTEGRITY_FILE = STATE_DIR / "integrity.json"
# The backups the controller makes of itself (backups.py), and the outcome of
# the last one tried. Fixed: the scheduler's unit may write there alone.
BACKUP_DIR = Path("/var/backups/cockpit-fleet")
BACKUP_STATE = STATE_DIR / "backup.json"
CONFIG_FILE = Path("/etc/cockpit-fleet/config.toml")
LIBEXEC_DIR = Path("/usr/libexec/cockpit-fleet")

SERVICE_USER = "cockpit-fleet"
RUN_UNIT = "cockpit-fleet-run@{}.service"
FINISH_UNIT_FILE = Path("/usr/lib/systemd/system/cockpit-fleet-finish@.service")
SCHEDULER_TIMER = "cockpit-fleet-scheduler.timer"
NOTIFY_PATH_UNIT = "cockpit-fleet-notify.path"
RUN_UNIT_FILE = Path("/usr/lib/systemd/system/cockpit-fleet-run@.service")
