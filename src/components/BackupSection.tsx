import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Content,
    DescriptionList,
    DescriptionListDescription,
    DescriptionListGroup,
    DescriptionListTerm,
} from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { formatBytes } from "../lib/checks.ts";
import { call } from "../lib/fleet.ts";
import { formatDuration, formatTime } from "../lib/format.ts";
import { useLoad } from "../lib/hooks.ts";
import { downloadUrl, save } from "../lib/store.ts";
import type { BackupList, BackupOutcome } from "../lib/types.ts";
import { message, SectionHeader } from "./common.tsx";
import { StatusLabel } from "./StatusLabel.tsx";
import { Alert, Button, Spinner } from "./pf.tsx";

// The last backup in the system's health, for everyone: when, or why it failed.
export function LastBackup({ last, kept }: { last: BackupOutcome | null; kept: number }) {
    const { t, i18n } = useTranslation();
    const when = last && formatTime(last.at, i18n.language);
    if (!last) return <>{kept ? t("None yet: the scheduler makes one at its next tick") : t("Turned off ([backup] keep = 0)")}</>;
    if (last.ok) {
        return <><StatusLabel tone="good">{t("Made")}</StatusLabel> {t("{{when}}, {{size}} in {{seconds}}", { when, size: formatBytes(last.bytes), seconds: formatDuration(last.seconds) })}</>;
    }
    return (
        <>
            <StatusLabel tone="bad">{t("Not made")}</StatusLabel> {when}
            <Content component="small" style={{ display: "block" }}>{last.error}</Content>
        </>
    );
}

// The backups the controller makes of itself, for administrators: each to
// download, one made now. Old ones go by themselves, beyond [backup] keep.
export function BackupSection() {
    const { t, i18n } = useTranslation();
    const { data, error, loading, reload } = useLoad(() => call<BackupList>("backup.list"));
    const [making, setMaking] = useState(false);
    const [failed, setFailed] = useState<string | null>(null);

    async function makeNow() {
        setMaking(true);
        setFailed(null);
        try {
            const made = await call<BackupOutcome>("backup.now");
            if (!made.ok) setFailed(made.error);
        } catch (ex) {
            setFailed(message(ex));
        } finally {
            setMaking(false);
            reload();
        }
    }

    const files = [...(data?.files ?? [])].reverse();
    return (
        <div style={{ marginBlockStart: "2rem" }}>
            <SectionHeader title={t("Backups")}
                help={t("The scheduler backs up the controller once a day: the database, projects, inventories, documents and the configuration but its secrets, as one .tar.gz that 'tar -C / -xzf' puts back (docs/backup.md). Not the store, the output of runs nor the archive. Copy these files to another machine: a disk that fails takes them too.")}>
                <Button variant="secondary" onClick={makeNow} isLoading={making} isDisabled={making}>{t("Back up now")}</Button>{" "}
                <Button variant="secondary" onClick={reload} isLoading={loading} isDisabled={loading}>{t("Refresh")}</Button>
            </SectionHeader>
            {error && <Alert variant="danger" isInline title={error.message} />}
            {failed && <Alert variant="danger" isInline title={t("The backup failed")}>{failed}</Alert>}
            {!data && loading && <Spinner aria-label={t("Loading")} />}
            {data && (
                <>
                    <DescriptionList isHorizontal isCompact>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("When")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {data.keep
                                    ? t("Every day at {{hour}}:00, the last {{keep}} kept in {{dir}}", { hour: data.hour, keep: data.keep, dir: data.dir })
                                    : t("Turned off ([backup] keep = 0)")}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Last")}</DescriptionListTerm>
                            <DescriptionListDescription><LastBackup last={data.last} kept={data.keep} /></DescriptionListDescription>
                        </DescriptionListGroup>
                    </DescriptionList>
                    {files.length > 0 && (
                        <Table variant="compact" aria-label={t("Backups")} style={{ marginBlockStart: "1rem" }}>
                            <Thead>
                                <Tr>
                                    <Th>{t("Made")}</Th>
                                    <Th>{t("Size")}</Th>
                                    <Th screenReaderText={t("Actions")} />
                                </Tr>
                            </Thead>
                            <Tbody>
                                {files.map(file => (
                                    <Tr key={file.path}>
                                        <Td dataLabel={t("Made")}>{formatTime(file.modified, i18n.language)}</Td>
                                        <Td dataLabel={t("Size")}>{formatBytes(file.bytes)}</Td>
                                        <Td isActionCell style={{ whiteSpace: "nowrap" }}>
                                            <Button variant="link" isInline aria-label={t("Download {{name}}", { name: file.path })}
                                                onClick={() => save(downloadUrl(file.path, "backup.read"), file.path)}>
                                                {t("Download")}
                                            </Button>
                                        </Td>
                                    </Tr>
                                ))}
                            </Tbody>
                        </Table>
                    )}
                </>
            )}
        </div>
    );
}
