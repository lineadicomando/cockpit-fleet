import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Button, Checkbox, EmptyState, EmptyStateBody, ExpandableSection, Flex, FlexItem, FormSelect, FormSelectOption,
    Label, TextInput, Title,
} from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { call } from "../lib/fleet.ts";
import { useSession } from "../lib/session.tsx";
import type { AuditEntry, AuditObject, AuditOutcome } from "../lib/types.ts";
import { StatusLabel, type Tone } from "./StatusLabel.tsx";
import { useObjectKinds } from "./common.tsx";
import { Alert, Spinner } from "./pf.tsx";

const PAGE = 50;
const TONE: Record<AuditOutcome, Tone> = { ok: "good", denied: "warning", error: "bad" };
// How long typing a user waits before the list is asked again.
const TYPING = 400;

interface Page {
    entries: AuditEntry[];
    more: boolean;
}

interface Filters {
    user: string;
    command: string;
    outcome: "" | AuditOutcome;
    object: AuditObject | null;
    agents: boolean;
}

const NONE: Filters = { user: "", command: "", outcome: "", object: null, agents: false };

function ObjectLink({ object, onPick }: { object: AuditObject; onPick: (object: AuditObject) => void }) {
    const { t } = useTranslation();
    const kinds = useObjectKinds();
    const kind = kinds[object.kind] ?? object.kind;
    return (
        <div className="pf-v6-u-text-nowrap">
            {kind && <span className="pf-v6-u-text-color-subtle">{kind} </span>}
            <Button variant="link" isInline onClick={() => onPick(object)}
                title={t("Only what names this object")}>
                {object.name || object.id}
            </Button>
            {!object.name && kind && <Label isCompact variant="outline" style={{ marginInlineStart: "0.25rem" }}>{t("Gone")}</Label>}
        </div>
    );
}

export function AuditPage() {
    const { t, i18n } = useTranslation();
    const session = useSession();
    const kinds = useObjectKinds();
    const [entries, setEntries] = useState<AuditEntry[]>([]);
    const [more, setMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [filters, setFilters] = useState<Filters>(NONE);
    // What the user is typing, given to the filters once they pause.
    const [typed, setTyped] = useState("");
    // The answer of an older request must not take the place of a newer one.
    const asked = useRef(0);

    function load(before?: number) {
        const request = ++asked.current;
        setLoading(true);
        const params = {
            limit: PAGE,
            ...(before === undefined ? {} : { before }),
            ...(filters.user ? { user: filters.user } : {}),
            ...(filters.command ? { command: filters.command } : {}),
            ...(filters.outcome ? { outcome: filters.outcome } : {}),
            ...(filters.object ? { object: filters.object.id } : {}),
            ...(filters.agents ? { agents: true } : {}),
        };
        call<Page>("audit.list", params).then(
            page => {
                if (request !== asked.current) return;
                setEntries(current => (before === undefined ? page.entries : [...current, ...page.entries]));
                setMore(page.more);
                setError(null);
                setLoading(false);
            },
            ex => {
                if (request !== asked.current) return;
                setError(ex instanceof Error ? ex.message : String(ex));
                setLoading(false);
            },
        );
    }

    useEffect(() => load(), [filters]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        const timer = window.setTimeout(() => setFilters(current => (current.user === typed.trim() ? current : { ...current, user: typed.trim() })), TYPING);
        return () => window.clearTimeout(timer);
    }, [typed]);

    const set = (change: Partial<Filters>) => setFilters(current => ({ ...current, ...change }));
    const filtered = filters.user || filters.command || filters.outcome || filters.object || filters.agents;
    // The areas of the commands, as the action to filter by.
    const areas = [...new Set(session.commands.map(command => command.split(".")[0]))].filter(area => !!area).sort();

    const outcomes: Record<AuditOutcome, string> = {
        ok: t("Done"),
        denied: t("Refused"),
        error: t("Failed"),
    };
    const when = new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "medium" });

    return (
        <>
            <Flex justifyContent={{ default: "justifyContentSpaceBetween" }}>
                <FlexItem>
                    <Title headingLevel="h2" size="lg">{t("Audit log")}</Title>
                </FlexItem>
                <FlexItem>
                    <Button variant="secondary" onClick={() => load()} isDisabled={loading}>
                        {t("Refresh")}
                    </Button>
                </FlexItem>
            </Flex>
            <Flex alignItems={{ default: "alignItemsCenter" }} style={{ marginBlock: "1rem" }}>
                <FlexItem>
                    <TextInput type="search" value={typed} onChange={(_e, value) => setTyped(value)}
                        aria-label={t("Filter by user")} placeholder={t("User")} style={{ width: "12rem" }} />
                </FlexItem>
                <FlexItem>
                    <FormSelect value={filters.command} onChange={(_e, value) => set({ command: value })}
                        aria-label={t("Filter by action")} style={{ width: "12rem" }}>
                        <FormSelectOption value="" label={t("Any action")} />
                        {areas.map(area => <FormSelectOption key={area} value={area} label={area} />)}
                    </FormSelect>
                </FlexItem>
                <FlexItem>
                    <FormSelect value={filters.outcome} onChange={(_e, value) => set({ outcome: value as Filters["outcome"] })}
                        aria-label={t("Filter by outcome")} style={{ width: "10rem" }}>
                        <FormSelectOption value="" label={t("Any outcome")} />
                        {(Object.keys(outcomes) as AuditOutcome[]).map(key => <FormSelectOption key={key} value={key} label={outcomes[key]} />)}
                    </FormSelect>
                </FlexItem>
                <FlexItem>
                    <Checkbox id="audit-agents" label={t("Only done for an agent")} isChecked={filters.agents}
                        onChange={(_e, checked) => set({ agents: checked })} />
                </FlexItem>
                {filters.object && (
                    <FlexItem>
                        <Label color="blue" onClose={() => set({ object: null })}
                            closeBtnAriaLabel={t("Every object")}>
                            {`${kinds[filters.object.kind] ?? filters.object.kind} ${filters.object.name || filters.object.id}`}
                        </Label>
                    </FlexItem>
                )}
                {filtered && (
                    <FlexItem>
                        <Button variant="link" isInline onClick={() => { setTyped(""); setFilters(NONE); }}>{t("Clear all filters")}</Button>
                    </FlexItem>
                )}
            </Flex>
            {error && <Alert variant="danger" isInline title={error} />}
            {entries.length === 0 && loading && <Spinner aria-label={t("Loading")} />}
            {entries.length === 0 && !loading && !error && (
                filtered
                    ? <EmptyState titleText={t("Nothing recorded matches these filters")} headingLevel="h3" />
                    : (
                        <EmptyState titleText={t("Nothing recorded yet")} headingLevel="h3">
                            <EmptyStateBody>
                                {t("Changes made through Fleet and refused attempts are listed here.")}
                            </EmptyStateBody>
                        </EmptyState>
                    )
            )}
            {entries.length > 0 && (
                <Table variant="compact" aria-label={t("Audit log")}>
                    <Thead>
                        <Tr>
                            <Th>{t("When")}</Th>
                            <Th>{t("User")}</Th>
                            <Th>{t("Action")}</Th>
                            <Th>{t("Objects")}</Th>
                            <Th>{t("Outcome")}</Th>
                            <Th>{t("Details")}</Th>
                        </Tr>
                    </Thead>
                    <Tbody>
                        {entries.map(entry => (
                            <Tr key={entry.id}>
                                <Td dataLabel={t("When")} modifier="nowrap">{when.format(new Date(entry.ts * 1000))}</Td>
                                <Td dataLabel={t("User")}>
                                    {entry.user}
                                    {entry.via && <Label isCompact color="purple" style={{ marginInlineStart: "0.5rem" }} title={t("Done by an agent, through {{via}}", { via: entry.via })}>{entry.via}</Label>}
                                    {entry.profile && <Label isCompact color="purple" variant="outline" style={{ marginInlineStart: "0.25rem" }} title={t("Profile of the assistant")}>{entry.profile}</Label>}
                                    {entry.mode && <Label isCompact color="orange" variant="outline" style={{ marginInlineStart: "0.25rem" }} title={t("Made without questions")}>{entry.mode}</Label>}
                                </Td>
                                <Td dataLabel={t("Action")}><code>{entry.command}</code></Td>
                                <Td dataLabel={t("Objects")}>
                                    {(entry.objects ?? []).map(object => (
                                        <ObjectLink key={object.id} object={object} onPick={picked => set({ object: picked })} />
                                    ))}
                                </Td>
                                <Td dataLabel={t("Outcome")}>
                                    <StatusLabel tone={TONE[entry.outcome]}>{outcomes[entry.outcome]}</StatusLabel>
                                </Td>
                                <Td dataLabel={t("Details")}>
                                    {entry.detail}
                                    {entry.params && entry.params !== "{}" && (
                                        <ExpandableSection toggleText={t("Parameters")}>
                                            <pre className="fleet-log">{entry.params}</pre>
                                        </ExpandableSection>
                                    )}
                                </Td>
                            </Tr>
                        ))}
                    </Tbody>
                </Table>
            )}
            {more && (
                <Button
                    variant="link"
                    onClick={() => load(entries[entries.length - 1].id)}
                    isDisabled={loading}
                >
                    {t("Show older entries")}
                </Button>
            )}
        </>
    );
}
