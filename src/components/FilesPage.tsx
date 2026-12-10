import React, { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import {
    AlertActionLink,
    Content,
    ExpandableSection,
    Flex,
    FlexItem,
    FormGroup,
    FormHelperText,
    HelperText,
    HelperTextItem,
    Label,
    ModalBody,
    ModalFooter,
    ModalHeader,
    ModalVariant,
    Tab,
    TabTitleText,
    TextInput,
} from "@patternfly/react-core";
import type { IAction } from "@patternfly/react-table";
import cockpit from "cockpit";
import { ansibleSource } from "../lib/ansible-source.ts";
import {
    ancestors, basename, dirname, filterFiles, isDirty, isInside, isUsablePath, isYaml, keepMine, reconcile, relocate, renamed, takeTheirs,
    topmost, type FileNode, type OpenFile,
} from "../lib/files.ts";
import { saveBlob } from "../lib/cmdb.ts";
import { unifiedDiff } from "../lib/diff.ts";
import { FleetError, call } from "../lib/fleet.ts";
import { formatTime } from "../lib/format.ts";
import { useLoad, usePolling } from "../lib/hooks.ts";
import { keepFiles, keptFiles } from "../lib/open-files.ts";
import { useCan } from "../lib/session.tsx";
import type { Chunk, Commit, DraftInfo, FileContent, Inventory, Project, ProjectFiles, Run, Starter } from "../lib/types.ts";
import { fileBase64, importArchive } from "../lib/upload.ts";
import { CodeEditor } from "./CodeEditor.tsx";
import { ConfirmDelete, FormModal, ListState, PageNav, SectionHeader, message, openRun } from "./common.tsx";
import { FileTree } from "./FileTree.tsx";
import { ModuleHelpButton } from "./ModuleHelp.tsx";
import { RelocateModal } from "./RelocateModal.tsx";
import { StarterSelect } from "./StarterSelect.tsx";
import { DraftOnFile, DraftReview, DraftsNotice } from "./Drafts.tsx";
import { ExtractModal } from "./ExtractModal.tsx";
import { Output } from "./Output.tsx";
import { Diff } from "./RunsPage.tsx";
import { CheckCircleIcon, ExclamationCircleIcon, ExclamationTriangleIcon } from "@patternfly/react-icons";
import { Alert, AlertActionCloseButton, Button, FileUpload, Modal, SearchInput, Spinner, TabPanel, Tabs } from "./pf.tsx";

// Up to this many files the tree starts open: there is nothing to look for.
const OPEN_ALL = 40;
// What the backend keeps of one file.
const MAX_FILE = 1024 * 1024;
// How often the page looks for what someone else changed, the assistant too.
const POLL = 10_000;

interface ChangeResult {
    revision: string;
    files: { path: string; sha256: string }[];
    check_run_ids: string[];
    inventory_run_ids: string[];
}

// What file.download gives, saved by the browser.
function saveDownload(name: string, data: string) {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    saveBlob(new Blob([bytes]), name);
}

// A job that follows a change (a syntax check, an import), until it ends.
function useRunEnd(id: string) {
    const run = useLoad(() => call<Run>("run.get", { id }));
    const active = !run.data || ["pending_approval", "queued", "running"].includes(run.data.status);
    usePolling(run.reload, 1000, active && !run.error);
    return { run, active };
}

async function wholeLog(id: string): Promise<string> {
    let text = "";
    for (let offset = 0, more = true; more;) {
        const chunk = await call<Chunk>("run.log", { id, offset });
        text += chunk.text;
        offset = chunk.offset;
        more = chunk.more;
    }
    return text;
}

// How a syntax check went, shown on its button too: its alert below the
// editor may be out of sight.
type CheckOutcome = "success" | "warning" | "danger";

const CHECK_ICONS: Record<CheckOutcome, React.ReactNode> = {
    success: <CheckCircleIcon />,
    warning: <ExclamationTriangleIcon />,
    danger: <ExclamationCircleIcon />,
};

// The outcome of a syntax check, which is a job: it is followed until it ends.
function CheckResult({ id, onOutcome }: { id: string; onOutcome: (outcome: CheckOutcome | null) => void }) {
    const { t } = useTranslation();
    const { run, active } = useRunEnd(id);
    const [log, setLog] = useState("");

    const outcome: CheckOutcome | null = run.error ? "danger"
        : active || !run.data ? null
            : run.data.status === "successful" ? (run.data.options.lint === "findings" ? "warning" : "success")
                : "danger";
    useEffect(() => onOutcome(outcome), [outcome]);

    useEffect(() => {
        if (active) return;
        let stale = false;
        wholeLog(id).then(text => { if (!stale) setLog(text); }).catch(() => { /* the alert still says how it went */ });
        return () => { stale = true; };
    }, [active]);

    if (run.error) return <Alert variant="danger" isInline title={run.error.message} />;
    if (active || !run.data) return <Alert variant="info" isInline customIcon={<Spinner size="md" aria-hidden />} title={t("Checking the syntax…")} />;

    const { status, options, error } = run.data;
    const open = <AlertActionLink onClick={() => openRun(id)}>{t("Open the run")}</AlertActionLink>;
    if (status === "successful" && options.lint !== "findings") {
        return <Alert variant="success" isInline title={options.lint === "clean" ? t("The syntax is correct, and ansible-lint has no remarks") : t("The syntax is correct")} />;
    }
    if (status === "successful") {
        return <Alert variant="warning" isInline title={t("The syntax is correct; ansible-lint has remarks")} actionLinks={open}><Output text={log} /></Alert>;
    }
    if (status === "failed") {
        return <Alert variant="danger" isInline title={t("The syntax check failed")} actionLinks={open}><Output text={log} /></Alert>;
    }
    return <Alert variant="danger" isInline title={error || t("The check did not run")} actionLinks={open} />;
}

// The outcome of an archive imported into the files, which is a job too.
function ImportResult({ id, onDone }: { id: string; onDone: () => void }) {
    const { t } = useTranslation();
    const { run, active } = useRunEnd(id);
    useEffect(() => { if (!active) onDone(); }, [active]);
    if (run.error) return <Alert variant="danger" isInline title={run.error.message} />;
    if (active || !run.data) return <Alert variant="info" isInline customIcon={<Spinner size="md" aria-hidden />} title={t("Importing the archive…")} />;
    const open = <AlertActionLink onClick={() => openRun(id)}>{t("Open the run")}</AlertActionLink>;
    if (run.data.status === "successful") return <Alert variant="success" isInline title={t("The archive was imported")} />;
    return <Alert variant="danger" isInline title={run.data.error || t("The archive could not be imported")} actionLinks={open} />;
}

function CommitDiff({ id, revision }: { id: string; revision: string }) {
    const { t } = useTranslation();
    const diff = useLoad(() => call<{ text: string; cut: boolean }>("file.diff", { id, revision }));
    if (diff.error) return <Alert variant="danger" isInline title={diff.error.message} />;
    if (!diff.data) return <Spinner size="md" aria-label={t("Loading")} />;
    return (
        <>
            <Diff text={diff.data.text} />
            {diff.data.cut && <Content component="small">{t("This is only the beginning of the change.")}</Content>}
        </>
    );
}

function CommitEntry({ id, commit, onRestore }: { id: string; commit: Commit; onRestore?: (commit: Commit) => void }) {
    const { t, i18n } = useTranslation();
    const [open, setOpen] = useState(false);
    return (
        <ExpandableSection
            isExpanded={open}
            onToggle={(_event, expanded) => setOpen(expanded)}
            toggleContent={(
                <>
                    {commit.subject}
                    <Content component="small" style={{ display: "block" }}>
                        {commit.author} · {formatTime(commit.time, i18n.language)} · <code>{commit.revision.slice(0, 10)}</code>
                    </Content>
                </>
            )}
        >
            {onRestore && (
                <Button variant="secondary" size="sm" style={{ marginBlockEnd: "0.5rem" }} onClick={() => onRestore(commit)}>
                    {t("Put it back as it was after this change")}
                </Button>
            )}
            {/* Asked for only when opened: most changes are never looked at. */}
            {open && <CommitDiff id={id} revision={commit.revision} />}
        </ExpandableSection>
    );
}

function HistoryModal({ id, draft, path, editable, onRestored, onClose }: {
    id: string;
    draft: Record<string, string>;
    path?: string;
    editable: boolean;
    onRestored: (revision: string) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const history = useLoad(() => call<{ commits: Commit[] }>("file.history", path ? { id, path, ...draft } : { id, ...draft }));
    const [problem, setProblem] = useState<string | null>(null);
    const restore = async (commit: Commit) => {
        setProblem(null);
        try {
            onRestored((await call<{ revision: string }>("file.restore", { id, path, revision: commit.revision, ...draft })).revision);
            onClose();
        } catch (ex) {
            setProblem(message(ex));
        }
    };
    return (
        <Modal variant={ModalVariant.large} isOpen onClose={onClose}>
            <ModalHeader title={path ? t("Changes to {{path}}", { path }) : t("Changes")} />
            <ModalBody>
                {problem && <Alert variant="danger" isInline title={problem} style={{ marginBottom: "1rem" }} />}
                <ListState loaded={history} isEmpty={data => data.commits.length === 0}
                    emptyTitle={t("No changes yet")}
                    emptyBody={t("Every change saved here is recorded with its author.")}>
                    {data => data.commits.map(commit => (
                        <CommitEntry key={commit.revision} id={id} commit={commit}
                            onRestore={path && editable ? restore : undefined} />
                    ))}
                </ListState>
            </ModalBody>
        </Modal>
    );
}

// Who made the change that met an open file, when, and what it was.
function ChangedBy({ commit }: { commit?: Commit | null }) {
    const { i18n } = useTranslation();
    if (!commit) return null;
    return <Content component="small">{commit.author} · {formatTime(commit.time, i18n.language)} · {commit.subject}</Content>;
}

// What someone else did to an open file, and what can be done about it.
function ChangedElsewhere({ tab, editable, saving, onCompare, onTake, onKeep, onSaveAgain, onClose, onDismiss }: {
    tab: OpenFile;
    editable: boolean;
    saving: boolean;
    onCompare: () => void;
    onTake: () => void;
    onKeep: () => void;
    onSaveAgain: () => void;
    onClose: () => void;
    onDismiss: () => void;
}) {
    const { t } = useTranslation();
    if (tab.theirs === null) {
        return (
            <Alert variant="warning" isInline title={t("This file was deleted elsewhere")}
                actionLinks={(
                    <>
                        {editable && !tab.file?.binary && <AlertActionLink onClick={onSaveAgain} isDisabled={saving}>{t("Save it again")}</AlertActionLink>}
                        <AlertActionLink onClick={onClose}>{t("Close")}</AlertActionLink>
                    </>
                )}>
                <ChangedBy commit={tab.by} />
            </Alert>
        );
    }
    if (tab.theirs) {
        return (
            <Alert variant="warning" isInline title={t("This file was changed elsewhere while you were editing it")}
                actionLinks={(
                    <>
                        {!tab.theirs.binary && <AlertActionLink onClick={onCompare}>{t("Compare")}</AlertActionLink>}
                        <AlertActionLink onClick={onTake}>{t("Take the saved version")}</AlertActionLink>
                        <AlertActionLink onClick={onKeep}>{t("Keep mine")}</AlertActionLink>
                    </>
                )}>
                <ChangedBy commit={tab.by} />
                <Content component="p">{t("Your text is still in the editor, not saved. Choose which of the two to go on with: with yours, Save replaces the other, which stays among the changes of the file.")}</Content>
            </Alert>
        );
    }
    if (!tab.updated) return null;
    return (
        <Alert variant="info" isInline title={t("This file was changed elsewhere: what is shown is the version saved now")}
            actionClose={<AlertActionCloseButton onClose={onDismiss} />}>
            <ChangedBy commit={tab.by} />
        </Alert>
    );
}

// The text in the editor beside what is saved now.
function CompareModal({ tab, onTake, onKeep, onClose }: { tab: OpenFile; onTake: () => void; onKeep: () => void; onClose: () => void }) {
    const { t } = useTranslation();
    const saved = tab.theirs?.content ?? "";
    const text = useMemo(() => unifiedDiff(saved, tab.text), [saved, tab.text]);
    return (
        <Modal variant={ModalVariant.large} isOpen onClose={onClose}>
            <ModalHeader title={t("What differs in {{path}}", { path: tab.path })}
                description={t("Lines with − are only in the saved version, lines with + only in your text.")} />
            <ModalBody>
                {text ? <Diff text={text} /> : <Content component="p">{t("Only how the lines end differs.")}</Content>}
            </ModalBody>
            <ModalFooter>
                <Button variant="secondary" onClick={onTake}>{t("Take the saved version")}</Button>
                <Button variant="secondary" onClick={onKeep}>{t("Keep mine")}</Button>
                <Button variant="link" onClick={onClose}>{t("Close")}</Button>
            </ModalFooter>
        </Modal>
    );
}

// Asks for a path: of a new file or folder, or the new path of one.
function PathModal({ title, submitLabel, initial, help, onSubmit, onClose }: {
    title: string;
    submitLabel: string;
    initial: string;
    help: string;
    onSubmit: (path: string) => Promise<void>;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const [value, setValue] = useState(initial);
    return (
        <FormModal title={title} submitLabel={submitLabel} onSubmit={() => onSubmit(value)} onClose={onClose}
            isDisabled={!isUsablePath(value) || value === initial} variant={ModalVariant.small}>
            <FormGroup label={t("Path")} isRequired fieldId="file-path">
                <TextInput id="file-path" value={value} onChange={(_e, next) => setValue(next)} spellCheck={false} autoFocus />
                <FormHelperText><HelperText><HelperTextItem>{help}</HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
        </FormModal>
    );
}

// A new file of a project or an inventory: empty, or the text of a playbook starter.
function NewFileModal({ initial, offerStarters, ofInventory, onSubmit, onClose }: {
    initial: string;
    offerStarters: boolean;
    ofInventory: boolean;
    onSubmit: (path: string, content: string) => Promise<void>;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const [value, setValue] = useState(initial);
    const [starter, setStarter] = useState<Starter | null>(null);
    function choose(chosen: Starter | null) {
        setStarter(chosen);
        // A folder given and no name yet: the starter's own.
        if (chosen && (value === "" || value.endsWith("/"))) setValue(`${value}${chosen.name}.yaml`);
    }
    return (
        <FormModal title={t("New file")} submitLabel={t("Create")} onSubmit={() => onSubmit(value, starter?.content ?? "")} onClose={onClose}
            isDisabled={!isUsablePath(value)} variant={ModalVariant.small}>
            {offerStarters && <StarterSelect kind="playbook" fieldId="file-starter" value={starter} onChange={choose} />}
            <FormGroup label={t("Path")} isRequired fieldId="file-path">
                <TextInput id="file-path" value={value} onChange={(_e, next) => setValue(next)} spellCheck={false} autoFocus />
                <FormHelperText><HelperText><HelperTextItem>{ofInventory
                    ? t("Inside the inventory, for example group_vars/web.yaml. Folders are created as needed.")
                    : t("Inside the project, for example roles/web/tasks/main.yaml. Folders are created as needed.")}</HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
        </FormModal>
    );
}

function ImportModal({ id, into, onStarted, onClose }: { id: string; into: string; onStarted: (run: string) => void; onClose: () => void }) {
    const { t } = useTranslation();
    const [file, setFile] = useState<File | null>(null);
    return (
        <FormModal title={into ? t("Import an archive into {{path}}", { path: into }) : t("Import an archive")} submitLabel={t("Import")}
            onSubmit={async () => { if (file) { onStarted((await importArchive(id, into, file)).run_id); onClose(); } }}
            onClose={onClose} isDisabled={!file || file.size === 0} variant={ModalVariant.small}>
            <Content component="p">{t("Its files are added, as one change; a file of the same path is replaced. A folder that holds everything, like project-1.0/, is left out.")}</Content>
            <FormGroup label={t("Archive")} isRequired fieldId="import-archive" role="group">
                <FileUpload id="import-archive" filename={file?.name ?? ""} filenamePlaceholder={t("Choose a file")} browseButtonText={t("Browse…")} clearButtonText={t("Clear")}
                    hideDefaultPreview onFileInputChange={(_e, chosen) => setFile(chosen)} onClearClick={() => setFile(null)} />
                <FormHelperText><HelperText><HelperTextItem>{t("A tar archive, compressed or not, or a zip. Links in it are refused, and files larger than 1 MB.")}</HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
        </FormModal>
    );
}

type Dialog =
    | { kind: "new-file" | "new-folder"; in: string }
    | { kind: "rename"; path: string }
    | { kind: "move" | "copy" | "delete"; paths: string[] }
    | { kind: "history"; path?: string }
    | { kind: "replace"; files: File[]; into: string; existing: string[] }
    | { kind: "import"; into: string }
    | { kind: "compare"; path: string }
    | { kind: "extract"; path: string }
    | { kind: "discard"; paths: string[]; then: () => void };

// The files of one project: shown for any project, edited when the project is
// written here. Also those of an inventory written here, whose id starts with i.
// With draft, those of a draft an agent left there, edited before it is merged.
export function FilesPage({ id, draft = "" }: { id: string; draft?: string }) {
    const { t } = useTranslation();
    const can = useCan();
    const ofInventory = id.startsWith("i");
    // What every call about the files adds, to read and write the draft.
    const inDraft = useMemo((): Record<string, string> => (draft ? { draft } : {}), [draft]);
    // The draft under review: the one shown, or one that waits.
    const [reviewing, setReviewing] = useState<string | null>(null);
    // Whose files they are: a project, or an inventory with no kind of project.
    const owners = useLoad<{ id: string; name: string; kind: Project["kind"] | Inventory["kind"] }[]>(() => ofInventory
        ? call<{ inventories: Inventory[] }>("inventory.list").then(data => data.inventories)
        : call<{ projects: Project[] }>("project.list").then(data => data.projects));
    const list = useLoad(() => call<ProjectFiles>("file.list", { id, ...inDraft }));
    const saved = keptFiles(id, draft);
    const [tabs, setTabs] = useState<OpenFile[]>(saved?.tabs ?? []);
    const [current, setCurrent] = useState<string | null>(saved?.current ?? null);
    const [open, setOpen] = useState<Set<string> | null>(null);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [query, setQuery] = useState("");
    const [note, setNote] = useState("");
    const [problem, setProblem] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [checkId, setCheckId] = useState<string | null>(null);
    // How the check of checkId went, and whether one is being asked for.
    const [checked, setChecked] = useState<{ id: string; outcome: CheckOutcome | null } | null>(null);
    const [askingCheck, setAskingCheck] = useState(false);
    const [importId, setImportId] = useState<string | null>(null);
    const [dialog, setDialog] = useState<Dialog | null>(null);
    // The tabs as last drawn, for what goes on after an answer.
    const tabsRef = useRef(tabs);
    tabsRef.current = tabs;
    // The last time each open file was asked for.
    const reads = useRef(new Map<string, number>());
    // The revision the open files were read at, and those made by this page.
    const seen = useRef<string | null | undefined>(undefined);
    const own = useRef(new Set<string>());
    const uploader = useRef<HTMLInputElement>(null);
    const [uploadInto, setUploadInto] = useState("");

    const project = owners.data?.find(candidate => candidate.id === id);
    const editable = list.data?.editable ?? false;
    const files = useMemo(() => (list.data?.files ?? []).map(entry => entry.path), [list.data]);
    const fileSet = useMemo(() => new Set(files), [files]);
    const directories = useMemo(() => [...(list.data?.directories ?? [])].sort(), [list.data]);
    // The drafts that wait there, and what each changes.
    const withDrafts = !draft && editable && can("draft.list");
    const drafts = useLoad(() => (withDrafts ? call<{ drafts: DraftInfo[] }>("draft.list", { id }) : Promise.resolve({ drafts: [] })), [withDrafts]);
    const waiting = drafts.data?.drafts ?? [];
    const tab = tabs.find(candidate => candidate.path === current) ?? null;
    const anyDirty = tabs.some(isDirty);
    const checkOutcome = checked && checked.id === checkId ? checked.outcome : null;
    const checking = askingCheck || (!!checkId && !checkOutcome);
    // Into the home of whoever is logged in: what an administrator runs at the terminal.
    const extractable = !ofInventory && !draft && can("file.download");

    useEffect(() => { keepFiles(id, draft, tabs, current); }, [id, draft, tabs, current]);

    // Not under a dialog: what it asks about is the files as they were listed,
    // and a change quotes their revision.
    usePolling(() => { list.reload(); if (withDrafts) drafts.reload(); }, POLL, !dialog && !reviewing);

    // Leaving the page with changes not saved asks first.
    useEffect(() => {
        if (!anyDirty) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [anyDirty]);

    // What starts open: everything when there is little, else the way to the open file.
    useEffect(() => {
        if (!list.data || open !== null) return;
        setOpen(new Set(list.data.files.length <= OPEN_ALL ? list.data.directories : current ? ancestors(current) : []));
    }, [list.data]);

    const filtered = useMemo(() => filterFiles(files, query), [files, query]);
    const shownOpen = useMemo(() => new Set([...(open ?? []), ...filtered.open]), [open, filtered]);

    function patchTab(path: string, patch: Partial<OpenFile>) {
        setTabs(all => all.map(candidate => (candidate.path === path ? { ...candidate, ...patch } : candidate)));
    }

    // Reads an open file again, and meets what it finds with what is in the
    // editor. False if it has to be asked again.
    async function read(path: string, quiet = false): Promise<boolean> {
        const asked = (reads.current.get(path) ?? 0) + 1;
        reads.current.set(path, asked);
        // Moved, closed, saved or read again since: this answer is an old one.
        const isOld = () => reads.current.get(path) !== asked;
        let fresh: FileContent | null = null;
        try {
            fresh = await call<FileContent>("file.read", { id, path, ...inDraft });
        } catch (ex) {
            if (isOld()) return true;
            const before = tabsRef.current.find(candidate => candidate.path === path);
            if (!before?.file) {
                patchTab(path, { error: message(ex) });
                return true;
            }
            if (!(ex instanceof FleetError)) return false;
            if (ex.code !== "not_found") {
                patchTab(path, { error: ex.message });
                return true;
            }
        }
        if (isOld()) return true;
        const before = tabsRef.current.find(candidate => candidate.path === path);
        if (!before) return true;
        // Drawn at once: a key pressed before the editor shows the new text
        // would be an old text, to be saved over what was just read.
        flushSync(() => setTabs(all => all.map(candidate => (candidate.path === path ? reconcile(candidate, fresh, quiet) : candidate))));
        const after = reconcile(before, fresh, quiet);
        if (after !== before && before.file && (after.updated || after.theirs !== undefined) && editable) {
            // Who did it is said once it is known; the rest does not wait.
            call<{ commits: Commit[] }>("file.history", { id, path, limit: 1, ...inDraft })
                .then(history => patchTab(path, { by: history.commits[0] ?? null }), () => { /* said without it */ });
        }
        return true;
    }

    // What is no longer there is no longer selected.
    useEffect(() => {
        if (!list.data) return;
        const there = new Set([...files, ...directories]);
        setSelected(before => ([...before].every(path => there.has(path)) ? before : new Set([...before].filter(path => there.has(path)))));
    }, [list.data]);

    // What is open follows what is saved: read again when the page is shown,
    // and when the files are no longer at the revision they were read at.
    const revision = list.data?.revision;
    useEffect(() => {
        if (!list.data || seen.current === revision) return;
        const first = seen.current === undefined;
        seen.current = revision;
        const quiet = !first && own.current.has(revision ?? "");
        for (const one of tabsRef.current) {
            read(one.path, quiet).then(done => { if (!done) seen.current = undefined; });
        }
    }, [list.data]);

    // What is chosen between the text in the editor and what is saved now.
    function settle(path: string, choose: (tab: OpenFile) => OpenFile) {
        setTabs(all => all.map(candidate => (candidate.path === path ? choose(candidate) : candidate)));
    }

    function openFile(path: string) {
        setCheckId(null);
        setNote("");
        setCurrent(path);
        setOpen(previous => new Set([...(previous ?? []), ...ancestors(path)]));
        if (!tabs.some(candidate => candidate.path === path)) {
            setTabs(all => [...all, { path, file: null, text: "", error: null }]);
            read(path);
        }
    }

    function closeTabs(paths: string[]) {
        setTabs(all => {
            const left = all.filter(candidate => !paths.includes(candidate.path));
            if (current && paths.includes(current)) setCurrent(left[left.length - 1]?.path ?? null);
            return left;
        });
    }

    // Closing what has changes not saved asks first.
    function guardClose(paths: string[], then: () => void = () => closeTabs(paths)) {
        const changed = tabs.filter(candidate => paths.includes(candidate.path) && isDirty(candidate)).map(candidate => candidate.path);
        if (changed.length) setDialog({ kind: "discard", paths: changed, then });
        else then();
    }

    // One change of the files, all or nothing, on the revision listed.
    async function apply(operations: object[], message?: string): Promise<ChangeResult> {
        let done: ChangeResult;
        try {
            done = await call<ChangeResult>("file.change", {
                id, operations, revision: list.data?.revision ?? "", ...(message ? { message } : {}), ...inDraft,
            });
        } catch (ex) {
            // Refused for a change of someone else: listed as they are now.
            if (ex instanceof FleetError && ex.code === "conflict") list.reload();
            throw ex;
        }
        own.current.add(done.revision);
        setSelected(new Set());
        list.reload();
        return done;
    }

    // A change made with no dialog to show what went wrong: drag and drop.
    async function attempt(action: () => Promise<unknown>) {
        setProblem(null);
        try {
            await action();
        } catch (ex) {
            setProblem(message(ex));
        }
    }

    // Open tabs follow what was moved, and go with what was deleted.
    function followMoves(moves: { path: string; to: string }[]) {
        const move = (path: string) => {
            for (const { path: from, to } of moves) {
                const next = renamed(path, from, to);
                if (next !== null) return next;
            }
            return path;
        };
        setTabs(all => all.map(candidate => {
            const path = move(candidate.path);
            if (path === candidate.path) return candidate;
            // Read between the move and its answer, it was found missing.
            return { ...candidate, path, theirs: candidate.theirs ?? undefined };
        }));
        setCurrent(path => (path ? move(path) : path));
        setOpen(previous => new Set([...(previous ?? [])].map(move)));
    }

    async function relocateTo(paths: string[], into: string, copy: boolean) {
        const moves = relocate(paths, into);
        if (!moves) throw new Error(t("A folder cannot go into itself."));
        if (moves.length === 0) return;
        await apply(moves.map(({ path, to }) => ({ op: copy ? "copy" : "move", path, to })));
        if (!copy) followMoves(moves);
        setOpen(previous => new Set([...(previous ?? []), ...(into ? [...ancestors(into), into] : [])]));
    }

    async function remove(paths: string[]) {
        const gone = topmost(paths);
        await apply(gone.map(path => ({ op: "delete", path })));
        closeTabs(tabs.filter(candidate => gone.some(deleted => isInside(candidate.path, deleted))).map(candidate => candidate.path));
    }

    async function upload(chosen: File[], into: string, replace: string[]) {
        const tooLarge = chosen.filter(file => file.size > MAX_FILE);
        if (tooLarge.length) throw new Error(t("{{name}} is larger than 1 MB.", { name: tooLarge[0].name }));
        const operations = [];
        for (const file of chosen) {
            const path = into ? `${into}/${file.name}` : file.name;
            const expected = replace.includes(path) ? (await call<FileContent>("file.read", { id, path, ...inDraft })).sha256 : "";
            operations.push({ op: "write", path, data: await fileBase64(file), expected });
        }
        await apply(operations, chosen.length === 1 ? undefined : t("Upload {{number}} files", { number: chosen.length }));
    }

    function startUpload(chosen: File[], into: string) {
        if (!chosen.length) return;
        const existing = chosen.map(file => (into ? `${into}/${file.name}` : file.name)).filter(path => fileSet.has(path));
        if (existing.length) setDialog({ kind: "replace", files: chosen, into, existing });
        else attempt(() => upload(chosen, into, []));
    }

    async function download(path: string) {
        await attempt(async () => {
            const got = await call<{ name: string; data: string }>("file.download", path ? { id, path } : { id });
            saveDownload(got.name, got.data);
        });
    }

    async function save() {
        if (!tab?.file || tab.theirs) return;
        const { path, text, file } = tab;
        // What is read while it is saved may be from before.
        const forget = () => reads.current.set(path, (reads.current.get(path) ?? 0) + 1);
        setSaving(true);
        setProblem(null);
        forget();
        try {
            const done = await call<{ revision: string; sha256: string; check_run_id: string | null }>(
                "file.write", { id, path, content: text, expected: tab.theirs === null ? "" : file.sha256, message: note, ...inDraft });
            forget();
            own.current.add(done.revision);
            patchTab(path, { file: { ...file, content: text, sha256: done.sha256 }, theirs: undefined, by: undefined, updated: false, error: null });
            setNote("");
            setCheckId(done.check_run_id);
            list.reload();
            if (withDrafts) drafts.reload();
        } catch (ex) {
            forget();
            // Changed by someone else since it was read: what is saved now is
            // met as when it is found by itself, with what can be done about it.
            const before = tabsRef.current.find(candidate => candidate.path === path);
            if (ex instanceof FleetError && ex.code === "conflict") {
                await read(path);
                list.reload();
            }
            if (tabsRef.current.find(candidate => candidate.path === path)?.file === before?.file
                && tabsRef.current.find(candidate => candidate.path === path)?.theirs === before?.theirs) setProblem(message(ex));
        }
        setSaving(false);
    }

    async function check() {
        if (!current) return;
        setAskingCheck(true);
        await attempt(async () => setCheckId((await call<{ run_id: string }>("file.check", { id, path: current, ...inDraft })).run_id));
        setAskingCheck(false);
    }

    function toggle(path: string) {
        setOpen(previous => {
            const next = new Set(previous ?? []);
            if (next.has(path)) next.delete(path);
            else next.add(path);
            return next;
        });
    }

    function pickFiles(into: string) {
        setUploadInto(into);
        uploader.current?.click();
    }

    const inHere = (node: FileNode) => (node.children ? node.path : dirname(node.path));

    function actions(node: FileNode): IAction[] {
        const isDirectory = node.children !== undefined;
        const items: IAction[] = [];
        if (!isDirectory) items.push({ title: t("Open"), onClick: () => openFile(node.path) });
        if (editable && isDirectory) {
            items.push(
                { title: t("New file here"), onClick: () => setDialog({ kind: "new-file", in: node.path }) },
                { title: t("New folder here"), onClick: () => setDialog({ kind: "new-folder", in: node.path }) },
                { title: t("Upload files here"), onClick: () => pickFiles(node.path) },
                ...(draft ? [] : [{ title: t("Import an archive here"), onClick: () => setDialog({ kind: "import", into: node.path }) }]),
                { isSeparator: true },
            );
        }
        if (editable) {
            items.push(
                { title: t("Rename"), onClick: () => setDialog({ kind: "rename", path: node.path }) },
                { title: t("Move to…"), onClick: () => setDialog({ kind: "move", paths: selected.has(node.path) ? [...selected] : [node.path] }) },
                { title: t("Copy to…"), onClick: () => setDialog({ kind: "copy", paths: selected.has(node.path) ? [...selected] : [node.path] }) },
            );
        }
        if (!draft) items.push({ title: isDirectory ? t("Download as an archive") : t("Download"), onClick: () => download(node.path) });
        if (extractable) items.push({ title: t("Extract into my home"), onClick: () => setDialog({ kind: "extract", path: node.path }) });
        if (editable && !isDirectory) items.push({ title: t("Changes"), onClick: () => setDialog({ kind: "history", path: node.path }) });
        if (editable) {
            items.push({ isSeparator: true },
                { title: t("Delete"), onClick: () => setDialog({ kind: "delete", paths: selected.has(node.path) ? [...selected] : [node.path] }) });
        }
        return items;
    }

    // Ansible's keywords, and the modules installed on the controller; not in
    // an inventory, whose files are hosts and variables, not tasks.
    const complete = useMemo(() => (current && editable && !ofInventory && isYaml(current) ? ansibleSource(current) : undefined), [current, editable, ofInventory]);
    const currentDirectory = current ? dirname(current) : "";
    // Asks first about tabs not saved.
    const leave = (path: string[]) => guardClose(tabs.map(c => c.path), () => cockpit.location.go(path));

    return (
        <>
            <PageNav links={[
                !!draft && { label: t("Back to main"), onClick: () => leave([ofInventory ? "inventories" : "projects", id]) },
                ofInventory
                    ? { label: t("All inventories"), onClick: () => leave(["inventories"]) }
                    : { label: t("All projects"), onClick: () => leave(["projects"]) },
            ]} />
            <SectionHeader title={project ? (draft ? t("{{name}}: a draft", { name: project.name }) : project.name) : t("Files")}
                help={project && !ofInventory && project.kind !== "managed"
                    ? (project.kind === "git"
                        ? t("These files come from a git repository: they are changed there, and fetched again with “Update from git”.")
                        : project.kind === "archive"
                            ? t("These files come from an uploaded archive: to change them, upload another one.")
                            : t("These files are a directory of this server: they are changed there."))
                    : undefined}>
                {draft && <Button variant="primary" onClick={() => setReviewing(draft)}>{t("Review and merge")}</Button>}
                {editable && <Button variant={draft ? "secondary" : "primary"} onClick={() => setDialog({ kind: "new-file", in: currentDirectory })}>{t("New file")}</Button>}
                {editable && <Button variant="secondary" onClick={() => setDialog({ kind: "new-folder", in: currentDirectory })}>{t("New folder")}</Button>}
                {editable && <Button variant="secondary" onClick={() => pickFiles("")}>{t("Upload files")}</Button>}
                {editable && !draft && <Button variant="secondary" onClick={() => setDialog({ kind: "import", into: "" })}>{t("Import an archive")}</Button>}
                {editable && <Button variant="secondary" onClick={() => setDialog({ kind: "history" })}>{t("All changes")}</Button>}
                {!draft && <Button variant="secondary" onClick={() => download("")}>{t("Download all")}</Button>}
                {can("module.help") && !ofInventory && <ModuleHelpButton />}
            </SectionHeader>
            <input ref={uploader} type="file" multiple hidden aria-hidden tabIndex={-1}
                onChange={event => { startUpload([...(event.target.files ?? [])], uploadInto); event.target.value = ""; }} />
            {draft && (
                <Alert variant="info" isInline style={{ marginBottom: "1rem" }}
                    title={t("This is a draft the assistant wrote: no run uses it until it is merged into main.")}>
                    {t("Changes saved here go to the draft, under your name. Syntax checks check the draft.")}
                </Alert>
            )}
            <DraftsNotice drafts={waiting} onReview={chosen => setReviewing(chosen.draft)} />
            {problem && <Alert variant="danger" isInline title={problem} style={{ marginBottom: "1rem" }} />}
            {importId && <div style={{ marginBottom: "1rem" }}><ImportResult key={importId} id={importId} onDone={list.reload} /></div>}
            <ListState loaded={list} isEmpty={data => data.files.length === 0 && data.directories.length === 0 && !editable}
                emptyTitle={t("No files")} emptyBody={ofInventory ? t("This inventory has no files.") : t("This project has no files.")}>
                {data => (
                    <div className="fleet-files">
                        <div className="fleet-files-tree">
                            {data.truncated && <Alert variant="warning" isInline isPlain title={ofInventory ? t("Only the first files of this inventory are listed.") : t("Only the first files of this project are listed.")} />}
                            <div className="fleet-files-filter">
                                <SearchInput aria-label={t("Filter files")} placeholder={t("Filter files")} value={query}
                                    onChange={(_e, value) => setQuery(value)} onClear={() => setQuery("")} />
                            </div>
                            {editable && selected.size > 0 && (
                                <Flex className="fleet-files-selection" gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                                    <FlexItem>{t("files_selected", { count: selected.size })}</FlexItem>
                                    <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: "move", paths: [...selected] })}>{t("Move to…")}</Button>
                                    <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: "copy", paths: [...selected] })}>{t("Copy to…")}</Button>
                                    <Button variant="secondary" size="sm" isDanger onClick={() => setDialog({ kind: "delete", paths: [...selected] })}>{t("Delete")}</Button>
                                    <Button variant="link" size="sm" onClick={() => setSelected(new Set())}>{t("Clear the selection")}</Button>
                                </Flex>
                            )}
                            {data.files.length === 0 && data.directories.length === 0
                                ? <Content component="p">{ofInventory
                                    ? t("Create the first file of this inventory: hosts.yaml, for example, with group_vars and host_vars beside it.")
                                    : t("Create the first file of this project: a playbook, for example site.yaml.")}</Content>
                                : (
                                    <FileTree label={t("Files")} files={filtered.files} directories={query ? [] : directories}
                                        open={shownOpen} onToggle={toggle} current={current}
                                        selected={selected} onSelect={setSelected} editable={editable}
                                        actions={actions} onOpen={openFile}
                                        onMove={(paths, into) => attempt(() => relocateTo(paths, into, false))}
                                        onDropFiles={(chosen, into) => startUpload(chosen, into)}
                                        onRename={path => setDialog({ kind: "rename", path })}
                                        onDelete={paths => setDialog({ kind: "delete", paths })} />
                                )}
                        </div>
                        <div>
                            {tabs.length === 0 && <Content component="p">{t("Choose a file to see it.")}</Content>}
                            {tabs.length > 0 && (
                                <>
                                    <Tabs panelId="fleet-file-panel" activeKey={current ?? ""} onSelect={(_e, key) => { setCurrent(String(key)); setCheckId(null); }}
                                        aria-label={t("Open files")}>
                                        {tabs.map(candidate => (
                                            <Tab key={candidate.path} eventKey={candidate.path}
                                                title={<TabTitleText>{basename(candidate.path)}{isDirty(candidate) ? " •" : ""}</TabTitleText>} />
                                        ))}
                                    </Tabs>
                                    <TabPanel panelId="fleet-file-panel" active={current ?? ""}>
                                        {tab && (
                                            <Flex direction={{ default: "column" }} gap={{ default: "gapMd" }} style={{ paddingBlockStart: "1rem" }}>
                                                <Flex justifyContent={{ default: "justifyContentSpaceBetween" }} alignItems={{ default: "alignItemsCenter" }}>
                                                    <FlexItem>
                                                        <code>{tab.path}</code>
                                                        {isDirty(tab) && <Label isCompact color="orange" style={{ marginInlineStart: "0.5rem" }}>{t("Not saved")}</Label>}
                                                    </FlexItem>
                                                    <Flex gap={{ default: "gapSm" }}>
                                                        {(ofInventory ? !tab.file?.binary : isYaml(tab.path)) && (
                                                            <Button variant="secondary" onClick={check} isLoading={checking}
                                                                className={checkOutcome && !isDirty(tab) ? `fleet-check-${checkOutcome}` : undefined}
                                                                icon={checkOutcome && !isDirty(tab) ? CHECK_ICONS[checkOutcome] : undefined}
                                                                isDisabled={checking || !tab.file || tab.theirs === null || isDirty(tab)}>{t("Check syntax")}</Button>
                                                        )}
                                                        {editable && <Button variant="secondary" onClick={() => setDialog({ kind: "history", path: tab.path })}>{t("Changes")}</Button>}
                                                        {!draft && <Button variant="secondary" onClick={() => download(tab.path)}>{t("Download")}</Button>}
                                                        {extractable && <Button variant="secondary" onClick={() => setDialog({ kind: "extract", path: tab.path })}>{t("Extract")}</Button>}
                                                        <Button variant="secondary" onClick={() => guardClose([tab.path])}>{t("Close")}</Button>
                                                    </Flex>
                                                </Flex>
                                                {editable && tab.file && !tab.file.binary && (
                                                    <Flex className="fleet-file-save" alignItems={{ default: "alignItemsCenter" }}>
                                                        <FlexItem grow={{ default: "grow" }}>
                                                            <TextInput aria-label={t("What changed")} placeholder={t("What changed (optional)")} value={note}
                                                                onChange={(_e, value) => setNote(value)} maxLength={80} />
                                                        </FlexItem>
                                                        <Button variant="primary" onClick={save} isLoading={saving} isDisabled={!isDirty(tab) || !!tab.theirs || saving}>{t("Save")}</Button>
                                                    </Flex>
                                                )}
                                                <ChangedElsewhere tab={tab} editable={editable} saving={saving}
                                                    onCompare={() => setDialog({ kind: "compare", path: tab.path })}
                                                    onTake={() => settle(tab.path, takeTheirs)} onKeep={() => settle(tab.path, keepMine)}
                                                    onSaveAgain={save} onClose={() => guardClose([tab.path])}
                                                    onDismiss={() => patchTab(tab.path, { updated: false })} />
                                                {waiting.map(one => {
                                                    const change = one.files?.find(entry => entry.path === tab.path);
                                                    return change && <DraftOnFile key={one.draft} draft={one} conflict={change.conflict} onReview={() => setReviewing(one.draft)} />;
                                                })}
                                                {tab.error && <Alert variant="danger" isInline title={tab.error} />}
                                                {tab.file?.binary && (
                                                    <Alert variant="info" isInline isPlain
                                                        title={t("This file is not text ({{size}} bytes): it cannot be shown or edited here.", { size: tab.file.size ?? 0 })} />
                                                )}
                                                {tab.file && !tab.file.binary && (
                                                    <CodeEditor key={tab.path} className="fleet-editor" label={tab.path} path={tab.path} value={tab.text}
                                                        onChange={text => patchTab(tab.path, { text })}
                                                        readOnly={!editable} complete={complete}
                                                        onSave={() => { if (editable && isDirty(tab) && !saving) save(); }} />
                                                )}
                                                {!tab.file && !tab.error && <Spinner aria-label={t("Loading")} />}
                                                {checkId && <CheckResult key={checkId} id={checkId} onOutcome={outcome => setChecked({ id: checkId, outcome })} />}
                                            </Flex>
                                        )}
                                    </TabPanel>
                                </>
                            )}
                        </div>
                    </div>
                )}
            </ListState>
            {dialog?.kind === "new-file" && (
                <NewFileModal initial={dialog.in ? `${dialog.in}/` : ""} offerStarters={!ofInventory && can("starter.list")} ofInventory={ofInventory}
                    onSubmit={async (next, content) => {
                        await call("file.write", { id, path: next, content, expected: "", ...inDraft });
                        list.reload();
                        openFile(next);
                        setDialog(null);
                    }}
                    onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === "new-folder" && (
                <PathModal title={t("New folder")} submitLabel={t("Create")}
                    initial={dialog.in ? `${dialog.in}/` : ""}
                    help={ofInventory
                        ? t("Inside the inventory, for example host_vars. Folders are created as needed.")
                        : t("Inside the project, for example roles/web/templates. Folders are created as needed.")}
                    onSubmit={async next => {
                        await apply([{ op: "mkdir", path: next }]);
                        setOpen(previous => new Set([...(previous ?? []), ...ancestors(next), next]));
                        setDialog(null);
                    }}
                    onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === "rename" && (
                <PathModal title={t("Rename {{path}}", { path: dialog.path })} submitLabel={t("Rename")} initial={dialog.path}
                    help={ofInventory
                        ? t("The new path inside the inventory: a folder is renamed with everything in it.")
                        : t("The new path inside the project: a folder is renamed with everything in it.")}
                    onSubmit={async next => {
                        await apply([{ op: "move", path: dialog.path, to: next }]);
                        followMoves([{ path: dialog.path, to: next }]);
                        setDialog(null);
                    }}
                    onClose={() => setDialog(null)} />
            )}
            {(dialog?.kind === "move" || dialog?.kind === "copy") && (
                <RelocateModal paths={dialog.paths} copy={dialog.kind === "copy"} directories={directories}
                    onSubmit={async into => { await relocateTo(dialog.paths, into, dialog.kind === "copy"); setDialog(null); }}
                    onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === "delete" && (
                <ConfirmDelete name={dialog.paths.length === 1 ? dialog.paths[0] : t("files_count", { count: dialog.paths.length })}
                    what={ofInventory
                        ? t("What is deleted goes from the inventory, folders with everything in them, as one change; it stays in the record of changes. Open files among them are closed.")
                        : t("What is deleted goes from the project, folders with everything in them, as one change; it stays in the record of changes. Open files among them are closed.")}
                    onDelete={async () => { await remove(dialog.paths); setDialog(null); }}
                    onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === "replace" && (
                <FormModal title={t("Replace files?")} submitLabel={t("Replace")} isDanger variant={ModalVariant.small}
                    onSubmit={async () => { await upload(dialog.files, dialog.into, dialog.existing); setDialog(null); }}
                    onClose={() => setDialog(null)}>
                    <Content component="p">{t("These files exist already, and are replaced by those uploaded:")}</Content>
                    <Content component="ul">{dialog.existing.map(path => <Content component="li" key={path}><code>{path}</code></Content>)}</Content>
                </FormModal>
            )}
            {dialog?.kind === "extract" && (
                <ExtractModal project={id} path={dialog.path} onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === "import" && (
                <ImportModal id={id} into={dialog.into} onStarted={setImportId} onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === "history" && (
                <HistoryModal id={id} draft={inDraft} path={dialog.path} editable={editable} onClose={() => setDialog(null)}
                    onRestored={revision => { own.current.add(revision); list.reload(); }} />
            )}
            {dialog?.kind === "compare" && tabs.find(candidate => candidate.path === dialog.path)?.theirs && (
                <CompareModal tab={tabs.find(candidate => candidate.path === dialog.path)!}
                    onTake={() => { settle(dialog.path, takeTheirs); setDialog(null); }}
                    onKeep={() => { settle(dialog.path, keepMine); setDialog(null); }}
                    onClose={() => setDialog(null)} />
            )}
            {reviewing && (
                <DraftReview id={id} draft={reviewing} onClose={() => setReviewing(null)}
                    onDone={() => {
                        if (draft) return leave([ofInventory ? "inventories" : "projects", id]);
                        list.reload();
                        drafts.reload();
                    }} />
            )}
            {dialog?.kind === "discard" && (
                <FormModal title={t("Discard the changes?")} submitLabel={t("Discard")} isDanger variant={ModalVariant.small}
                    onSubmit={async () => { const then = dialog.then; setDialog(null); then(); }}
                    onClose={() => setDialog(null)}>
                    <Content component="p">{t("These files have changes that were not saved:")}</Content>
                    <Content component="ul">{dialog.paths.map(path => <Content component="li" key={path}><code>{path}</code></Content>)}</Content>
                </FormModal>
            )}
        </>
    );
}
