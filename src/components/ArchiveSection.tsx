import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import {
    DescriptionList,
    DescriptionListDescription,
    DescriptionListGroup,
    DescriptionListTerm,
} from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { formatBytes } from "../lib/checks.ts";
import { call } from "../lib/fleet.ts";
import { useLoad } from "../lib/hooks.ts";
import { downloadUrl, save } from "../lib/store.ts";
import type { ArchiveList, ArchiveTable } from "../lib/types.ts";
import { ConfirmDelete, SectionHeader } from "./common.tsx";
import { Alert, Button, Spinner } from "./pf.tsx";

const TABLES: ArchiveTable[] = ["runs", "state_changes", "audit"];

// Old runs, state changes and audit records out of the database: how much
// there is, each file to download, and to delete, which nothing else does.
export function ArchiveSection() {
    const { t } = useTranslation();
    const { data, error, loading, reload } = useLoad(() => call<ArchiveList>("archive.list"));
    const [deleting, setDeleting] = useState<string | null>(null);

    const names: Record<ArchiveTable, string> = {
        runs: t("Runs"),
        state_changes: t("State changes"),
        audit: t("Audit records"),
    };
    const kept = (table: ArchiveTable) => {
        const days = data?.days[table] ?? 0;
        return days ? t("{{days}} days", { days }) : t("always, never archived");
    };
    // The latest month first, its tables in the order above.
    const files = [...(data?.files ?? [])].sort((a, b) =>
        b.month.localeCompare(a.month) || TABLES.indexOf(a.table) - TABLES.indexOf(b.table) || a.path.localeCompare(b.path));

    return (
        <div style={{ marginBlockStart: "2rem" }}>
            <SectionHeader title={t("Archive")}
                help={t("Runs, state changes and audit records stay in the database for the days config.toml says ([archive]); then each month of them leaves it for one file here (JSON Lines, compressed with gzip). A run whose output is kept for ever stays, check cycles and network scans are never archived. Nothing deletes these files by itself.")}>
                <Button variant="secondary" onClick={reload} isLoading={loading} isDisabled={loading}>{t("Refresh")}</Button>
            </SectionHeader>
            {error && <Alert variant="danger" isInline title={error.message} />}
            {!data && loading && <Spinner aria-label={t("Loading")} />}
            {data && (
                <>
                    <DescriptionList isHorizontal isCompact>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Archived")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {data.files.length
                                    ? t("archived_files_count", { size: formatBytes(data.bytes), count: data.files.length })
                                    : t("Nothing yet")}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                        <DescriptionListGroup>
                            <DescriptionListTerm>{t("Kept in the database")}</DescriptionListTerm>
                            <DescriptionListDescription>
                                {TABLES.map(table => `${names[table]}: ${kept(table)}`).join(" · ")}
                            </DescriptionListDescription>
                        </DescriptionListGroup>
                    </DescriptionList>
                    {files.length > 0 && (
                        <Table variant="compact" aria-label={t("Archive")} style={{ marginBlockStart: "1rem" }}>
                            <Thead>
                                <Tr>
                                    <Th>{t("Month")}</Th>
                                    <Th>{t("Content")}</Th>
                                    <Th>{t("Size")}</Th>
                                    <Th screenReaderText={t("Actions")} />
                                </Tr>
                            </Thead>
                            <Tbody>
                                {files.map(file => (
                                    <Tr key={file.path}>
                                        <Td dataLabel={t("Month")}>{file.month}</Td>
                                        <Td dataLabel={t("Content")}>{names[file.table]}</Td>
                                        <Td dataLabel={t("Size")}>{formatBytes(file.bytes)}</Td>
                                        <Td isActionCell style={{ whiteSpace: "nowrap" }}>
                                            <Button variant="link" isInline aria-label={t("Download {{name}}", { name: file.path })}
                                                onClick={() => save(downloadUrl(file.path, "archive.read"), file.path)}>
                                                {t("Download")}
                                            </Button>
                                            <Button variant="link" isInline isDanger style={{ marginInlineStart: "1rem" }} aria-label={t("Delete {{name}}", { name: file.path })}
                                                onClick={() => setDeleting(file.path)}>
                                                {t("Delete")}
                                            </Button>
                                        </Td>
                                    </Tr>
                                ))}
                            </Tbody>
                        </Table>
                    )}
                </>
            )}
            {deleting && (
                <ConfirmDelete name={deleting}
                    what={t("The rows it holds are no longer anywhere else: they are lost with it.")}
                    onDelete={async () => {
                        await call("archive.delete", { path: deleting });
                        setDeleting(null);
                        reload();
                    }}
                    onClose={() => setDeleting(null)} />
            )}
        </div>
    );
}
