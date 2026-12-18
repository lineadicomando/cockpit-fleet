import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Content,
    DescriptionList,
    DescriptionListDescription,
    DescriptionListGroup,
    DescriptionListTerm,
    Flex,
    FlexItem,
    Title,
} from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { formatBytes, formatInterval } from "../lib/checks.ts";
import { download } from "../lib/cmdb.ts";
import { call } from "../lib/fleet.ts";
import { formatDuration, formatTime } from "../lib/format.ts";
import { keeping, keepingTone, share, type Keeping } from "../lib/health.ts";
import { useLoad, usePolling } from "../lib/hooks.ts";
import { useCan } from "../lib/session.tsx";
import type { Check, CheckStatus, Health, HealthGroup, HealthLane, ImportReport, Integrity } from "../lib/types.ts";
import { ArchiveSection } from "./ArchiveSection.tsx";
import { BackupSection, LastBackup } from "./BackupSection.tsx";
import { useKindNames } from "./ChecksPage.tsx";
import { FormModal, message, SectionHeader } from "./common.tsx";
import { StatusLabel, type Tone } from "./StatusLabel.tsx";
import { Alert, Button, Spinner } from "./pf.tsx";

const TONE: Record<CheckStatus, Tone> = { ok: "good", warn: "warning", fail: "bad" };
const ORDER: Record<CheckStatus, number> = { fail: 0, warn: 1, ok: 2 };

// How the controller keeps up: the check cycles against their intervals and
// their memory, the queue, the database.
function HealthSection() {
    const { t, i18n } = useTranslation();
    const kindNames = useKindNames() as Record<string, string>;
    const { data, error, loading, reload } = useLoad(() => call<Health>("system.health"));
    usePolling(reload, 30000, true);

    const keepingText: Record<Keeping, string> = {
        idle: t("No cycle yet"),
        ok: t("On time"),
        failing: t("Cycles failed"),
        memory: t("Over its memory"),
        slow: t("Slow"),
        late: t("Skipped due times"),
        behind: t("Falling behind"),
        unprepared: t("Cannot start"),
    };
    const laneText: Record<HealthLane["lane"], string> = {
        runs: t("Runs"),
        checks: t("Check cycles"),
        slow: t("Cycles of the slow kinds"),
        downloads: t("Downloads into the store"),
        diagnostic: t("Ad-hoc commands that only read"),
    };
    const what = (group: HealthGroup) => group.runs === "checks" ? t("The other checks")
        : group.runs === "slow" ? kindNames[group.name] ?? group.name : group.name;
    const seconds = (value: number | null) => value === null ? "–" : formatDuration(value);

    return (
        <>
            <SectionHeader title={t("Health")}
                help={data && t("Check cycles of the last day. A cycle should end within half the shortest interval of what it checks: one still running when its checks are due again makes them skip, and a group that skips {{times}} times in a row is falling behind, which the rules of notifications can tell about.", { times: data.late_after })}>
                <Button variant="secondary" onClick={reload} isLoading={loading} isDisabled={loading}>{t("Refresh")}</Button>
            </SectionHeader>
            {error && <Alert variant="danger" isInline title={error.message} />}
            {!data && loading && <Spinner aria-label={t("Loading")} />}
            {data && (
                <>
                    {data.groups.length === 0
                        ? <Content component="p">{t("No check is turned on.")}</Content>
                        : (
                            <Table variant="compact" aria-label={t("Check cycles")}>
                                <Thead>
                                    <Tr>
                                        <Th>{t("Inventory")}</Th>
                                        <Th>{t("Checks")}</Th>
                                        <Th>{t("Interval")}</Th>
                                        <Th>{t("Cycles")}</Th>
                                        <Th>{t("Duration, usual and longest")}</Th>
                                        <Th>{t("Memory peak")}</Th>
                                        <Th>{t("Skipped")}</Th>
                                        <Th>{t("Per cycle")}</Th>
                                        <Th>{t("Status")}</Th>
                                    </Tr>
                                </Thead>
                                <Tbody>
                                    {data.groups.map(group => {
                                        const state = keeping(group, data.memory.budget);
                                        const tone = keepingTone(state);
                                        const memory = share(group.memory_peak, data.memory.budget);
                                        return (
                                            <Tr key={`${group.inventory_id}/${group.group}`}>
                                                <Td dataLabel={t("Inventory")}>{group.inventory}</Td>
                                                <Td dataLabel={t("Checks")}>{what(group)}</Td>
                                                <Td dataLabel={t("Interval")}>{formatInterval(group.interval)}</Td>
                                                <Td dataLabel={t("Cycles")}>
                                                    {group.cycles}
                                                    {group.unsuccessful > 0 && <> ({t("cycles_unsuccessful_count", { count: group.unsuccessful })})</>}
                                                    {group.active > 0 && <> · {t("cycles_active_count", { count: group.active })}</>}
                                                </Td>
                                                <Td dataLabel={t("Duration, usual and longest")}>
                                                    {group.cycles ? `${seconds(group.duration_median)} / ${seconds(group.duration_max)}` : "–"}
                                                </Td>
                                                <Td dataLabel={t("Memory peak")}>
                                                    {group.memory_peak === null ? "–" : formatBytes(group.memory_peak)}
                                                    {memory !== null && <> ({t("{{share}}% of the budget", { share: memory })})</>}
                                                </Td>
                                                <Td dataLabel={t("Skipped")}>
                                                    {group.skipped}
                                                    {group.behind && <> · {t("{{streak}} in a row since {{since}}", { streak: group.behind.streak, since: formatTime(group.behind.since, i18n.language) })}</>}
                                                </Td>
                                                <Td dataLabel={t("Per cycle")}>
                                                    {t("{{forks}} forks, up to {{hosts}} hosts", { forks: group.sizing.forks, hosts: group.sizing.shard_size })}
                                                    {group.sizing.basis === "configured" && <> ({t("as configured")})</>}
                                                </Td>
                                                <Td dataLabel={t("Status")}>
                                                    {tone ? <StatusLabel tone={tone}>{keepingText[state]}</StatusLabel> : keepingText[state]}
                                                    {group.unprepared && <Content component="small" style={{ display: "block" }}>{t("Since {{since}}: {{reason}}", { since: formatTime(group.unprepared.since, i18n.language), reason: group.unprepared.reason })}</Content>}
                                                </Td>
                                            </Tr>
                                        );
                                    })}
                                </Tbody>
                            </Table>
                        )}
                    <Table variant="compact" aria-label={t("Queue")} style={{ marginBlockStart: "1rem" }}>
                        <Thead>
                            <Tr>
                                <Th>{t("Queue")}</Th>
                                <Th>{t("Running")}</Th>
                                <Th>{t("Waiting")}</Th>
                                <Th>{t("Longest wait")}</Th>
                            </Tr>
                        </Thead>
                        <Tbody>
                            {data.queue.map(lane => (
                                <Tr key={lane.lane}>
                                    <Td dataLabel={t("Queue")}>{laneText[lane.lane]}</Td>
                                    <Td dataLabel={t("Running")}>{t("{{running}} of {{limit}}", { running: lane.running, limit: lane.limit })}</Td>
                                    <Td dataLabel={t("Waiting")}>{lane.queued}</Td>
                                    <Td dataLabel={t("Longest wait")}>{seconds(lane.oldest_wait)}</Td>
                                </Tr>
                            ))}
                        </Tbody>
                    </Table>
                    <DescriptionList isHorizontal isCompact style={{ marginBlockStart: "1rem" }}>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Memory of one cycle")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {formatBytes(data.memory.budget)}{" "}
                                ({data.memory.configured_mb
                                    ? t("{{mb}} MB of the configuration shared by {{cycles}} cycles at once", { mb: data.memory.configured_mb, cycles: data.memory.cycles_at_once })
                                    : t("half the memory of the controller shared by {{cycles}} cycles at once", { cycles: data.memory.cycles_at_once })})
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Database")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {t("{{size}}, of which {{free}} free for new rows; write-ahead log {{wal}}", { size: formatBytes(data.database.bytes), free: formatBytes(data.database.free_bytes), wal: formatBytes(data.database.wal_bytes) })}
                                {!data.database.incremental && <> · {t("free space is not given back to the file system")}</>}
                                <Compact database={data.database} onDone={reload} />
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Integrity")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                <IntegrityOutcome integrity={data.database.integrity} onChecked={reload} />
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Backup")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                <LastBackup last={data.database.backup} kept={data.database.backups_kept} />
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                    </DescriptionList>
                </>
            )}
        </>
    );
}

// The database rewritten whole, for administrators: what deletions left free
// given back at once, and the database made to give it back a few pages at a
// time from then on. It holds the controller up for some seconds a GB.
export function Compact({ database, onDone }: { database: Health["database"]; onDone: () => void }) {
    const { t } = useTranslation();
    const can = useCan();
    const [asking, setAsking] = useState(false);
    const [done, setDone] = useState<{ before: number; after: number; seconds: number } | null>(null);
    if (!can("system.vacuum")) return null;
    // About 3 s a GB, measured; never less than a few.
    const seconds = Math.max(5, Math.ceil(3 * database.bytes / 2 ** 30));
    return (
        <>
            {" "}<Button variant="link" isInline onClick={() => { setDone(null); setAsking(true); }}>{t("Compact")}</Button>
            {done && (
                <Content component="small" style={{ display: "block" }}>
                    {t("Compacted: {{before}} to {{after}} in {{seconds}}", { before: formatBytes(done.before), after: formatBytes(done.after), seconds: formatDuration(done.seconds) })}
                </Content>
            )}
            {asking && (
                <FormModal title={t("Compact the database?")} submitLabel={t("Compact")} onClose={() => setAsking(false)}
                    onSubmit={async () => {
                        setDone(await call<{ before: number; after: number; seconds: number }>("system.vacuum"));
                        setAsking(false);
                        onDone();
                    }}>
                    <Content component="p">
                        {t("It is rewritten whole, giving back {{free}} to the file system; then the scheduler gives back what deletions leave free a few pages at a time.", { free: formatBytes(database.free_bytes) })}
                    </Content>
                    <Content component="p">
                        {t("For about {{seconds}} the scheduler waits and so does whatever writes the database: runs that end meanwhile are taken up by the next tick. It needs twice the size of the database free on its disk.", { seconds: formatDuration(seconds) })}
                    </Content>
                </FormModal>
            )}
        </>
    );
}

// The last check of the database, and a full one for administrators. Damaged,
// it says what SQLite found and the way back.
export function IntegrityOutcome({ integrity, onChecked }: { integrity: Integrity | null; onChecked: () => void }) {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const [checking, setChecking] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function checkNow() {
        setChecking(true);
        setError(null);
        try {
            await call<Integrity>("system.integrity");
            onChecked();
        } catch (ex) {
            setError(message(ex));
        } finally {
            setChecking(false);
        }
    }

    const when = integrity && { when: formatTime(integrity.checked_at, i18n.language), seconds: formatDuration(integrity.seconds) };
    const how = integrity && when && (integrity.mode === "full" ? t("full check of {{when}}, {{seconds}}", when) : t("quick check of {{when}}, {{seconds}}", when));
    return (
        <>
            {!integrity && t("Not checked yet: the scheduler checks it once a day")}
            {integrity?.sound && <><StatusLabel tone="good">{t("Sound")}</StatusLabel> {how}</>}
            {integrity && !integrity.sound && <><StatusLabel tone="bad">{t("Damaged")}</StatusLabel> {how}</>}
            {can("system.integrity") && (
                <>{" "}<Button variant="link" isInline onClick={checkNow} isLoading={checking} isDisabled={checking}>{t("Full check")}</Button></>
            )}
            {integrity && !integrity.sound && (
                <Alert variant="danger" isInline title={t("The database is damaged")} style={{ marginBlockStart: "0.5rem" }}>
                    <Content component="p">{t("What SQLite found:")}</Content>
                    <pre style={{ whiteSpace: "pre-wrap" }}>{integrity.errors.join("\n")}</pre>
                    <Content component="p">{t("Some pages may still read, others not: stop the work of the controller and restore the database from a backup (/usr/share/doc/cockpit-fleet/docs/backup.md, “A damaged database”).")}</Content>
                </Alert>
            )}
            {error && <Alert variant="danger" isInline title={error} style={{ marginBlockStart: "0.5rem" }} />}
        </>
    );
}

// The configuration as one file, to keep it or to take it to another controller.
function Transfer() {
    const { t } = useTranslation();
    const chooser = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [report, setReport] = useState<ImportReport | null>(null);

    async function act(action: () => Promise<void>) {
        setBusy(true);
        setError(null);
        try {
            await action();
        } catch (ex) {
            setError(message(ex));
        }
        setBusy(false);
    }

    const save = () => act(async () => {
        const document = await call<object>("config.export");
        download(JSON.stringify(document, null, 2) + "\n", "cockpit-fleet-config.json", "application/json");
    });

    const load = (file: File) => act(async () => {
        let document: unknown;
        try {
            document = JSON.parse(await file.text());
        } catch {
            throw new Error(t("This file is not a configuration exported from here."));
        }
        setReport(await call<ImportReport>("config.import", { document }));
    });

    const outcomes = { created: t("Created"), exists: t("Already there"), failed: t("Not created") };
    const sections: Record<string, string> = {
        credentials: t("Credential"), projects: t("Project"), inventories: t("Inventory"), host_keys: t("Host key"), templates: t("Job template"),
        variable_sets: t("Set of variables"), workflows: t("Workflow"), schedules: t("Schedule"), checks: t("Check"), channels: t("Channel"), rules: t("Rule"),
    };

    return (
        <>
            <div style={{ marginBlockStart: "2rem" }}>
                <SectionHeader title={t("Configuration")}
                    help={t("Credentials, projects, inventories, trusted host keys, sets of variables, job templates, workflows, schedules, checks, notification channels and their rules, as one file. It holds no secret: after an import, enter again the secrets of the credentials, of the channels and the secret variables of the sets. The files of a project written here or uploaded are not in it.")}>
                    <Button variant="secondary" onClick={save} isDisabled={busy}>{t("Export")}</Button>
                    <Button variant="secondary" onClick={() => chooser.current?.click()} isDisabled={busy} isLoading={busy}>{t("Import…")}</Button>
                    <input ref={chooser} id="config-import-file" type="file" accept="application/json,.json" hidden
                        onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) load(file); }} />
                </SectionHeader>
            </div>
            {error && <Alert variant="danger" isInline title={error} />}
            {report && (
                <>
                    <Alert variant={report.failed ? "warning" : "success"} isInline
                        title={t("Created {{created}}, already there {{exists}}, not created {{failed}}", { created: report.created, exists: report.exists, failed: report.failed })} />
                    {report.report.length > 0 && (
                        <Table variant="compact" aria-label={t("Import result")}>
                            <Thead><Tr><Th>{t("Kind")}</Th><Th>{t("Name")}</Th><Th>{t("Outcome")}</Th><Th>{t("Details")}</Th></Tr></Thead>
                            <Tbody>
                                {report.report.map((entry, index) => (
                                    <Tr key={index}>
                                        <Td dataLabel={t("Kind")}>{sections[entry.section] ?? entry.section}</Td>
                                        <Td dataLabel={t("Name")}>{entry.name}</Td>
                                        <Td dataLabel={t("Outcome")}>
                                            <StatusLabel tone={entry.outcome === "failed" ? "bad" : entry.outcome === "created" ? "good" : "warning"}>{outcomes[entry.outcome]}</StatusLabel>
                                        </Td>
                                        <Td dataLabel={t("Details")}>{entry.detail}</Td>
                                    </Tr>
                                ))}
                            </Tbody>
                        </Table>
                    )}
                </>
            )}
        </>
    );
}

export function SystemPage() {
    const { t } = useTranslation();
    const can = useCan();
    const { data, error, loading, reload } = useLoad(() => call<{ checks: Check[] }>("selfcheck"));

    const labels: Record<string, string> = {
        ansible: t("Ansible"),
        systemd: t("systemd"),
        database: t("Database"),
        config: t("Configuration file"),
        state_dir: t("State directory"),
        secrets_dir: t("Secret store"),
        run_unit: t("Run unit"),
        scheduler: t("Scheduler"),
        notify: t("Notifications"),
        collection: t("Bundled Ansible collection"),
        project_roots: t("Directories of local projects"),
        git: t("Git"),
        sshpass: t("sshpass, for SSH logins with a password"),
    };
    const statusText: Record<CheckStatus, string> = {
        ok: t("OK"),
        warn: t("Warning"),
        fail: t("Problem"),
    };

    // Problems first, so they are not lost below a long list of passed checks.
    const checks = [...(data?.checks ?? [])].sort((a, b) => ORDER[a.status] - ORDER[b.status]);

    return (
        <>
            <HealthSection />
            {can("backup.list") && <BackupSection />}
            {can("archive.list") && <ArchiveSection />}
            <Flex justifyContent={{ default: "justifyContentSpaceBetween" }} style={{ marginBlockStart: "2rem" }}>
                <FlexItem>
                    <Title headingLevel="h2" size="lg">{t("Installation checks")}</Title>
                </FlexItem>
                <FlexItem>
                    <Button variant="secondary" onClick={reload} isLoading={loading} isDisabled={loading}>
                        {t("Check again")}
                    </Button>
                </FlexItem>
            </Flex>
            {error && <Alert variant="danger" isInline title={error.message} />}
            {!data && loading && <Spinner aria-label={t("Loading")} />}
            {data && (
                <Table variant="compact" aria-label={t("Installation checks")}>
                    <Thead>
                        <Tr>
                            <Th>{t("Check")}</Th>
                            <Th>{t("Status")}</Th>
                            <Th>{t("Details")}</Th>
                        </Tr>
                    </Thead>
                    <Tbody>
                        {checks.map(check => (
                            <Tr key={check.id}>
                                <Td dataLabel={t("Check")}>{labels[check.id] ?? check.id}</Td>
                                <Td dataLabel={t("Status")}>
                                    <StatusLabel tone={TONE[check.status]}>{statusText[check.status]}</StatusLabel>
                                </Td>
                                <Td dataLabel={t("Details")}>{check.detail}</Td>
                            </Tr>
                        ))}
                    </Tbody>
                </Table>
            )}
            {can("config.import") && <Transfer />}
        </>
    );
}
