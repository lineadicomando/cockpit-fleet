import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    AlertActionLink,
    Checkbox,
    Content,
    Flex,
    FlexItem,
    FormGroup,
    Label,
    ModalBody,
    ModalFooter,
    ModalHeader,
    ModalVariant,
    TextInput,
} from "@patternfly/react-core";
import cockpit from "cockpit";
import { call } from "../lib/fleet.ts";
import { formatTime } from "../lib/format.ts";
import { useLoad } from "../lib/hooks.ts";
import { unsavedFiles } from "../lib/open-files.ts";
import type { DraftChange, DraftDiff, DraftInfo } from "../lib/types.ts";
import { FormModal, RunStatusLabel, message, openRun } from "./common.tsx";
import { Diff } from "./RunsPage.tsx";
import { Alert, Button, Modal, Spinner } from "./pf.tsx";

// Where the files of a draft are edited: the page of the files, on the draft.
export function draftPath(draft: Pick<DraftInfo, "id" | "draft">): string[] {
    return [draft.id.startsWith("i") ? "inventories" : "projects", draft.id, "drafts", draft.draft];
}

function ChangeLabel({ change }: { change: DraftChange }) {
    const { t } = useTranslation();
    const text = { added: t("Added"), changed: t("Changed"), deleted: t("Deleted") };
    const color = { added: "green", changed: "blue", deleted: "red" } as const;
    return <Label isCompact color={color[change.status]}>{text[change.status]}</Label>;
}

function UnsavedAlert({ title, body, paths }: { title: string; body: string; paths: string[] }) {
    return (
        <Alert variant="warning" isInline title={title} style={{ marginBlockEnd: "1rem" }}>
            <Content component="p">{body}</Content>
            <Content component="ul">{paths.map(path => <Content component="li" key={path}><code>{path}</code></Content>)}</Content>
        </Alert>
    );
}

// What a draft would change in main, with the syntax checks of it: taken
// whole or in part, or thrown away. The backend refuses a draft that changed
// since it was shown, and a file main changed too.
export function DraftReview({ id, draft, onDone, onClose }: {
    id: string;
    draft: string;
    onDone: () => void;
    onClose: () => void;
}) {
    const { t, i18n } = useTranslation();
    const diff = useLoad(() => call<DraftDiff>("draft.diff", { id, draft }));
    const [chosen, setChosen] = useState<Set<string>>(new Set());
    const [note, setNote] = useState("");
    const [problem, setProblem] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [discarding, setDiscarding] = useState(false);

    // Everything that can be taken starts chosen; a conflict cannot be. Shown
    // again (after a merge refused), what was left out stays out.
    const shown = useRef<Set<string> | null>(null);
    useEffect(() => {
        if (!diff.data) return;
        const before = shown.current;
        shown.current = new Set(diff.data.changes.map(change => change.path));
        const takable = diff.data.changes.filter(change => !change.conflict).map(change => change.path);
        setChosen(previous => new Set(takable.filter(path => !before?.has(path) || previous.has(path))));
    }, [diff.data]);

    async function merge(data: DraftDiff) {
        setBusy(true);
        setProblem(null);
        const all = chosen.size === data.changes.length;
        try {
            await call("draft.merge", {
                id, draft, revision: data.revision, paths: all ? [] : [...chosen], ...(note.trim() ? { message: note.trim() } : {}),
            });
            onDone();
            onClose();
        } catch (ex) {
            setProblem(message(ex));
            setBusy(false);
            diff.reload();
        }
    }

    if (discarding) {
        return (
            <FormModal title={t("Discard this draft?")} submitLabel={t("Discard")} isDanger variant={ModalVariant.small}
                onSubmit={async () => { await call("draft.discard", { id, draft }); onDone(); onClose(); }}
                onClose={() => setDiscarding(false)}>
                <Content component="p">{t("What the draft holds and main does not is lost.")}</Content>
            </FormModal>
        );
    }

    const data = diff.data;
    const conflicts = data?.changes.filter(change => change.conflict).length ?? 0;
    // What is being written in the editor and not saved: a merge does not take
    // it from the draft, and meets it in main.
    const inDraft = unsavedFiles(id, draft);
    const inMain = unsavedFiles(id).filter(path => chosen.has(path));
    const onDraftPage = cockpit.location.path.join("/") === draftPath({ id, draft }).join("/");
    return (
        <Modal variant={ModalVariant.large} isOpen onClose={onClose}>
            <ModalHeader title={t("Review a draft")}
                description={data ? t("Written by {{author}}, last on {{time}}. No run uses it until it is merged.", { author: data.author, time: formatTime(data.time, i18n.language) }) : undefined} />
            <ModalBody>
                {/* A way out, so not among the actions in the footer; not
                    offered on the draft's own page, where the dialog was opened. */}
                {!onDraftPage && (
                    <Content component="p">
                        <Button variant="link" isInline isDisabled={busy} onClick={() => cockpit.location.go(draftPath({ id, draft }))}>{t("Edit the draft")}</Button>
                    </Content>
                )}
                {problem && <Alert variant="danger" isInline title={problem} style={{ marginBlockEnd: "1rem" }} />}
                {diff.error && <Alert variant="danger" isInline title={diff.error.message} />}
                {inDraft.length > 0 && (
                    <UnsavedAlert paths={inDraft} title={t("Files of the draft have changes of yours that were not saved")}
                        body={t("A merge leaves them out: save them first.")} />
                )}
                {inMain.length > 0 && (
                    <UnsavedAlert paths={inMain} title={t("Files to merge are open with changes of yours that were not saved")}
                        body={t("Your text stays in the editor, where you then choose between it and the version merged.")} />
                )}
                {!data && !diff.error && <Spinner aria-label={t("Loading")} />}
                {data && (
                    <>
                        {conflicts > 0 && (
                            <Alert variant="warning" isInline style={{ marginBlockEnd: "1rem" }}
                                title={t("Files changed in main too since the draft started cannot be merged: edit the draft or main so that they agree.")} />
                        )}
                        {data.changes.length === 0 && <Content component="p">{t("Main already has everything in this draft.")}</Content>}
                        {data.changes.length > 0 && (
                            <FormGroup label={t("Changes to merge")} role="group" fieldId="draft-changes">
                                {data.changes.map(change => (
                                    <Checkbox key={change.path} id={`draft-change-${change.path}`}
                                        isChecked={chosen.has(change.path)} isDisabled={change.conflict}
                                        onChange={(_event, checked) => setChosen(previous => {
                                            const next = new Set(previous);
                                            if (checked) next.add(change.path);
                                            else next.delete(change.path);
                                            return next;
                                        })}
                                        label={(
                                            <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                                                <FlexItem><ChangeLabel change={change} /></FlexItem>
                                                <FlexItem><code>{change.directory ? `${change.path}/` : change.path}</code></FlexItem>
                                                {change.conflict && <FlexItem><Label isCompact color="orange">{t("Changed in main too")}</Label></FlexItem>}
                                            </Flex>
                                        )} />
                                ))}
                            </FormGroup>
                        )}
                        {data.checks.length > 0 && (
                            <>
                                <Content component="h4" style={{ marginBlockStart: "1rem" }}>{t("Syntax checks of the draft")}</Content>
                                <Content component="ul">
                                    {data.checks.map(check => (
                                        <Content component="li" key={check.run_id}>
                                            <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                                                <FlexItem><code>{check.path}</code></FlexItem>
                                                <FlexItem><RunStatusLabel status={check.status} /></FlexItem>
                                                {check.lint === "findings" && <FlexItem><Label isCompact color="orange">{t("ansible-lint has remarks")}</Label></FlexItem>}
                                                {!check.current && <FlexItem><Label isCompact color="grey">{t("Of an earlier version")}</Label></FlexItem>}
                                                <FlexItem>
                                                    <Button variant="link" isInline onClick={() => openRun(check.run_id)}>{t("Open the run")}</Button>
                                                </FlexItem>
                                            </Flex>
                                        </Content>
                                    ))}
                                </Content>
                            </>
                        )}
                        {data.text && (
                            <>
                                <Content component="h4" style={{ marginBlockStart: "1rem" }}>{t("What changes")}</Content>
                                <Diff text={data.text} />
                                {data.cut && <Content component="small">{t("This is only the beginning of the change.")}</Content>}
                            </>
                        )}
                        {data.changes.length > 0 && (
                            <FormGroup label={t("What changed")} fieldId="draft-message" style={{ marginBlockStart: "1rem" }}>
                                <TextInput id="draft-message" value={note} onChange={(_event, value) => setNote(value)} maxLength={200}
                                    placeholder={t("Optional: by default it says the draft was merged")} />
                            </FormGroup>
                        )}
                    </>
                )}
            </ModalBody>
            <ModalFooter>
                <Button variant="primary" isLoading={busy} isDisabled={!data || busy || chosen.size === 0} onClick={() => data && merge(data)}>
                    {data && chosen.size < data.changes.length ? t("Merge the chosen files") : t("Merge into main")}
                </Button>
                <Button variant="secondary" isDanger isDisabled={busy} onClick={() => setDiscarding(true)}>{t("Discard")}</Button>
                <Button variant="link" onClick={onClose}>{t("Close")}</Button>
            </ModalFooter>
        </Modal>
    );
}

// The drafts waiting for a person, if there are some: of one project or
// inventory, or of all, each then with its name.
export function DraftsNotice({ drafts, named = false, onReview }: { drafts: DraftInfo[]; named?: boolean; onReview: (draft: DraftInfo) => void }) {
    const { t, i18n } = useTranslation();
    if (drafts.length === 0) return null;
    return (
        <Alert variant="info" isInline style={{ marginBlockEnd: "1rem" }}
            title={t("drafts_waiting", { count: drafts.length })}>
            <Content component="p">{t("Files the assistant wrote go to a draft, which no run uses until a person merges it.")}</Content>
            <Content component="ul">
                {drafts.map(draft => (
                    <Content component="li" key={`${draft.id}-${draft.draft}`}>
                        <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                            {named && <FlexItem><strong>{draft.name}</strong></FlexItem>}
                            <FlexItem>
                                {t("{{author}}, {{time}}: {{changes}}", {
                                    author: draft.author, time: formatTime(draft.time, i18n.language), changes: t("files_count", { count: draft.changes }),
                                })}
                            </FlexItem>
                            {draft.conflicts > 0 && <FlexItem><Label isCompact color="orange">{t("conflicts_count", { count: draft.conflicts })}</Label></FlexItem>}
                            <FlexItem><Button variant="link" isInline onClick={() => onReview(draft)}>{t("Review")}</Button></FlexItem>
                            <FlexItem><Button variant="link" isInline onClick={() => cockpit.location.go(draftPath(draft))}>{t("Edit")}</Button></FlexItem>
                        </Flex>
                    </Content>
                ))}
            </Content>
        </Alert>
    );
}

// The drafts of every project and inventory, asked for again when stamp changes.
export function PendingDrafts({ stamp }: { stamp?: unknown }) {
    const drafts = useLoad(() => call<{ drafts: DraftInfo[] }>("draft.list", {}), [stamp]);
    const [open, setOpen] = useState<DraftInfo | null>(null);
    const list = drafts.data?.drafts ?? [];
    if (list.length === 0) return null;
    return (
        <>
            <DraftsNotice drafts={list} named onReview={setOpen} />
            {open && <DraftReview id={open.id} draft={open.draft} onClose={() => setOpen(null)} onDone={drafts.reload} />}
        </>
    );
}

// Said on an open file that a draft changes, before it is changed here too.
export function DraftOnFile({ draft, conflict, onReview }: { draft: DraftInfo; conflict: boolean; onReview: () => void }) {
    const { t, i18n } = useTranslation();
    return (
        <Alert variant={conflict ? "warning" : "info"} isInline
            title={conflict
                ? t("A draft of the assistant changes this file, which was changed here too since: it cannot be merged as it is")
                : t("A draft of the assistant changes this file")}
            actionLinks={(
                <>
                    <AlertActionLink onClick={onReview}>{t("Review")}</AlertActionLink>
                    <AlertActionLink onClick={() => cockpit.location.go(draftPath(draft))}>{t("Edit the draft")}</AlertActionLink>
                </>
            )}>
            <Content component="small">{draft.author} · {formatTime(draft.time, i18n.language)}</Content>
            {!conflict && <Content component="p">{t("Merge it before changing the file here: once both did, it can no longer be merged as it is.")}</Content>}
        </Alert>
    );
}
