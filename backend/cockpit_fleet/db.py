"""The SQLite database: connection settings and schema migrations."""

import sqlite3
from pathlib import Path

from .errors import Unavailable

# Seconds a connection waits for another's lock. Long, because on a disk kept
# busy (a run that builds an image) a checkpoint's fsync alone takes many.
BUSY_TIMEOUT = 30

# One entry per schema version, each a list of statements. Append only:
# a released entry is never edited.
MIGRATIONS: list[list[str]] = [
    [
        """
        CREATE TABLE audit (
            id       INTEGER PRIMARY KEY AUTOINCREMENT,
            ts       REAL NOT NULL,
            uid      INTEGER NOT NULL,
            user     TEXT NOT NULL,
            role     TEXT,
            command  TEXT NOT NULL,
            params   TEXT NOT NULL,
            outcome  TEXT NOT NULL CHECK (outcome IN ('ok', 'denied', 'error')),
            detail   TEXT NOT NULL DEFAULT ''
        )
        """,
        "CREATE INDEX audit_ts ON audit (ts)",
    ],
    [
        """
        CREATE TABLE credentials (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL UNIQUE,
            kind        TEXT NOT NULL CHECK (kind IN ('machine', 'vault', 'source')),
            username    TEXT NOT NULL DEFAULT '',
            created_at  REAL NOT NULL
        )
        """,
        """
        CREATE TABLE projects (
            id             TEXT PRIMARY KEY,
            name           TEXT NOT NULL UNIQUE,
            kind           TEXT NOT NULL CHECK (kind IN ('local', 'git')),
            path           TEXT NOT NULL DEFAULT '',
            url            TEXT NOT NULL DEFAULT '',
            ref            TEXT NOT NULL DEFAULT '',
            credential_id  TEXT REFERENCES credentials (id),
            revision       TEXT NOT NULL DEFAULT '',
            synced_at      REAL,
            sync_error     TEXT NOT NULL DEFAULT '',
            created_at     REAL NOT NULL
        )
        """,
        """
        CREATE TABLE inventories (
            id                   TEXT PRIMARY KEY,
            name                 TEXT NOT NULL UNIQUE,
            kind                 TEXT NOT NULL CHECK (kind IN ('file', 'managed')),
            project_id           TEXT REFERENCES projects (id),
            path                 TEXT NOT NULL DEFAULT '',
            format               TEXT NOT NULL DEFAULT 'yaml' CHECK (format IN ('yaml', 'ini')),
            content              TEXT NOT NULL DEFAULT '',
            vault_credential_id  TEXT REFERENCES credentials (id),
            hosts                TEXT NOT NULL DEFAULT '[]',
            parsed_at            REAL,
            parse_error          TEXT NOT NULL DEFAULT '',
            created_at           REAL NOT NULL
        )
        """,
        """
        CREATE TABLE host_keys (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            host      TEXT NOT NULL,
            key_type  TEXT NOT NULL,
            key       TEXT NOT NULL,
            added_by  TEXT NOT NULL,
            added_at  REAL NOT NULL,
            UNIQUE (host, key_type)
        )
        """,
        """
        CREATE TABLE templates (
            id                     TEXT PRIMARY KEY,
            name                   TEXT NOT NULL UNIQUE,
            project_id             TEXT NOT NULL REFERENCES projects (id),
            playbook               TEXT NOT NULL,
            inventory_id           TEXT NOT NULL REFERENCES inventories (id),
            machine_credential_id  TEXT REFERENCES credentials (id),
            vault_credential_id    TEXT REFERENCES credentials (id),
            limit_hosts            TEXT NOT NULL DEFAULT '',
            tags                   TEXT NOT NULL DEFAULT '[]',
            skip_tags              TEXT NOT NULL DEFAULT '[]',
            extra_vars             TEXT NOT NULL DEFAULT '{}',
            forks                  INTEGER,
            verbosity              INTEGER NOT NULL DEFAULT 0,
            become                 INTEGER NOT NULL DEFAULT 0,
            created_at             REAL NOT NULL,
            updated_at             REAL NOT NULL
        )
        """,
        """
        CREATE TABLE runs (
            id                TEXT PRIMARY KEY,
            kind              TEXT NOT NULL CHECK (kind IN ('playbook', 'inventory', 'sync')),
            status            TEXT NOT NULL CHECK (status IN
                              ('queued', 'running', 'successful', 'failed', 'canceled', 'error')),
            title             TEXT NOT NULL,
            template_id       TEXT REFERENCES templates (id) ON DELETE SET NULL,
            project_id        TEXT REFERENCES projects (id) ON DELETE SET NULL,
            inventory_id      TEXT REFERENCES inventories (id) ON DELETE SET NULL,
            created_by        TEXT NOT NULL,
            created_at        REAL NOT NULL,
            started_at        REAL,
            finished_at       REAL,
            rc                INTEGER,
            revision          TEXT NOT NULL DEFAULT '',
            options           TEXT NOT NULL DEFAULT '{}',
            stats             TEXT NOT NULL DEFAULT '{}',
            error             TEXT NOT NULL DEFAULT '',
            cancel_requested  INTEGER NOT NULL DEFAULT 0
        )
        """,
        "CREATE INDEX runs_created ON runs (created_at)",
        "CREATE INDEX runs_status ON runs (status)",
    ],
    [
        # Several vaults per template, each with the identifier Ansible matches
        # against the label of the encrypted data.
        "ALTER TABLE credentials ADD COLUMN vault_id TEXT NOT NULL DEFAULT ''",
        """
        CREATE TABLE template_vaults (
            template_id    TEXT NOT NULL REFERENCES templates (id) ON DELETE CASCADE,
            credential_id  TEXT NOT NULL REFERENCES credentials (id),
            position       INTEGER NOT NULL,
            PRIMARY KEY (template_id, credential_id)
        )
        """,
        """
        INSERT INTO template_vaults (template_id, credential_id, position)
        SELECT id, vault_credential_id, 0 FROM templates WHERE vault_credential_id IS NOT NULL
        """,
        # The column cannot be dropped (it carries a foreign key); it is no longer used.
        "UPDATE templates SET vault_credential_id = NULL",
    ],
    [
        # The questions a template asks at launch; the answers become variables.
        "ALTER TABLE templates ADD COLUMN survey TEXT NOT NULL DEFAULT '[]'",
    ],
    [
        # Projects edited in the interface and jobs that check a playbook: two
        # more kinds. A CHECK cannot be altered, so both tables are rebuilt,
        # this time without the list of kinds: the commands validate it, and
        # the next kind will not need another rebuild.
        """
        CREATE TABLE projects_new (
            id             TEXT PRIMARY KEY,
            name           TEXT NOT NULL UNIQUE,
            kind           TEXT NOT NULL,
            path           TEXT NOT NULL DEFAULT '',
            url            TEXT NOT NULL DEFAULT '',
            ref            TEXT NOT NULL DEFAULT '',
            credential_id  TEXT REFERENCES credentials (id),
            revision       TEXT NOT NULL DEFAULT '',
            synced_at      REAL,
            sync_error     TEXT NOT NULL DEFAULT '',
            created_at     REAL NOT NULL
        )
        """,
        """
        INSERT INTO projects_new
        SELECT id, name, kind, path, url, ref, credential_id, revision, synced_at, sync_error,
               created_at
        FROM projects
        """,
        "DROP TABLE projects",
        "ALTER TABLE projects_new RENAME TO projects",
        """
        CREATE TABLE runs_new (
            id                TEXT PRIMARY KEY,
            kind              TEXT NOT NULL,
            status            TEXT NOT NULL CHECK (status IN
                              ('queued', 'running', 'successful', 'failed', 'canceled', 'error')),
            title             TEXT NOT NULL,
            template_id       TEXT REFERENCES templates (id) ON DELETE SET NULL,
            project_id        TEXT REFERENCES projects (id) ON DELETE SET NULL,
            inventory_id      TEXT REFERENCES inventories (id) ON DELETE SET NULL,
            created_by        TEXT NOT NULL,
            created_at        REAL NOT NULL,
            started_at        REAL,
            finished_at       REAL,
            rc                INTEGER,
            revision          TEXT NOT NULL DEFAULT '',
            options           TEXT NOT NULL DEFAULT '{}',
            stats             TEXT NOT NULL DEFAULT '{}',
            error             TEXT NOT NULL DEFAULT '',
            cancel_requested  INTEGER NOT NULL DEFAULT 0
        )
        """,
        # The row number is the cursor of the list of runs: it is kept.
        """
        INSERT INTO runs_new (rowid, id, kind, status, title, template_id, project_id,
                              inventory_id, created_by, created_at, started_at, finished_at, rc,
                              revision, options, stats, error, cancel_requested)
        SELECT rowid, id, kind, status, title, template_id, project_id, inventory_id, created_by,
               created_at, started_at, finished_at, rc, revision, options, stats, error,
               cancel_requested
        FROM runs
        """,
        "DROP TABLE runs",
        "ALTER TABLE runs_new RENAME TO runs",
        "CREATE INDEX runs_created ON runs (created_at)",
        "CREATE INDEX runs_status ON runs (status)",
    ],
    [
        # The collections a project asks for in its requirements file: when
        # they were last installed, and why the last attempt failed.
        "ALTER TABLE projects ADD COLUMN collections_at REAL",
        "ALTER TABLE projects ADD COLUMN collections_error TEXT NOT NULL DEFAULT ''",
    ],
    [
        # What a call came through when it was not the interface: an agent.
        "ALTER TABLE audit ADD COLUMN via TEXT NOT NULL DEFAULT ''",
    ],
    [
        # Schedules: a template launched at the times of an OnCalendar
        # expression, with the answers to its survey stored here.
        """
        CREATE TABLE schedules (
            id            TEXT PRIMARY KEY,
            name          TEXT NOT NULL UNIQUE,
            template_id   TEXT NOT NULL REFERENCES templates (id),
            calendar      TEXT NOT NULL,
            timezone      TEXT NOT NULL DEFAULT '',
            enabled       INTEGER NOT NULL DEFAULT 1,
            limit_hosts   TEXT NOT NULL DEFAULT '',
            check_mode    INTEGER NOT NULL DEFAULT 0,
            diff          INTEGER NOT NULL DEFAULT 0,
            answers       TEXT NOT NULL DEFAULT '{}',
            overlap       TEXT NOT NULL DEFAULT 'skip',
            catch_up      INTEGER NOT NULL DEFAULT 0,
            priority      INTEGER NOT NULL DEFAULT 0,
            random_delay  INTEGER NOT NULL DEFAULT 0,
            next_at       REAL,
            last_at       REAL,
            last_outcome  TEXT NOT NULL DEFAULT '',
            last_error    TEXT NOT NULL DEFAULT '',
            last_run_id   TEXT REFERENCES runs (id) ON DELETE SET NULL,
            created_by    TEXT NOT NULL,
            created_at    REAL NOT NULL,
            updated_at    REAL NOT NULL
        )
        """,
        "CREATE INDEX schedules_next ON schedules (enabled, next_at)",
        "ALTER TABLE runs ADD COLUMN schedule_id TEXT REFERENCES schedules (id) ON DELETE SET NULL",
        "ALTER TABLE runs ADD COLUMN priority INTEGER NOT NULL DEFAULT 0",
        "CREATE INDEX runs_schedule ON runs (schedule_id)",
    ],
    [
        # Notifications: where they go, which runs they are about, and the
        # outbox that cockpit-fleet-notify.service delivers from.
        """
        CREATE TABLE channels (
            id            TEXT PRIMARY KEY,
            name          TEXT NOT NULL UNIQUE,
            kind          TEXT NOT NULL,
            settings      TEXT NOT NULL DEFAULT '{}',
            language      TEXT NOT NULL DEFAULT 'en',
            enabled       INTEGER NOT NULL DEFAULT 1,
            group_window  INTEGER NOT NULL DEFAULT 0,
            max_per_hour  INTEGER NOT NULL DEFAULT 20,
            created_at    REAL NOT NULL,
            updated_at    REAL NOT NULL
        )
        """,
        """
        CREATE TABLE notify_rules (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL UNIQUE,
            channel_id  TEXT NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
            events      TEXT NOT NULL DEFAULT '[]',
            scope       TEXT NOT NULL DEFAULT 'all',
            scope_id    TEXT,
            enabled     INTEGER NOT NULL DEFAULT 1,
            created_at  REAL NOT NULL
        )
        """,
        """
        CREATE TABLE notifications (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            channel_id  TEXT NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
            event       TEXT NOT NULL,
            run_id      TEXT REFERENCES runs (id) ON DELETE SET NULL,
            payload     TEXT NOT NULL DEFAULT '{}',
            state       TEXT NOT NULL DEFAULT 'pending',
            attempts    INTEGER NOT NULL DEFAULT 0,
            next_at     REAL NOT NULL,
            message     INTEGER,
            error       TEXT NOT NULL DEFAULT '',
            created_at  REAL NOT NULL,
            sent_at     REAL
        )
        """,
        "CREATE INDEX notifications_due ON notifications (state, channel_id, next_at)",
        "CREATE INDEX notifications_created ON notifications (created_at)",
    ],
    [
        # Checks: the hosts of the inventories, the checks applied to their
        # groups, the state of each check on each host and its changes, and
        # the windows in which a host is in maintenance.
        """
        CREATE TABLE hosts (
            id            TEXT PRIMARY KEY,
            inventory_id  TEXT NOT NULL REFERENCES inventories (id) ON DELETE CASCADE,
            name          TEXT NOT NULL,
            address       TEXT NOT NULL DEFAULT '',
            groups        TEXT NOT NULL DEFAULT '[]',
            platform      TEXT NOT NULL DEFAULT '',
            os            TEXT NOT NULL DEFAULT '',
            facts         TEXT NOT NULL DEFAULT '{}',
            facts_at      REAL,
            reachable     INTEGER,
            created_at    REAL NOT NULL,
            UNIQUE (inventory_id, name)
        )
        """,
        """
        CREATE TABLE checks (
            id                     TEXT PRIMARY KEY,
            name                   TEXT NOT NULL UNIQUE,
            kind                   TEXT NOT NULL,
            inventory_id           TEXT NOT NULL REFERENCES inventories (id),
            host_group             TEXT NOT NULL DEFAULT 'all',
            interval               INTEGER NOT NULL,
            retry_interval         INTEGER NOT NULL,
            max_attempts           INTEGER NOT NULL DEFAULT 3,
            params                 TEXT NOT NULL DEFAULT '{}',
            thresholds             TEXT NOT NULL DEFAULT '{}',
            machine_credential_id  TEXT REFERENCES credentials (id),
            become                 INTEGER NOT NULL DEFAULT 0,
            project_id             TEXT REFERENCES projects (id),
            playbook               TEXT NOT NULL DEFAULT '',
            enabled                INTEGER NOT NULL DEFAULT 1,
            created_by             TEXT NOT NULL,
            created_at             REAL NOT NULL,
            updated_at             REAL NOT NULL
        )
        """,
        """
        CREATE TABLE check_states (
            host_id         TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
            check_id        TEXT NOT NULL REFERENCES checks (id) ON DELETE CASCADE,
            state           INTEGER,
            hard_state      INTEGER NOT NULL DEFAULT 0,
            state_type      TEXT NOT NULL DEFAULT 'hard',
            attempt         INTEGER NOT NULL DEFAULT 0,
            summary         TEXT NOT NULL DEFAULT '',
            metrics         TEXT NOT NULL DEFAULT '[]',
            details         TEXT NOT NULL DEFAULT '{}',
            checked_at      REAL,
            changed_at      REAL,
            next_at         REAL,
            run_id          TEXT,
            history         TEXT NOT NULL DEFAULT '[]',
            flapping        INTEGER NOT NULL DEFAULT 0,
            ack_by          TEXT NOT NULL DEFAULT '',
            ack_at          REAL,
            ack_comment     TEXT NOT NULL DEFAULT '',
            notified_state  INTEGER NOT NULL DEFAULT 0,
            notified_at     REAL,
            PRIMARY KEY (host_id, check_id)
        )
        """,
        "CREATE INDEX check_states_due ON check_states (next_at)",
        "CREATE INDEX check_states_check ON check_states (check_id)",
        """
        CREATE TABLE state_changes (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            host_id     TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
            check_id    TEXT NOT NULL REFERENCES checks (id) ON DELETE CASCADE,
            ts          REAL NOT NULL,
            state       INTEGER NOT NULL,
            state_type  TEXT NOT NULL,
            summary     TEXT NOT NULL DEFAULT ''
        )
        """,
        "CREATE INDEX state_changes_of ON state_changes (host_id, check_id, ts)",
        "CREATE INDEX state_changes_ts ON state_changes (ts)",
        """
        CREATE TABLE maintenances (
            id            TEXT PRIMARY KEY,
            inventory_id  TEXT NOT NULL REFERENCES inventories (id) ON DELETE CASCADE,
            host_group    TEXT NOT NULL DEFAULT '',
            host_id       TEXT REFERENCES hosts (id) ON DELETE CASCADE,
            starts_at     REAL NOT NULL,
            ends_at       REAL NOT NULL,
            comment       TEXT NOT NULL DEFAULT '',
            created_by    TEXT NOT NULL,
            created_at    REAL NOT NULL
        )
        """,
        "CREATE INDEX maintenances_ends ON maintenances (ends_at)",
        # Rules about checks: a group of an inventory as their scope.
        "ALTER TABLE notify_rules ADD COLUMN scope_group TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE notifications ADD COLUMN host_id TEXT"
        " REFERENCES hosts (id) ON DELETE SET NULL",
        "ALTER TABLE notifications ADD COLUMN check_id TEXT"
        " REFERENCES checks (id) ON DELETE SET NULL",
    ],
    [
        # The inventory of hosts: the last snapshot of each, its history as
        # changes only, the updates it lacks, and the drift of compliance checks.
        """
        CREATE TABLE cmdb_hosts (
            host_id          TEXT PRIMARY KEY REFERENCES hosts (id) ON DELETE CASCADE,
            collected_at     REAL,
            vendor           TEXT NOT NULL DEFAULT '',
            model            TEXT NOT NULL DEFAULT '',
            serial           TEXT NOT NULL DEFAULT '',
            bios             TEXT NOT NULL DEFAULT '',
            virtual          TEXT NOT NULL DEFAULT '',
            cpu_model        TEXT NOT NULL DEFAULT '',
            cpus             INTEGER,
            memory           INTEGER,
            boot_at          REAL,
            disks            TEXT NOT NULL DEFAULT '[]',
            interfaces       TEXT NOT NULL DEFAULT '[]',
            package_manager  TEXT NOT NULL DEFAULT '',
            updates_at       REAL,
            update_manager   TEXT NOT NULL DEFAULT ''
        )
        """,
        """
        CREATE TABLE cmdb_packages (
            host_id  TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
            name     TEXT NOT NULL,
            arch     TEXT NOT NULL DEFAULT '',
            version  TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (host_id, name, arch)
        )
        """,
        "CREATE INDEX cmdb_packages_name ON cmdb_packages (name)",
        """
        CREATE TABLE cmdb_services (
            host_id  TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
            name     TEXT NOT NULL,
            state    TEXT NOT NULL DEFAULT '',
            enabled  TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (host_id, name)
        )
        """,
        """
        CREATE TABLE cmdb_updates (
            host_id    TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
            name       TEXT NOT NULL,
            current    TEXT NOT NULL DEFAULT '',
            available  TEXT NOT NULL DEFAULT '',
            security   INTEGER NOT NULL DEFAULT 0,
            source     TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (host_id, name)
        )
        """,
        """
        CREATE TABLE cmdb_changes (
            id       INTEGER PRIMARY KEY AUTOINCREMENT,
            host_id  TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
            ts       REAL NOT NULL,
            area     TEXT NOT NULL,
            name     TEXT NOT NULL,
            before   TEXT NOT NULL DEFAULT '',
            after    TEXT NOT NULL DEFAULT ''
        )
        """,
        "CREATE INDEX cmdb_changes_of ON cmdb_changes (host_id, id)",
        "CREATE INDEX cmdb_changes_ts ON cmdb_changes (ts)",
        """
        CREATE TABLE drift (
            host_id   TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
            check_id  TEXT NOT NULL REFERENCES checks (id) ON DELETE CASCADE,
            ts        REAL NOT NULL,
            changes   TEXT NOT NULL DEFAULT '[]',
            PRIMARY KEY (host_id, check_id)
        )
        """,
    ],
    [
        # Time series: one row per metric of a check on a host, and its
        # values as narrow rows keyed by the series and the time, so that a
        # value costs a few bytes. The hourly and daily aggregates are kept
        # up to date as values arrive; each table has its own retention.
        """
        CREATE TABLE metric_series (
            id        INTEGER PRIMARY KEY,
            host_id   TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
            check_id  TEXT NOT NULL REFERENCES checks (id) ON DELETE CASCADE,
            name      TEXT NOT NULL,
            instance  TEXT NOT NULL DEFAULT '',
            unit      TEXT NOT NULL DEFAULT '',
            last_at   REAL NOT NULL,
            UNIQUE (host_id, check_id, name, instance)
        )
        """,
        "CREATE INDEX metric_series_check ON metric_series (check_id)",
        """
        CREATE TABLE metric_points (
            series_id  INTEGER NOT NULL REFERENCES metric_series (id) ON DELETE CASCADE,
            ts         INTEGER NOT NULL,
            value      REAL NOT NULL,
            PRIMARY KEY (series_id, ts)
        ) WITHOUT ROWID
        """,
        """
        CREATE TABLE metric_hourly (
            series_id  INTEGER NOT NULL REFERENCES metric_series (id) ON DELETE CASCADE,
            ts         INTEGER NOT NULL,
            n          INTEGER NOT NULL,
            low        REAL NOT NULL,
            high       REAL NOT NULL,
            total      REAL NOT NULL,
            PRIMARY KEY (series_id, ts)
        ) WITHOUT ROWID
        """,
        """
        CREATE TABLE metric_daily (
            series_id  INTEGER NOT NULL REFERENCES metric_series (id) ON DELETE CASCADE,
            ts         INTEGER NOT NULL,
            n          INTEGER NOT NULL,
            low        REAL NOT NULL,
            high       REAL NOT NULL,
            total      REAL NOT NULL,
            PRIMARY KEY (series_id, ts)
        ) WITHOUT ROWID
        """,
    ],
    [
        # The output of a run is deleted after [runs] keep_days; its row stays,
        # with its outcome, and says when.
        "ALTER TABLE runs ADD COLUMN pruned_at REAL",
        "CREATE INDEX runs_unpruned ON runs (finished_at) WHERE pruned_at IS NULL",
    ],
    [
        # What each check cycle took, kept after the cycle itself is deleted:
        # the planner sizes the next cycles of the same group on it. The run
        # is gone after a day, so run_id refers to nothing.
        """
        CREATE TABLE cycles (
            run_id        TEXT PRIMARY KEY,
            inventory_id  TEXT NOT NULL REFERENCES inventories (id) ON DELETE CASCADE,
            grp           TEXT NOT NULL DEFAULT '',
            slow          INTEGER NOT NULL DEFAULT 0,
            status        TEXT NOT NULL,
            started_at    REAL NOT NULL,
            finished_at   REAL NOT NULL,
            hosts         INTEGER NOT NULL,
            checks        INTEGER NOT NULL,
            forks         INTEGER NOT NULL,
            memory_peak   INTEGER,
            cpu_usec      INTEGER
        )
        """,
        "CREATE INDEX cycles_of ON cycles (inventory_id, grp, finished_at)",
        "CREATE INDEX cycles_finished ON cycles (finished_at)",
    ],
    [
        # A state still held by a cycle when it is due again is skipped, not
        # doubled: how many of its due times were, for the cycle that holds
        # it; how many the cycle held past, kept with what it took; and the
        # groups whose cycles fall behind, told about once.
        "ALTER TABLE check_states ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE cycles ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0",
        """
        CREATE TABLE cycle_lag (
            inventory_id  TEXT NOT NULL REFERENCES inventories (id) ON DELETE CASCADE,
            grp           TEXT NOT NULL DEFAULT '',
            streak        INTEGER NOT NULL DEFAULT 0,
            since         REAL NOT NULL,
            skipped_at    REAL NOT NULL,
            told          INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (inventory_id, grp)
        )
        """,
    ],
    [
        # Approvals: a template may ask that each of its runs be approved by
        # someone else before it starts. Such a run waits, prepared, as
        # pending_approval, and ends as rejected or expired if not approved;
        # the status has to be rebuilt to admit them. Who asked and who
        # decided are in a table of their own, one row per run that waited.
        "ALTER TABLE templates ADD COLUMN needs_approval INTEGER NOT NULL DEFAULT 0",
        """
        CREATE TABLE runs_new (
            id                TEXT PRIMARY KEY,
            kind              TEXT NOT NULL,
            status            TEXT NOT NULL CHECK (status IN
                              ('pending_approval', 'queued', 'running', 'successful', 'failed',
                               'canceled', 'error', 'rejected', 'expired')),
            title             TEXT NOT NULL,
            template_id       TEXT REFERENCES templates (id) ON DELETE SET NULL,
            project_id        TEXT REFERENCES projects (id) ON DELETE SET NULL,
            inventory_id      TEXT REFERENCES inventories (id) ON DELETE SET NULL,
            created_by        TEXT NOT NULL,
            created_at        REAL NOT NULL,
            started_at        REAL,
            finished_at       REAL,
            rc                INTEGER,
            revision          TEXT NOT NULL DEFAULT '',
            options           TEXT NOT NULL DEFAULT '{}',
            stats             TEXT NOT NULL DEFAULT '{}',
            error             TEXT NOT NULL DEFAULT '',
            cancel_requested  INTEGER NOT NULL DEFAULT 0,
            schedule_id       TEXT REFERENCES schedules (id) ON DELETE SET NULL,
            priority          INTEGER NOT NULL DEFAULT 0,
            pruned_at         REAL
        )
        """,
        """
        INSERT INTO runs_new (rowid, id, kind, status, title, template_id, project_id,
                              inventory_id, created_by, created_at, started_at, finished_at, rc,
                              revision, options, stats, error, cancel_requested, schedule_id,
                              priority, pruned_at)
        SELECT rowid, id, kind, status, title, template_id, project_id, inventory_id, created_by,
               created_at, started_at, finished_at, rc, revision, options, stats, error,
               cancel_requested, schedule_id, priority, pruned_at
        FROM runs
        """,
        "DROP TABLE runs",
        "ALTER TABLE runs_new RENAME TO runs",
        "CREATE INDEX runs_created ON runs (created_at)",
        "CREATE INDEX runs_status ON runs (status)",
        "CREATE INDEX runs_schedule ON runs (schedule_id)",
        "CREATE INDEX runs_unpruned ON runs (finished_at) WHERE pruned_at IS NULL",
        """
        CREATE TABLE approvals (
            run_id        TEXT PRIMARY KEY REFERENCES runs (id) ON DELETE CASCADE,
            requested_by  TEXT NOT NULL,
            requested_at  REAL NOT NULL,
            expires_at    REAL NOT NULL,
            decision      TEXT NOT NULL DEFAULT ''
                          CHECK (decision IN ('', 'approved', 'rejected', 'expired')),
            decided_by    TEXT NOT NULL DEFAULT '',
            decided_at    REAL,
            comment       TEXT NOT NULL DEFAULT ''
        )
        """,
        "CREATE INDEX approvals_open ON approvals (expires_at) WHERE decision = ''",
    ],
    [
        # Workflows: a graph of templates. Its steps and links are kept as
        # JSON, checked by the commands; which templates it uses is a table,
        # so that a template in use cannot be deleted. A run of a workflow is
        # a run of kind workflow; its steps are runs that refer to it, by the
        # step of the graph they are. What a playbook passed on with
        # set_stats is kept with its run.
        """
        CREATE TABLE workflows (
            id           TEXT PRIMARY KEY,
            name         TEXT NOT NULL UNIQUE,
            description  TEXT NOT NULL DEFAULT '',
            nodes        TEXT NOT NULL DEFAULT '[]',
            edges        TEXT NOT NULL DEFAULT '[]',
            created_at   REAL NOT NULL,
            updated_at   REAL NOT NULL
        )
        """,
        """
        CREATE TABLE workflow_templates (
            workflow_id  TEXT NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
            template_id  TEXT NOT NULL REFERENCES templates (id),
            PRIMARY KEY (workflow_id, template_id)
        )
        """,
        "CREATE INDEX workflow_templates_of ON workflow_templates (template_id)",
        "ALTER TABLE runs ADD COLUMN workflow_id TEXT REFERENCES workflows (id) ON DELETE SET NULL",
        "ALTER TABLE runs ADD COLUMN workflow_run_id TEXT REFERENCES runs (id) ON DELETE SET NULL",
        "ALTER TABLE runs ADD COLUMN workflow_node TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE runs ADD COLUMN artifacts TEXT NOT NULL DEFAULT '{}'",
        "CREATE INDEX runs_workflow ON runs (workflow_run_id) WHERE workflow_run_id IS NOT NULL",
        "CREATE INDEX runs_of_workflow ON runs (workflow_id) WHERE workflow_id IS NOT NULL",
    ],
    [
        # Check cycles that could not be prepared, by inventory and group, so
        # that a cause that lasts is told once and its end told too.
        """
        CREATE TABLE cycle_faults (
            inventory_id  TEXT NOT NULL REFERENCES inventories (id) ON DELETE CASCADE,
            grp           TEXT NOT NULL DEFAULT '',
            reason        TEXT NOT NULL DEFAULT '',
            since         REAL NOT NULL,
            PRIMARY KEY (inventory_id, grp)
        )
        """,
    ],
    [
        # The last run of each template, which template.list shows.
        "CREATE INDEX runs_template ON runs (template_id) WHERE template_id IS NOT NULL",
    ],
    [
        # An inventory written in the interface is a tree of files with a git
        # repository beside it, like a managed project: the commit it is at.
        # Its text (content) is made the first file of the tree when the tree
        # is first needed, then emptied.
        "ALTER TABLE inventories ADD COLUMN revision TEXT NOT NULL DEFAULT ''",
    ],
    [
        # Sets of variables that job templates take, several in order, before
        # their own extra variables. One in use cannot be deleted.
        """
        CREATE TABLE variable_sets (
            id           TEXT PRIMARY KEY,
            name         TEXT NOT NULL UNIQUE,
            description  TEXT NOT NULL DEFAULT '',
            variables    TEXT NOT NULL DEFAULT '{}',
            created_at   REAL NOT NULL,
            updated_at   REAL NOT NULL
        )
        """,
        """
        CREATE TABLE template_variable_sets (
            template_id  TEXT NOT NULL REFERENCES templates (id) ON DELETE CASCADE,
            set_id       TEXT NOT NULL REFERENCES variable_sets (id),
            position     INTEGER NOT NULL,
            PRIMARY KEY (template_id, set_id)
        )
        """,
    ],
    [
        # The profile of the assistant a call made for an agent was held to.
        "ALTER TABLE audit ADD COLUMN profile TEXT NOT NULL DEFAULT ''",
    ],
    [
        # The fleet-mcp a call made for an agent came through: what the runs
        # an autonomous agent launches are counted by.
        "ALTER TABLE audit ADD COLUMN session TEXT NOT NULL DEFAULT ''",
        "CREATE INDEX audit_session ON audit (session) WHERE session != ''",
    ],
    [
        # Modes of approval instead of yes or no: needs_approval, left in
        # place unused, was another person. Steps of workflows say it in
        # their JSON; those kept in the options of past runs are read as
        # they are (workflows.step_mode).
        "ALTER TABLE templates ADD COLUMN approval TEXT NOT NULL DEFAULT 'none'",
        "UPDATE templates SET approval = 'other' WHERE needs_approval",
        """
        UPDATE workflows SET nodes = (
            SELECT json_group_array(json(json_set(json_remove(step.value, '$.needs_approval'),
                '$.approval', CASE WHEN json_extract(step.value, '$.needs_approval')
                                   THEN 'other' ELSE 'none' END)))
            FROM json_each(workflows.nodes) AS step)
        WHERE json_array_length(nodes) > 0
        """,
        "ALTER TABLE approvals ADD COLUMN mode TEXT NOT NULL DEFAULT 'other'",
    ],
    [
        # Who accepted the risks of a profile of the assistant beyond
        # assisted, once: chat.start refuses that profile to anyone else.
        """
        CREATE TABLE profile_acceptances (
            user         TEXT NOT NULL,
            profile      TEXT NOT NULL,
            accepted_at  REAL NOT NULL,
            PRIMARY KEY (user, profile)
        )
        """,
    ],
    [
        # The files of the store, by their path in it; the tree itself is on
        # disk. inode, size and mtime_ns tell a file changed since it was
        # seen, whose digest is then taken again (NULL until it is).
        """
        CREATE TABLE store_files (
            path        TEXT PRIMARY KEY,
            size        INTEGER NOT NULL,
            mtime_ns    INTEGER NOT NULL,
            inode       INTEGER NOT NULL,
            sha256      TEXT,
            origin      TEXT NOT NULL,
            source      TEXT NOT NULL DEFAULT '',
            updated_by  TEXT,
            updated_at  REAL NOT NULL
        )
        """,
    ],
    [
        # Where a file of the store downloaded from a URL came from, to check
        # it against: the validators the server gave (ETag, Last-Modified),
        # how often the tick checks it, and how the last check went. A file
        # replaced by other means leaves its source.
        """
        CREATE TABLE store_sources (
            path          TEXT PRIMARY KEY,
            url           TEXT NOT NULL,
            sha256        TEXT NOT NULL DEFAULT '',
            etag          TEXT NOT NULL DEFAULT '',
            last_modified TEXT NOT NULL DEFAULT '',
            every         TEXT NOT NULL DEFAULT 'never'
                          CHECK (every IN ('never', 'daily', 'weekly', 'monthly')),
            checked_at    REAL,
            changed_at    REAL,
            tried_at      REAL,
            error         TEXT NOT NULL DEFAULT '',
            updated_by    TEXT,
            updated_at    REAL NOT NULL
        )
        """,
        "INSERT INTO store_sources (path, url, checked_at, changed_at, updated_by, updated_at)"
        " SELECT path, source, updated_at, updated_at, updated_by, updated_at FROM store_files"
        " WHERE origin = 'url' AND source != ''",
    ],
    [
        # Secret variables of a set: name -> slot, the value encrypted by
        # fleet-secret as s-SLOT, never here. An inventory takes sets too,
        # before those of a template; one in use cannot be deleted.
        "ALTER TABLE variable_sets ADD COLUMN secrets TEXT NOT NULL DEFAULT '{}'",
        """
        CREATE TABLE inventory_variable_sets (
            inventory_id TEXT NOT NULL REFERENCES inventories (id) ON DELETE CASCADE,
            set_id       TEXT NOT NULL REFERENCES variable_sets (id),
            position     INTEGER NOT NULL,
            PRIMARY KEY (inventory_id, set_id)
        )
        """,
    ],
    [
        # A managed project or inventory kept as a starter: offered by
        # starter.list, used by no run.
        "ALTER TABLE projects ADD COLUMN starter INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE inventories ADD COLUMN starter INTEGER NOT NULL DEFAULT 0",
    ],
    [
        # What a schedule sets in place of its template's tags, tags to
        # skip, forks and verbosity (runs.OVERRIDES): only what it gave.
        "ALTER TABLE schedules ADD COLUMN overrides TEXT NOT NULL DEFAULT '{}'",
    ],
    [
        # The project and the inventory a workflow takes its steps from, each
        # if it has one: a step is then a template of that one.
        "ALTER TABLE workflows ADD COLUMN project_id TEXT REFERENCES projects (id)",
        "ALTER TABLE workflows ADD COLUMN inventory_id TEXT REFERENCES inventories (id)",
    ],
    [
        # The hard state in force after a change: a result suppressed because
        # the host could not be reached is unknown, but changes no hard
        # state. Rows written before have none (the Overview takes state).
        "ALTER TABLE state_changes ADD COLUMN hard_state INTEGER",
    ],
    [
        # A schedule launches a job template or a workflow, one of the two:
        # rebuilt, since template_id can no longer be NOT NULL.
        """
        CREATE TABLE schedules_new (
            id            TEXT PRIMARY KEY,
            name          TEXT NOT NULL UNIQUE,
            template_id   TEXT REFERENCES templates (id),
            workflow_id   TEXT REFERENCES workflows (id),
            calendar      TEXT NOT NULL,
            timezone      TEXT NOT NULL DEFAULT '',
            enabled       INTEGER NOT NULL DEFAULT 1,
            limit_hosts   TEXT NOT NULL DEFAULT '',
            check_mode    INTEGER NOT NULL DEFAULT 0,
            diff          INTEGER NOT NULL DEFAULT 0,
            answers       TEXT NOT NULL DEFAULT '{}',
            overlap       TEXT NOT NULL DEFAULT 'skip',
            catch_up      INTEGER NOT NULL DEFAULT 0,
            priority      INTEGER NOT NULL DEFAULT 0,
            random_delay  INTEGER NOT NULL DEFAULT 0,
            next_at       REAL,
            last_at       REAL,
            last_outcome  TEXT NOT NULL DEFAULT '',
            last_error    TEXT NOT NULL DEFAULT '',
            last_run_id   TEXT REFERENCES runs (id) ON DELETE SET NULL,
            created_by    TEXT NOT NULL,
            created_at    REAL NOT NULL,
            updated_at    REAL NOT NULL,
            overrides     TEXT NOT NULL DEFAULT '{}',
            CHECK ((template_id IS NULL) != (workflow_id IS NULL))
        )
        """,
        """
        INSERT INTO schedules_new (rowid, id, name, template_id, calendar, timezone, enabled,
                                   limit_hosts, check_mode, diff, answers, overlap, catch_up,
                                   priority, random_delay, next_at, last_at, last_outcome,
                                   last_error, last_run_id, created_by, created_at, updated_at,
                                   overrides)
        SELECT rowid, id, name, template_id, calendar, timezone, enabled, limit_hosts,
               check_mode, diff, answers, overlap, catch_up, priority, random_delay, next_at,
               last_at, last_outcome, last_error, last_run_id, created_by, created_at,
               updated_at, overrides
        FROM schedules
        """,
        "DROP TABLE schedules",
        "ALTER TABLE schedules_new RENAME TO schedules",
        "CREATE INDEX schedules_next ON schedules (enabled, next_at)",
    ],
    [
        # The hosts a scan of a subnet found (netscan.py), kept with the run.
        """
        CREATE TABLE netscan_hosts (
            run_id        TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
            address       TEXT NOT NULL,
            mac           TEXT NOT NULL DEFAULT '',
            mac_source    TEXT NOT NULL DEFAULT '',
            dns_name      TEXT NOT NULL DEFAULT '',
            netbios_name  TEXT NOT NULL DEFAULT '',
            workgroup     TEXT NOT NULL DEFAULT '',
            ports         TEXT NOT NULL DEFAULT '[]',
            seen          TEXT NOT NULL DEFAULT '[]',
            self          INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (run_id, address)
        )
        """,
    ],
    [
        # The session of fleet-mcp whose agent launched a run, for the person
        # it acts for to cancel what it launched (chat.cancel_runs).
        "ALTER TABLE runs ADD COLUMN session TEXT NOT NULL DEFAULT ''",
        "CREATE INDEX runs_session ON runs (session) WHERE session != ''",
        # The runs a person allowed an agent of theirs acting without asking
        # beyond [chat] autonomous_runs, in one session (chat.grant_runs).
        """
        CREATE TABLE session_grants (
            session     TEXT NOT NULL,
            user        TEXT NOT NULL,
            runs        INTEGER NOT NULL,
            granted_at  REAL NOT NULL
        )
        """,
        "CREATE INDEX session_grants_session ON session_grants (session, user)",
    ],
    [
        # The runs a person chose, when the conversation began, that an agent
        # of theirs acting without asking may launch in one session, in place
        # of [chat] autonomous_runs (chat.limit_runs); the grants add to it.
        """
        CREATE TABLE session_limits (
            session  TEXT NOT NULL,
            user     TEXT NOT NULL,
            runs     INTEGER NOT NULL,
            set_at   REAL NOT NULL,
            PRIMARY KEY (session, user)
        )
        """,
    ],
    [
        # The files of the documents that are not text, out of the history
        # of the text: attachments, and exports kept beside a document; where
        # each came from (source: the document, or what it was taken from).
        """
        CREATE TABLE document_files (
            path        TEXT PRIMARY KEY,
            size        INTEGER NOT NULL,
            sha256      TEXT NOT NULL,
            origin      TEXT NOT NULL,
            source      TEXT NOT NULL DEFAULT '',
            created_by  TEXT,
            created_at  REAL NOT NULL
        )
        """,
    ],
    [
        # The inventory chosen at launch: a template's inventory_id is its
        # default, these the others it allows (or any, with any_inventory);
        # the machine credential of an inventory serves a run whose template
        # has none, and a check with none; a schedule keeps the inventory it
        # launches on (none: the template's default, or each step's).
        "ALTER TABLE inventories ADD COLUMN machine_credential_id TEXT REFERENCES credentials (id)",
        "ALTER TABLE templates ADD COLUMN any_inventory INTEGER NOT NULL DEFAULT 0",
        """
        CREATE TABLE template_inventories (
            template_id   TEXT NOT NULL REFERENCES templates (id) ON DELETE CASCADE,
            inventory_id  TEXT NOT NULL REFERENCES inventories (id),
            PRIMARY KEY (template_id, inventory_id)
        )
        """,
        "CREATE INDEX template_inventories_of ON template_inventories (inventory_id)",
        "ALTER TABLE schedules ADD COLUMN inventory_id TEXT REFERENCES inventories (id)",
    ],
    [
        # A template may have no default inventory: every launch then chooses
        # one among those it allows. SQLite drops NOT NULL only by a rebuild.
        """
        CREATE TABLE templates_new (
            id                     TEXT PRIMARY KEY,
            name                   TEXT NOT NULL UNIQUE,
            project_id             TEXT NOT NULL REFERENCES projects (id),
            playbook               TEXT NOT NULL,
            inventory_id           TEXT REFERENCES inventories (id),
            machine_credential_id  TEXT REFERENCES credentials (id),
            vault_credential_id    TEXT REFERENCES credentials (id),
            limit_hosts            TEXT NOT NULL DEFAULT '',
            tags                   TEXT NOT NULL DEFAULT '[]',
            skip_tags              TEXT NOT NULL DEFAULT '[]',
            extra_vars             TEXT NOT NULL DEFAULT '{}',
            forks                  INTEGER,
            verbosity              INTEGER NOT NULL DEFAULT 0,
            become                 INTEGER NOT NULL DEFAULT 0,
            created_at             REAL NOT NULL,
            updated_at             REAL NOT NULL,
            survey                 TEXT NOT NULL DEFAULT '[]',
            needs_approval         INTEGER NOT NULL DEFAULT 0,
            approval               TEXT NOT NULL DEFAULT 'none',
            any_inventory          INTEGER NOT NULL DEFAULT 0
        )
        """,
        """
        INSERT INTO templates_new (rowid, id, name, project_id, playbook, inventory_id,
                                   machine_credential_id, vault_credential_id, limit_hosts,
                                   tags, skip_tags, extra_vars, forks, verbosity, become,
                                   created_at, updated_at, survey, needs_approval, approval,
                                   any_inventory)
        SELECT rowid, id, name, project_id, playbook, inventory_id, machine_credential_id,
               vault_credential_id, limit_hosts, tags, skip_tags, extra_vars, forks,
               verbosity, become, created_at, updated_at, survey, needs_approval, approval,
               any_inventory
        FROM templates
        """,
        "DROP TABLE templates",
        "ALTER TABLE templates_new RENAME TO templates",
    ],
    [
        # A call of an agent a person allowed in the chat page before the
        # agent made it, by the digest of its parameters: the ad-hoc command
        # it is starts at once instead of waiting to be confirmed again
        # (chat.consent, consent.py). Used once.
        """
        CREATE TABLE chat_consents (
            session   TEXT NOT NULL,
            user      TEXT NOT NULL,
            command   TEXT NOT NULL,
            digest    TEXT NOT NULL,
            given_at  REAL NOT NULL,
            used_at   REAL
        )
        """,
        "CREATE INDEX chat_consents_session ON chat_consents (session, user)",
    ],
    [
        # The sessions of fleet-mcp in which a person let an agent of theirs
        # in the profile administrator act without asking (chat.unattended).
        """
        CREATE TABLE unattended_sessions (
            session  TEXT NOT NULL,
            user     TEXT NOT NULL,
            set_at   REAL NOT NULL,
            PRIMARY KEY (session, user)
        )
        """,
    ],
    [
        # The mode without questions an agent's call was made in
        # (profiles.MODES): autonomous, unattended, or '' when its person was asked.
        "ALTER TABLE audit ADD COLUMN mode TEXT NOT NULL DEFAULT ''",
        # The profile a session was let act without asking in: its mode is that
        # profile's, and holds only while the session is in it.
        "ALTER TABLE unattended_sessions ADD COLUMN profile TEXT NOT NULL"
        " DEFAULT 'administrator'",
    ],
    [
        # The session of fleet-mcp of each conversation of a person's agent
        # (chat.conversation): opened again, it goes on in the same one.
        """
        CREATE TABLE chat_conversations (
            user          TEXT NOT NULL,
            conversation  TEXT NOT NULL,
            session       TEXT NOT NULL,
            created_at    REAL NOT NULL,
            PRIMARY KEY (user, conversation)
        )
        """,
    ],
    [
        # A workflow's own extra variables and sets of variables, which every
        # step takes after its template's; a set in use cannot be deleted.
        "ALTER TABLE workflows ADD COLUMN extra_vars TEXT NOT NULL DEFAULT '{}'",
        """
        CREATE TABLE workflow_variable_sets (
            workflow_id  TEXT NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
            set_id       TEXT NOT NULL REFERENCES variable_sets (id),
            position     INTEGER NOT NULL,
            PRIMARY KEY (workflow_id, set_id)
        )
        """,
        "CREATE INDEX workflow_variable_sets_of ON workflow_variable_sets (set_id)",
    ],
    [
        # A check turned off says by whom, when, why and until when: the tick
        # turns it on again at resume_at (check.disable).
        "ALTER TABLE checks ADD COLUMN resume_at REAL",
        "ALTER TABLE checks ADD COLUMN disabled_by TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE checks ADD COLUMN disabled_at REAL",
        "ALTER TABLE checks ADD COLUMN disabled_note TEXT NOT NULL DEFAULT ''",
        # A maintenance window that also keeps the checks of its hosts from running.
        "ALTER TABLE maintenances ADD COLUMN pause_checks INTEGER NOT NULL DEFAULT 0",
    ],
    [
        # Where the reference of a git project stands on its server, as a job
        # of kind "remote" last found it (jobs.queue_git): an update is
        # available while it differs from the revision fetched.
        "ALTER TABLE projects ADD COLUMN remote_revision TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE projects ADD COLUMN remote_checked_at REAL",
        "ALTER TABLE projects ADD COLUMN remote_error TEXT NOT NULL DEFAULT ''",
    ],
    [
        # The runs on an inventory, as run.list filters them (inventory_id).
        "CREATE INDEX runs_inventory ON runs (inventory_id) WHERE inventory_id IS NOT NULL",
    ],
    [
        # A successful run that let something pass (jobs.warned): hosts of a
        # playbook run rescued or whose errors were ignored, steps of a
        # workflow run. The runs before it from what they kept; a workflow
        # run from its own steps alone (not a failure a link handled, nor a
        # step carried by a resume). Each host's value, not a path made of
        # json_each's fullkey: SQLite 3.46 (Debian 13) quotes a
        # name with a '"' there in a way its own json_extract cannot read.
        "ALTER TABLE runs ADD COLUMN warnings INTEGER NOT NULL DEFAULT 0",
        """
        UPDATE runs SET warnings = (
            SELECT count(*) FROM json_each(runs.stats) AS host
            WHERE host.type = 'object'
              AND (coalesce(json_extract(host.value, '$.rescued'), 0) > 0
                OR coalesce(json_extract(host.value, '$.ignored'), 0) > 0))
        WHERE kind = 'playbook' AND status = 'successful' AND json_valid(stats)
          AND json_type(stats) = 'object'
        """,
        """
        UPDATE runs SET warnings = (
            SELECT count(DISTINCT step.workflow_node) FROM runs AS step
            WHERE step.workflow_run_id = runs.id AND step.warnings > 0)
        WHERE kind = 'workflow' AND status = 'successful'
        """,
    ],
    [
        # A workflow's defaults for its launches: forks and verbosity that
        # replace its steps' templates' (as a schedule's overrides), a limit
        # that narrows every step (workflows.md, "Values at launch").
        "ALTER TABLE workflows ADD COLUMN overrides TEXT NOT NULL DEFAULT '{}'",
        "ALTER TABLE workflows ADD COLUMN limit_hosts TEXT NOT NULL DEFAULT ''",
    ],
    [
        # The inventories a launch of a workflow chooses from, when it lists
        # some in place of naming one (workflows.md, "Where its steps are
        # from"); each allowed by every step.
        """
        CREATE TABLE workflow_inventories (
            workflow_id   TEXT NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
            inventory_id  TEXT NOT NULL REFERENCES inventories (id),
            PRIMARY KEY (workflow_id, inventory_id)
        )
        """,
        "CREATE INDEX workflow_inventories_of ON workflow_inventories (inventory_id)",
    ],
    [
        # What a job template is for, in plain text (jobs.md, "Description").
        "ALTER TABLE templates ADD COLUMN description TEXT NOT NULL DEFAULT ''",
    ],
]


def schema_version(conn: sqlite3.Connection) -> int:
    return conn.execute("PRAGMA user_version").fetchone()[0]


def migrate(conn: sqlite3.Connection) -> None:
    version = schema_version(conn)
    if version > len(MIGRATIONS):
        raise Unavailable("the database was created by a newer version of cockpit-fleet")
    # Without the lock, or a command that only reads would wait for who writes.
    if version == len(MIGRATIONS):
        return
    # A migration may rebuild a table that others refer to: with foreign keys
    # on, dropping the old one would apply ON DELETE to their rows. This has
    # no effect inside a transaction, so it is set here; connect() turns the
    # checks on again.
    conn.execute("PRAGMA foreign_keys = OFF")
    while True:
        conn.execute("BEGIN IMMEDIATE")
        try:
            # Read again under the lock: another process may have migrated.
            version = schema_version(conn)
            if version >= len(MIGRATIONS):
                conn.execute("COMMIT")
                return
            for statement in MIGRATIONS[version]:
                conn.execute(statement)
            conn.execute(f"PRAGMA user_version = {version + 1}")
            conn.execute("COMMIT")
        except BaseException:
            conn.execute("ROLLBACK")
            raise


def connect(path: Path) -> sqlite3.Connection:
    try:
        # Autocommit: transactions are opened explicitly where they are needed.
        conn = sqlite3.connect(path, timeout=BUSY_TIMEOUT, isolation_level=None)
    except sqlite3.Error as error:
        raise Unavailable(f"cannot open the database: {error}") from error
    try:
        conn.row_factory = sqlite3.Row
        if schema_version(conn) == 0:
            # Only before the first table: free pages can then be given back
            # to the file system a few at a time (maintenance.vacuum).
            conn.execute("PRAGMA auto_vacuum = INCREMENTAL")
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA synchronous = NORMAL")
        migrate(conn)
        conn.execute("PRAGMA foreign_keys = ON")
    except BaseException as error:
        conn.close()
        if isinstance(error, sqlite3.Error):
            raise Unavailable(f"cannot open the database: {error}") from error
        raise
    return conn
