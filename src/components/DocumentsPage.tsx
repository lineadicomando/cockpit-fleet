import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Breadcrumb,
    BreadcrumbItem,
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
    ModalHeader,
    ModalVariant,
    TextInput,
    Toolbar,
    ToolbarContent,
    ToolbarGroup,
    ToolbarItem,
} from "@patternfly/react-core";
import cockpit from "cockpit";
import { call } from "../lib/fleet.ts";
import { formatBytes } from "../lib/checks.ts";
import { basename, dirname } from "../lib/files.ts";
import { formatTime } from "../lib/format.ts";
import { useCockpitLocation, useLoad } from "../lib/hooks.ts";
import { saveBlob } from "../lib/cmdb.ts";
import { useCan } from "../lib/session.tsx";
import {
    DOCUMENT_CSS, documentLocation, documentPage, exportName, isText, linkTarget, skillOf,
    type DocCommit, type DocFile, type DocList, type DocText, type Rendered, type WaitingSkill,
} from "../lib/documents.ts";
import { downloadUrl, joinPath, save, uploadToStore } from "../lib/store.ts";
import { shellLine } from "../lib/terminal.ts";
import { AtTerminal, ConfirmDelete, FormModal, ListState, SectionHeader, message, openHost, openRun } from "./common.tsx";
import { CodeEditor } from "./CodeEditor.tsx";
import { FileManager, type FileOps, type FileTools } from "./FileManager.tsx";
import { Diff } from "./RunsPage.tsx";
import { Alert, Button, Modal, Spinner } from "./pf.tsx";

// Reports, studies, analyses in Markdown, written by people and by the
// assistant, with the files they show; the texts keep a history. A folder
// is a list as the store's; a text is shown as the backend renders it, in a
// frame where nothing runs.
export function DocumentsPage({ path }: { path: string }) {
    if (path && isText(path)) return <DocumentView key={path} path={path} />;
    return <DocumentsFolder directory={path} />;
}

// The skills of the documents that wait for a person, when PATH is among them.
function useWaitingSkills(path: string) {
    return useLoad(() => (skillOf(path) || path === "skills"
        ? call<{ waiting: WaitingSkill[] }>("skill.list").then(data => data.waiting)
        : Promise.resolve([] as WaitingSkill[])), [path]);
}

function getDocument(path: string) {
    save(downloadUrl(path, "doc.get"), basename(path));
}

function DocumentsFolder({ directory }: { directory: string }) {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const list = useLoad(() => call<DocList>("doc.list"));
    const waiting = useWaitingSkills(directory);
    const waits = new Set((waiting.data ?? []).map(skill => skill.name));
    const tools = useRef<FileTools | null>(null);
    const [creating, setCreating] = useState(false);
    const canWrite = can("doc.write");
    const canUpload = can("doc.put");
    const go = (path: string) => cockpit.location.go(documentLocation(path));

    const ops: FileOps = {
        move: async moves => { await call("doc.move", { moves }); },
        copy: async copies => {
            for (const copy of copies) await call("doc.copy", copy);
            return { made: copies.map(copy => copy.to) };
        },
        remove: async paths => { await call("doc.delete", { paths }); },
        mkdir: async path => { await call("doc.mkdir", { path }); },
        upload: async (file, path, replace, onProgress, still) => (still() ? uploadToStore(file, path, { command: "doc.put", replace, onProgress }) : null),
        download: async path => getDocument(path),
    };

    return (
        <>
            <SectionHeader title={t("Documents")}
                help={t("Reports of interventions, studies and analyses, written here or by the assistant, with their images and attached files. Every change to a text is kept with the name of who made it, and an earlier version can be restored. Runs never see them.")}>
                {canUpload && <Button variant="secondary" onClick={() => tools.current?.newFolder()}>{t("New folder")}</Button>}
                {canUpload && <Button variant="secondary" onClick={() => tools.current?.pick(directory, false)}>{t("Upload files")}</Button>}
                {canWrite && <Button variant="primary" onClick={() => setCreating(true)}>{t("New document")}</Button>}
            </SectionHeader>
            {list.data && (
                <Content component="p">
                    {t("{{used}} used of {{limit}}.", { used: formatBytes(list.data.used), limit: formatBytes(list.data.limit) })}
                </Content>
            )}
            <FileManager<DocFile> kind="documents" directory={directory} go={go} list={list} data={list.data} reload={list.reload} refresh={() => { list.reload(); waiting.reload(); }}
                can={{ upload: canUpload, move: can("doc.move"), copy: can("doc.copy"), delete: can("doc.delete") }}
                ops={ops} tools={tools}
                words={{
                    root: t("Documents"), top: t("the top of the documents"), searchAll: t("Search all the documents"), inAll: t("In all the documents"),
                    listLabel: t("Documents"), empty: t("No documents yet"), emptyFolder: t("This folder is empty"),
                    emptyBody: canWrite ? t("Write one, upload files or drop them here, or ask the assistant for a report.") : t("Documents are written by operators and by the assistant."),
                    missing: t("There is no folder {{path}} among the documents.", { path: directory }),
                    hint: t("Drop files or folders from your computer here or onto a folder; drag entries onto a folder, or onto the path above, to move them, holding Ctrl to copy them. Keys: Ctrl+A, Ctrl+X or Ctrl+C and Ctrl+V, Delete, F2, / to search; the menu key or Shift+F10 for an entry's menu."),
                    incomplete: t("There are more documents than can be listed here: only part of them is shown."),
                    clashTitle: t("Names already among the documents"), clashIntro: t("These are already among the documents:"),
                }}
                columns={[
                    { title: t("Size"), sort: "size", cell: entry => (entry.file ? formatBytes(entry.file.size) : "") },
                    {
                        title: t("Kind"),
                        cell: entry => {
                            const skill = skillOf(entry.path);
                            const label = skill && waits.has(skill) && <Label isCompact color="orange">{t("Skill waiting for approval")}</Label>;
                            return entry.file ? <>{label && <>{label} </>}<DocKind file={entry.file} /></> : label;
                        },
                    },
                    { title: t("Updated"), sort: "updated", cell: entry => (entry.file ? formatTime(entry.file.updated_at, i18n.language) : "") },
                ]}
                openFile={path => (isText(path) ? go(path) : getDocument(path))}
                fileActions={entry => (isText(entry.path) ? [{ title: t("Open"), onClick: () => go(entry.path) }] : [])}
                deleteText={paths => paths.length > 1 || !isText(paths[0])
                    ? t("What is deleted can be restored from the history if it is a text; an attachment cannot.")
                    : t("The text can be restored from the history afterwards.")} />
            {canUpload && <AtTerminal text={shellLine(["fleet", "doc", "put", "--file", "FILE", "--path", joinPath(directory, "FILE")])} />}
            {creating && <NewDocumentModal directory={directory} onClose={() => setCreating(false)}
                taken={new Set(list.data?.files.map(file => file.path) ?? [])} />}
        </>
    );
}

function DocKind({ file }: { file: DocFile }) {
    const { t } = useTranslation();
    if (file.text) return <>{t("Text")}</>;
    const by = file.created_by ? ` (${file.created_by})` : "";
    if (file.source) return <span title={file.source + by}>{file.origin === "export" ? t("Export of {{name}}", { name: basename(file.source) }) : t("Attachment of {{name}}", { name: basename(file.source) })}</span>;
    return <>{t("Attachment")}</>;
}

// The name of a new text; it is written when it is first saved.
function NewDocumentModal({ directory, taken, onClose }: { directory: string; taken: Set<string>; onClose: () => void }) {
    const { t } = useTranslation();
    const [name, setName] = useState("");
    const trimmed = name.trim().replace(/^\/+|\/+$/g, "");
    const path = trimmed ? joinPath(directory, isText(trimmed) ? trimmed : `${trimmed}.md`) : "";
    const problem = !trimmed ? null : trimmed.split("/").some(part => !part || part === "." || part === "..") ? t("Not a usable name.")
        : taken.has(path) ? t("There is a document with this name already.") : null;
    return (
        <FormModal title={t("New document")} submitLabel={t("Write it")} variant={ModalVariant.small} onClose={onClose}
            isDisabled={!trimmed || !!problem}
            onSubmit={async () => cockpit.location.go(documentLocation(path), { mode: "edit", new: "1" })}>
            <FormGroup label={t("Name")} isRequired fieldId="document-name">
                <TextInput id="document-name" value={name} onChange={(_e, value) => setName(value)} autoFocus spellCheck={false} />
                <FormHelperText><HelperText><HelperTextItem variant={problem ? "error" : "default"}>
                    {problem ?? (directory ? t("In {{path}}. It ends in .md; a / makes folders within folders.", { path: directory }) : t("It ends in .md; a / makes folders within folders."))}
                </HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
        </FormModal>
    );
}

// The trail from the top of the documents to a text.
// GO leaves for another folder; an editor passes one that asks first.
function DocumentCrumbs({ path, go = target => cockpit.location.go(target) }: { path: string; go?: (target: string[]) => void }) {
    const { t } = useTranslation();
    const parts = path.split("/");
    return (
        <Breadcrumb aria-label={t("Folders")} style={{ marginBottom: "0.5rem" }}>
            <BreadcrumbItem>
                <Button variant="link" isInline onClick={() => go(documentLocation(""))}>{t("Documents")}</Button>
            </BreadcrumbItem>
            {parts.map((part, at) => {
                const here = parts.slice(0, at + 1).join("/");
                const last = at === parts.length - 1;
                return (
                    <BreadcrumbItem key={here} isActive={last}>
                        {last ? part : <Button variant="link" isInline onClick={() => go(documentLocation(here))}>{part}</Button>}
                    </BreadcrumbItem>
                );
            })}
        </Breadcrumb>
    );
}

// What a click on a link of a document does: another document, a run, a
// host, a page of Fleet, or a page outside in a tab of its own.
function follow(href: string, frame: HTMLIFrameElement | null) {
    const target = linkTarget(href);
    if (!target) return;
    if (target.kind === "document") cockpit.location.go(documentLocation(target.path), target.fragment ? { at: target.fragment } : {});
    else if (target.kind === "fragment") frame?.contentDocument?.getElementById(target.id)?.scrollIntoView();
    else if (target.kind === "run") openRun(target.id);
    else if (target.kind === "host") openHost(target.id);
    else if (target.kind === "section") cockpit.location.go(target.id && target.section === "projects" ? [target.section, target.id] : [target.section]);
    else window.open(target.url, "_blank", "noopener,noreferrer");
}

// Whether the page is in the dark theme (index.tsx mirrors Cockpit's on it).
function useDarkTheme(): boolean {
    const root = document.documentElement;
    const [dark, setDark] = useState(() => root.classList.contains("pf-v6-theme-dark"));
    useEffect(() => {
        const observer = new MutationObserver(() => setDark(root.classList.contains("pf-v6-theme-dark")));
        observer.observe(root, { attributes: true, attributeFilter: ["class"] });
        return () => observer.disconnect();
    }, [root]);
    return dark;
}

// A rendered document, in a frame where nothing can run: no scripts, and a
// policy that lets in only the images it carries. Its style is adopted into
// it from here, and its links are followed from here.
function DocumentFrame({ html, title, label, fill, at, frameRef }: {
    html: string;
    title: string;
    label: string;
    // Fills the box it is in and scrolls inside, beside the editor; else as tall as the document.
    fill?: boolean;
    // An id to scroll to once it is shown.
    at?: string;
    frameRef?: React.MutableRefObject<HTMLIFrameElement | null>;
}) {
    const own = useRef<HTMLIFrameElement | null>(null);
    const [height, setHeight] = useState(400);
    const dark = useDarkTheme();

    useEffect(() => {
        // Before the frame has its document there is none: loaded() sets it then.
        own.current?.contentDocument?.documentElement?.classList.toggle("dark", dark);
    }, [dark]);

    function loaded() {
        const frame = own.current;
        const inside = frame?.contentDocument;
        const view = frame?.contentWindow as (Window & typeof globalThis) | null;
        if (!frame || !inside?.documentElement || !view) return;
        const sheet = new view.CSSStyleSheet();
        sheet.replaceSync(DOCUMENT_CSS);
        inside.adoptedStyleSheets = [sheet];
        inside.documentElement.classList.toggle("dark", dark);
        inside.addEventListener("click", event => {
            const link = (event.target as Element | null)?.closest?.("a");
            if (!link) return;
            event.preventDefault();
            follow(link.getAttribute("href") ?? "", frame);
        });
        if (!fill) setHeight(Math.max(200, inside.documentElement.scrollHeight + 4));
        if (at) inside.getElementById(at)?.scrollIntoView();
    }

    return (
        <iframe ref={element => { own.current = element; if (frameRef) frameRef.current = element; }}
            className="fleet-document-frame" title={label} sandbox="allow-same-origin allow-modals"
            srcDoc={documentPage(html, title, false)} onLoad={loaded}
            style={fill ? undefined : { blockSize: `${height}px` }} />
    );
}

function DocumentView({ path }: { path: string }) {
    const { t } = useTranslation();
    const can = useCan();
    const location = useCockpitLocation();
    const options = location.options as Record<string, string | undefined>;
    const editing = options.mode === "edit";
    const fresh = options.new === "1";
    const rendered = useLoad(() => (editing ? Promise.resolve(null) : call<Rendered>("doc.render", { path })), [editing]);
    const frame = useRef<HTMLIFrameElement | null>(null);
    const waiting = useWaitingSkills(path);
    const skill = (waiting.data ?? []).find(one => one.name === skillOf(path));
    const [dialog, setDialog] = useState<"history" | "delete" | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const folder = dirname(path);

    const edit = (on: boolean) => cockpit.location.go(documentLocation(path), on ? { mode: "edit" } : {});

    if (editing) {
        return (
            <DocumentEditor path={path} fresh={fresh} onDone={() => edit(false)}
                onCancel={() => (fresh ? cockpit.location.go(documentLocation(folder)) : edit(false))} />
        );
    }

    async function saveHtml() {
        const data = rendered.data;
        if (!data) return;
        saveBlob(new Blob([documentPage(data.html, data.title || basename(path), true)], { type: "text/html" }), exportName(path, ".html"));
    }

    // The text as written, and as shown for where a paste keeps formatting.
    // The clipboard is written at once, with the text still on its way: a
    // browser lets a page write it only right after a click.
    async function copy() {
        setError(null);
        let unread: unknown = null;
        const text = call<DocText>("doc.read", { path }).then(doc => doc.content, ex => { unread = ex; throw ex; });
        const html = rendered.data?.html;
        try {
            if (html && typeof ClipboardItem !== "undefined") {
                await navigator.clipboard.write([new ClipboardItem({
                    "text/plain": text.then(content => new Blob([content], { type: "text/plain" })),
                    "text/html": new Blob([html], { type: "text/html" }),
                })]);
            } else {
                await navigator.clipboard.writeText(await text);
            }
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch (ex) {
            setError(unread || !(ex instanceof DOMException)
                ? message(unread ?? ex)
                : t("The browser did not let the page copy. Download the text instead."));
        }
    }

    return (
        <>
            <DocumentCrumbs path={path} />
            <Toolbar inset={{ default: "insetNone" }}>
                <ToolbarContent>
                    <ToolbarGroup>
                        {can("doc.write") && <ToolbarItem><Button variant="primary" onClick={() => edit(true)}>{t("Edit")}</Button></ToolbarItem>}
                        <ToolbarItem><Button variant="secondary" onClick={() => setDialog("history")}>{t("History")}</Button></ToolbarItem>
                    </ToolbarGroup>
                    <ToolbarGroup>
                        <ToolbarItem><Button variant="secondary" onClick={copy}>{copied ? t("Copied") : t("Copy")}</Button></ToolbarItem>
                        <ToolbarItem><Button variant="secondary" isDisabled={!rendered.data} onClick={() => frame.current?.contentWindow?.print()}>{t("Print or save as PDF")}</Button></ToolbarItem>
                        <ToolbarItem><Button variant="secondary" onClick={() => getDocument(path)}>{t("Download the text")}</Button></ToolbarItem>
                        <ToolbarItem><Button variant="secondary" isDisabled={!rendered.data} onClick={saveHtml}>{t("Download as a web page")}</Button></ToolbarItem>
                    </ToolbarGroup>
                    {can("doc.delete") && (
                        <ToolbarItem align={{ default: "alignEnd" }}>
                            <Button variant="secondary" isDanger onClick={() => setDialog("delete")}>{t("Delete")}</Button>
                        </ToolbarItem>
                    )}
                </ToolbarContent>
            </Toolbar>
            {error && <Alert variant="danger" isInline title={error} style={{ marginBottom: "1rem" }} />}
            {skill && <SkillWaiting skill={skill} onApproved={waiting.reload} />}
            {rendered.error
                ? <Alert variant="danger" isInline title={rendered.error.message} />
                : !rendered.data
                    ? <Spinner aria-label={t("Loading")} />
                    : (
                        <>
                            {rendered.data.refused.length > 0 && (
                                <Alert variant="info" isInline style={{ marginBottom: "1rem" }}
                                    title={t("images_refused_count", { count: rendered.data.refused.length })}>
                                    {t("A document shows only images among the documents, of at most 4 MB each and 16 MB in all; those from elsewhere are not fetched.")}
                                </Alert>
                            )}
                            {Object.keys(rendered.data.meta).length > 0 && (
                                <Flex spaceItems={{ default: "spaceItemsSm" }} style={{ marginBottom: "0.5rem" }}>
                                    {Object.entries(rendered.data.meta).filter(([key]) => key !== "title").map(([key, value]) => (
                                        <FlexItem key={key}><Label isCompact>{`${key}: ${value}`}</Label></FlexItem>
                                    ))}
                                </Flex>
                            )}
                            <DocumentFrame html={rendered.data.html} title={rendered.data.title || basename(path)} at={options.at}
                                label={t("The document {{name}}", { name: basename(path) })} frameRef={frame} />
                        </>
                    )}
            {dialog === "history" && (
                <DocumentHistory path={path} editable={can("doc.restore")} onClose={() => setDialog(null)}
                    onRestored={() => { setDialog(null); rendered.reload(); waiting.reload(); }} />
            )}
            {dialog === "delete" && (
                <ConfirmDelete name={basename(path)} what={t("The text can be restored from the history afterwards.")}
                    onClose={() => setDialog(null)}
                    onDelete={async () => {
                        setDialog(null);
                        try {
                            await call("doc.delete", { path });
                            cockpit.location.go(documentLocation(folder));
                        } catch (ex) {
                            setError(message(ex));
                        }
                    }} />
            )}
        </>
    );
}

// A skill the assistant wrote or changed last: not among its skills until a
// person approves it, here or by saving it.
function SkillWaiting({ skill, onApproved }: { skill: WaitingSkill; onApproved: () => void }) {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const [showing, setShowing] = useState(false);
    const [approving, setApproving] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);

    async function approve() {
        setApproving(true);
        setProblem(null);
        try {
            await call("skill.approve", { name: skill.name, revision: skill.revision });
            onApproved();
        } catch (ex) {
            setProblem(message(ex));
        } finally {
            setApproving(false);
        }
    }

    return (
        <Alert variant="warning" isInline style={{ marginBottom: "1rem" }}
            title={t("The skill {{name}} waits for approval", { name: skill.name })}
            actionLinks={(
                <>
                    {can("skill.approve") && <Button variant="primary" size="sm" isLoading={approving} isDisabled={approving} onClick={approve}>{t("Approve")}</Button>}
                    {" "}
                    <Button variant="link" size="sm" onClick={() => setShowing(!showing)}>
                        {showing ? t("Hide the changes") : t("Changes since the last approved version")}
                    </Button>
                </>
            )}>
            <Content component="p">
                {t("The assistant changed it last, through {{agent}}, for {{author}}, on {{time}}. It is not among the assistant's skills until an operator or an administrator approves it, or saves it.", {
                    agent: skill.agent, author: skill.author, time: formatTime(skill.time, i18n.language),
                })}
            </Content>
            {problem && <Alert variant="danger" isInline title={problem} />}
            {showing && (skill.approved_revision
                ? <SkillChanges skill={skill} />
                : <Content component="p">{t("No version of it was ever approved: read all of its texts.")}</Content>)}
        </Alert>
    );
}

function SkillChanges({ skill }: { skill: WaitingSkill }) {
    const { t } = useTranslation();
    const diff = useLoad(() => call<{ text: string; cut: boolean }>("doc.diff", { revision: skill.revision, against: skill.approved_revision, path: skill.path }));
    if (diff.error) return <Alert variant="danger" isInline title={diff.error.message} />;
    if (!diff.data) return <Spinner size="md" aria-label={t("Loading")} />;
    return (
        <>
            <Diff text={diff.data.text} />
            {diff.data.cut && <Content component="small">{t("This is only the beginning of the change.")}</Content>}
        </>
    );
}

// The text beside what it will look like, shown again a moment after each change.
function DocumentEditor({ path, fresh, onDone, onCancel }: { path: string; fresh: boolean; onDone: () => void; onCancel: () => void }) {
    const { t } = useTranslation();
    const loaded = useLoad(() => (fresh ? Promise.resolve({ path, content: "", sha256: "", size: 0 }) : call<DocText>("doc.read", { path })));
    const [text, setText] = useState<string | null>(null);
    const [summary, setSummary] = useState("");
    const [preview, setPreview] = useState<Rendered | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    // Where to go once the changes are given up.
    const [leaving, setLeaving] = useState<(() => void) | null>(null);
    const base = loaded.data;
    const current = text ?? base?.content ?? "";
    const dirty = !!base && current !== base.content;
    const leave = (then: () => void) => (dirty ? setLeaving(() => then) : then());

    // Reloading or closing the browser's tab with changes not saved asks first.
    useEffect(() => {
        if (!dirty) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [dirty]);

    // Only the latest text's: a slow answer for an older one is dropped.
    useEffect(() => {
        if (!base) return;
        let latest = true;
        const timer = setTimeout(() => {
            call<Rendered>("doc.render", { path, content: current }).then(rendered => { if (latest) setPreview(rendered); }, () => null);
        }, 400);
        return () => {
            latest = false;
            clearTimeout(timer);
        };
    }, [current, base, path]);

    async function store() {
        if (!base || saving) return;
        setSaving(true);
        setProblem(null);
        try {
            await call("doc.write", { path, content: current, expected: base.sha256, message: summary.trim() });
            onDone();
        } catch (ex) {
            setProblem(message(ex));
            setSaving(false);
        }
    }

    const crumbs = <DocumentCrumbs path={path} go={target => leave(() => cockpit.location.go(target))} />;
    if (loaded.error) return <>{crumbs}<Alert variant="danger" isInline title={loaded.error.message} /></>;
    if (!base) return <>{crumbs}<Spinner aria-label={t("Loading")} /></>;
    return (
        <>
            {crumbs}
            <Toolbar inset={{ default: "insetNone" }}>
                <ToolbarContent>
                    <ToolbarItem><Button variant="primary" isDisabled={saving || (!dirty && !fresh)} isLoading={saving} onClick={store}>{t("Save")}</Button></ToolbarItem>
                    <ToolbarItem><Button variant="link" onClick={() => leave(onCancel)}>{t("Cancel")}</Button></ToolbarItem>
                    <ToolbarItem style={{ flex: "1 1 20rem" }}>
                        <TextInput aria-label={t("What changed")} placeholder={t("What changed (optional, for the history)")} value={summary}
                            onChange={(_e, value) => setSummary(value)} maxLength={80} />
                    </ToolbarItem>
                </ToolbarContent>
            </Toolbar>
            {problem && <Alert variant="danger" isInline title={problem} style={{ marginBottom: "1rem" }} />}
            <div className="fleet-document-edit">
                <CodeEditor className="fleet-editor" label={t("The text of {{name}}", { name: basename(path) })} path={path} value={current}
                    onChange={setText} onSave={store} placeholder={t("# Title\n\nWrite in Markdown.")} />
                {preview
                    ? <DocumentFrame html={preview.html} title={preview.title} fill label={t("Preview")} />
                    : <div className="fleet-document-frame"><Spinner size="md" aria-label={t("Loading")} /></div>}
            </div>
            <Content component="small">{t("Ctrl+S saves. Raw HTML is shown as text; images come from the documents only.")}</Content>
            {leaving && (
                <FormModal title={t("Discard the changes?")} submitLabel={t("Discard")} isDanger variant={ModalVariant.small}
                    onClose={() => setLeaving(null)} onSubmit={async () => { setLeaving(null); leaving(); }}>
                    <Content component="p">{t("What was written since the last save is lost.")}</Content>
                </FormModal>
            )}
        </>
    );
}

function CommitEntry({ path, commit, onRestore }: { path: string; commit: DocCommit; onRestore?: (commit: DocCommit) => void }) {
    const { t, i18n } = useTranslation();
    const [open, setOpen] = useState(false);
    // Moved or renamed since: its own name at that time.
    const named = commit.paths.length === 1 ? commit.paths[0] : path;
    return (
        <ExpandableSection isExpanded={open} onToggle={(_event, expanded) => setOpen(expanded)}
            toggleContent={(
                <>
                    {commit.subject}
                    <Content component="small" style={{ display: "block" }}>
                        {commit.agent ? t("{{author}} through the assistant, {{agent}}", { author: commit.author, agent: commit.agent }) : commit.author}
                        {" · "}{formatTime(commit.time, i18n.language)} · <code>{commit.revision.slice(0, 10)}</code>
                    </Content>
                </>
            )}>
            {onRestore && (
                <Button variant="secondary" size="sm" style={{ marginBlockEnd: "0.5rem" }} onClick={() => onRestore({ ...commit, paths: [named] })}>
                    {t("Put it back as it was after this change")}
                </Button>
            )}
            {open && <CommitDiff path={path} revision={commit.revision} />}
        </ExpandableSection>
    );
}

function CommitDiff({ path, revision }: { path: string; revision: string }) {
    const { t } = useTranslation();
    const diff = useLoad(() => call<{ text: string; cut: boolean }>("doc.diff", { revision }));
    if (diff.error) return <Alert variant="danger" isInline title={diff.error.message} />;
    if (!diff.data) return <Spinner size="md" aria-label={t("Loading")} />;
    return (
        <>
            {diff.data.text ? <Diff text={diff.data.text} /> : <Content component="p">{t("Nothing changed in {{path}}.", { path })}</Content>}
            {diff.data.cut && <Content component="small">{t("This is only the beginning of the change.")}</Content>}
        </>
    );
}

function DocumentHistory({ path, editable, onRestored, onClose }: {
    path: string;
    editable: boolean;
    onRestored: () => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const history = useLoad(() => call<{ commits: DocCommit[] }>("doc.history", { path }));
    const [problem, setProblem] = useState<string | null>(null);
    const restore = async (commit: DocCommit) => {
        setProblem(null);
        try {
            await call("doc.restore", { path: commit.paths[0], revision: commit.revision, ...(commit.paths[0] !== path ? { to: path } : {}) });
            onRestored();
        } catch (ex) {
            setProblem(message(ex));
        }
    };
    return (
        <Modal variant={ModalVariant.large} isOpen onClose={onClose}>
            <ModalHeader title={t("Changes to {{path}}", { path })} />
            <ModalBody>
                {problem && <Alert variant="danger" isInline title={problem} style={{ marginBottom: "1rem" }} />}
                <ListState loaded={history} isEmpty={data => data.commits.length === 0}
                    emptyTitle={t("No changes yet")}
                    emptyBody={t("Every change saved here is recorded with its author.")}>
                    {data => data.commits.map((commit, index) => (
                        <CommitEntry key={commit.revision} path={path} commit={commit}
                            onRestore={editable && index > 0 && !commit.approves ? restore : undefined} />
                    ))}
                </ListState>
            </ModalBody>
        </Modal>
    );
}
