import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
    Checkbox,
    Content,
    DescriptionList,
    DescriptionListDescription,
    DescriptionListGroup,
    DescriptionListTerm,
    EmptyState,
    EmptyStateBody,
    ExpandableSection,
    Flex,
    FlexItem,
    FormSelect,
    FormSelectOption,
    Label,
    ModalBody,
    ModalFooter,
    ModalHeader,
    MenuToggle,
    ModalVariant,
    Select,
    SelectList,
    SelectOption,
    Switch,
    TextArea,
    TextInput,
    Tooltip,
} from "@patternfly/react-core";
import { PaperPlaneIcon, PaperclipIcon, StopIcon } from "@patternfly/react-icons";
import cockpit from "cockpit";
import { NOTICE_MARK, type Item, type ToolItem, type ToolStatus } from "../lib/acp.ts";
import { chat } from "../lib/chat-agent.ts";
import type { Ask, ChatState } from "../lib/chat.ts";
import { documentLocation, writtenDocument } from "../lib/documents.ts";
import { call } from "../lib/fleet.ts";
import { formatTime } from "../lib/format.ts";
import { useFollowEnd, useLoad, usePolling, useSettled } from "../lib/hooks.ts";
import { OBJECT_ID, namesObjects, objectIds, type ObjectName } from "../lib/objects.ts";
import { useCan, useSession } from "../lib/session.tsx";
import type { ChatAgentInfo, ChatGuide, ChatInfo } from "../lib/types.ts";
import { FormModal, SectionHeader, TerminalCommand as Command, openRun, useObjectKinds } from "./common.tsx";
import { StatusLabel } from "./StatusLabel.tsx";
import { AttachedList, MessageAttachments, dropToAttach, pasteToAttach, useAttaching, type Attaching } from "./Attachments.tsx";
import { PendingDrafts } from "./Drafts.tsx";
import { RunPanelToggle, WithRunPanel, useRunPanel, type RunPanel } from "./ChatRunPanel.tsx";
import { ChatApprovals } from "./ApprovalsPage.tsx";
import { Alert, Button, KebabMenu, Modal, Spinner } from "./pf.tsx";

// The profiles beyond assisted, whose risks are told (profiles.RISKY).
const RISKY = ["diagnostic", "administrator"];

// What each profile of the assistant is called, and what it may do.
function useProfiles() {
    const { t } = useTranslation();
    const names: Record<string, string> = {
        observer: t("Observer"),
        assisted: t("Assisted"),
        diagnostic: t("Diagnostic"),
        administrator: t("Administrator"),
    };
    const what: Record<string, string> = {
        observer: t("It reads what you may read, and launches and changes nothing: it asks you nothing."),
        assisted: t("It reads, launches the job templates, workflows, schedules and checks that are defined, and cancels runs. It asks you before each of these."),
        diagnostic: t("As assisted, and it runs ad-hoc commands of modules that only read, without become, without asking you. It asks you before launches, and before each scan of a subnet, which only administrators may ask for."),
        administrator: t("Whatever your role allows: ad-hoc commands, changes to templates, inventories and the rest, files. It asks you before every change; files it writes go to a draft that you review before any run uses them."),
    };
    const risks: Record<string, string[]> = {
        diagnostic: [
            t("Ad-hoc commands run on the managed nodes without a question. They only read, but what they read (facts, services, packages) goes to the provider of the model."),
            t("With your confirmation it scans the subnets Fleet allows: what it finds (addresses, names, MAC addresses, open ports) goes to the provider of the model."),
        ],
        administrator: [
            t("It may change templates, inventories, schedules and the rest, and run any ad-hoc command your role allows, once you confirm. A change you confirm is made in your name: read each question."),
        ],
    };
    const steering = t("The output of runs and commands is written by the managed nodes. Whoever controls a node can write there text meant to steer the assistant, and in this profile it can do more with it.");
    return {
        name: (profile: string) => names[profile] ?? profile,
        what: (profile: string) => what[profile] ?? "",
        risks: (profile: string) => [...(risks[profile] ?? []), steering],
    };
}

// The risks of letting the assistant act without asking (chat.unattended),
// in the mode of its profile: autonomous in assisted, unattended in administrator.
function useUnattendedRisks(info: ChatInfo, mode: string): string[] {
    const { t } = useTranslation();
    const web = !info.web || info.web === "off" ? []
        : [t("It may use the web: it searches without asking, so what it searches for may carry out of the controller what it read here, and what it reads there can steer it.")];
    if (mode === "autonomous") {
        const held = t("It launches what is defined and changes the documents without asking you. Fleet holds it instead: at most the runs you choose for each conversation ({{runs}} unless you change them) and those you allow later, nothing on an inventory in maintenance, no schedule turned on, and it never silences a problem.", { runs: info.autonomous_runs });
        return [
            info.autonomous_dry_run ? `${held} ${t("Its runs are dry runs only, and it launches no workflow and no schedule.")}` : held,
            t("Nobody confirms its launches: a playbook it launches runs on the nodes as soon as it asks for it."),
            t("Only the limits of Fleet hold it, not your judgement: within them it may launch what you would not have."),
            t("The output of runs and commands is written by the managed nodes. Whoever controls a node can write there text meant to steer the assistant, and without questions it can do more with it."),
            ...web,
        ];
    }
    return [
        t("Nothing it does is asked about, but deleting: it runs ad-hoc commands on the nodes, become included, and changes templates, inventories, schedules and the rest, as soon as it decides to."),
        t("A change it makes is made in your name, and nobody reads it before: what the nodes write in the output of runs can steer it into changes you would have refused."),
        t("What still holds it: your role, its profile, the drafts for the files it writes, the approvals of templates, and Stop everything, which cancels its runs."),
        ...web,
    ];
}

// Turning the questions off, said before the first time, and accepted once;
// in assisted with the runs it may launch in each conversation.
function UnattendedModal({ info, mode, onClose, onAccepted }: { info: ChatInfo; mode: string; onClose: () => void; onAccepted: () => void }) {
    const { t } = useTranslation();
    const session = useSession();
    const risks = useUnattendedRisks(info, mode);
    const toAccept = info.to_accept.includes(mode);
    const [accepted, setAccepted] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [working, setWorking] = useState(false);
    const [runs, setRuns] = useState(String(info.autonomous_runs));
    const choosing = mode === "autonomous" && session.commands.includes("chat.limit_runs");

    async function turnOn() {
        setProblem(null);
        setWorking(true);
        try {
            if (toAccept) {
                await call("chat.accept", { profile: mode });
                onAccepted();
            }
            await chat.unattend(true, choosing ? chosenRuns(runs, info) : 0);
        } catch (ex) {
            setProblem(ex instanceof Error ? ex.message : String(ex));
            setWorking(false);
            return;
        }
        onClose();
    }

    return (
        <Modal variant={ModalVariant.medium} isOpen onClose={onClose}>
            <ModalHeader title={t("Act without asking?")} titleIconVariant="warning"
                description={t("For the conversations of this session, until you turn it off or change the profile.")} />
            <ModalBody>
                {problem && <Alert variant="danger" isInline title={problem} style={{ marginBlockEnd: "1rem" }} />}
                <Content component="ul">
                    {risks.map(risk => <Content component="li" key={risk}>{risk}</Content>)}
                </Content>
                {choosing && (
                    <div style={{ marginBlockEnd: "1rem" }}>
                        <Content component="p">{t("Runs without asking, in each conversation")}</Content>
                        <RunsInput info={info} value={runs} onChange={setRuns} />
                    </div>
                )}
                {toAccept && (
                    <Checkbox id="chat-unattended-accept" isChecked={accepted} onChange={(_event, checked) => setAccepted(checked)}
                        label={t("I understand what it may do and these risks. This is asked once, and recorded in the audit trail.")} />
                )}
            </ModalBody>
            <ModalFooter>
                <Button variant="danger" isDisabled={(toAccept && !accepted) || working || (choosing && validRuns(runs) === null)} isLoading={working} onClick={turnOn}>{t("Act without asking")}</Button>
                <Button variant="link" onClick={onClose}>{t("Cancel")}</Button>
            </ModalFooter>
        </Modal>
    );
}

// The questions turned off or on again, in the message box beside the profile.
function UnattendedSwitch({ state, info, onAccepted }: { state: ChatState; info: ChatInfo; onAccepted: () => void }) {
    const { t } = useTranslation();
    const session = useSession();
    const [asking, setAsking] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    if (!info.unattended.includes(state.profile) || !session.commands.includes("chat.unattended")) return null;

    async function change(on: boolean) {
        setProblem(null);
        if (on) {
            setAsking(true);
            return;
        }
        try {
            await chat.unattend(false);
        } catch (ex) {
            setProblem(ex instanceof Error ? ex.message : String(ex));
        }
    }

    return (
        <FlexItem>
            <Switch id="chat-unattended" label={t("Without questions")} isChecked={state.unattended}
                onChange={(_event, on) => change(on)} />
            {problem && <Alert variant="danger" isInline isPlain title={problem} />}
            {asking && <UnattendedModal info={info} mode={info.modes[state.profile] ?? ""} onClose={() => setAsking(false)} onAccepted={onAccepted} />}
        </FlexItem>
    );
}

// The runs an agent acting without asking in assisted may launch in each
// conversation, as typed: a whole number from 1 to 1000, or null.
function validRuns(text: string): number | null {
    const runs = Number(text);
    return /^\d+$/.test(text.trim()) && runs >= 1 && runs <= 1000 ? runs : null;
}

// What the session is started with: 0 when it is config.toml's, which the
// backend applies by itself.
function chosenRuns(text: string, info: ChatInfo): number {
    const runs = validRuns(text);
    return runs === null || runs === info.autonomous_runs ? 0 : runs;
}

// The choice of those runs, when the questions are turned off in assisted.
function RunsInput({ info, value, onChange }: { info: ChatInfo; value: string; onChange: (value: string) => void }) {
    const { t } = useTranslation();
    const valid = validRuns(value) !== null;
    return (
        <>
            <div style={{ maxInlineSize: "8rem" }}>
                <TextInput type="number" min={1} max={1000} value={value} onChange={(_event, text) => onChange(text)}
                    validated={valid ? "default" : "error"} aria-label={t("Runs without asking, in each conversation")} />
            </div>
            <Content component="small" style={{ display: "block", marginBlockStart: "0.25rem" }}>
                {valid
                    ? t("This controller sets {{runs}}. When they are spent you can allow more, from the conversation.", { runs: info.autonomous_runs })
                    : t("A whole number from 1 to 1000.")}
            </Content>
        </>
    );
}

// What a class of tools lets the assistant do, as said in a question.
function useClasses() {
    const { t } = useTranslation();
    const names: Record<string, string> = {
        read: t("reading"),
        run: t("launches and cancellations"),
        adhoc: t("ad-hoc commands"),
        "adhoc-diagnostic": t("ad-hoc commands that only read"),
        scan: t("scans of a subnet"),
        config: t("changes to what is defined"),
        code: t("files of projects and inventories"),
        doc: t("changes to the documents"),
    };
    return (kind: string) => names[kind] ?? kind;
}

function shown(value: unknown): string {
    return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function ToolCall({ item }: { item: ToolItem }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const written = writtenDocument(item);
    const status: Record<ToolStatus, React.ReactNode> = {
        pending: <Label isCompact color="grey">{t("Waiting")}</Label>,
        in_progress: <Label isCompact color="blue" icon={<Spinner size="sm" aria-hidden />}>{t("Running")}</Label>,
        completed: <StatusLabel tone="good">{t("Done")}</StatusLabel>,
        failed: <StatusLabel tone="bad">{t("Failed")}</StatusLabel>,
        interrupted: <Label isCompact color="grey">{t("Interrupted")}</Label>,
    };
    return (
        <div className="fleet-chat-tool">
            <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                <FlexItem>{status[item.status]}</FlexItem>
                {written && (
                    <FlexItem>
                        <Button variant="link" isInline title={written} onClick={() => cockpit.location.go(documentLocation(written))}>
                            {t("Open {{name}}", { name: written.split("/").pop() })}
                        </Button>
                    </FlexItem>
                )}
                <FlexItem>
                    <ExpandableSection toggleText={item.tool || item.title || t("Tool")} isExpanded={open}
                        onToggle={(_event, expanded) => setOpen(expanded)} isIndented>
                        {item.input !== null && <pre className="fleet-log">{shown(item.input)}</pre>}
                        {item.output && <pre className="fleet-log">{item.output}</pre>}
                    </ExpandableSection>
                </FlexItem>
            </Flex>
        </div>
    );
}

// The drafts that wait, asked for again after each answer: the assistant may
// have written one. Not while it answers, nor while an earlier conversation
// is replayed, which adds its items one at a time.
export function ChatDrafts({ state }: { state: ChatState }) {
    const stamp = useSettled(`${state.sessionId}:${state.items.length}`, !state.busy && !state.loading && !state.changing);
    return <PendingDrafts stamp={stamp} />;
}

function Conversation({ items, busy, children }: { items: Item[]; busy: boolean; children?: React.ReactNode }) {
    const { t } = useTranslation();
    // The box scrolls, not the page: the message box below must stay in sight.
    const { box, follow, scrolled, restart } = useFollowEnd<HTMLDivElement>();
    useLayoutEffect(() => {
        // Another conversation begins at its end, wherever the last was left.
        if (items.length === 0) restart();
        follow();
    }, [items, busy]);
    const profiles = useProfiles();
    const who: Record<string, string> = { user: t("You"), notice: "Fleet", agent: t("Assistant"), thought: t("Assistant, thinking") };
    return (
        <div ref={box} className="fleet-chat-log" role="log" aria-label={t("Conversation")} onScroll={scrolled} onLoadCapture={follow}>
            {items.length === 0 && children}
            {items.map((item, index) => {
                if (item.kind === "tool") return <ToolCall key={`tool-${item.id}`} item={item} />;
                if (item.kind === "error") return <Alert key={index} variant="danger" isInline isPlain title={item.text} />;
                if (item.kind === "interrupted") {
                    return (
                        <div key={index} className="fleet-chat-message fleet-chat-notice">
                            {t("Here the assistant was interrupted: the page closed or reloaded, its answer stopped, or a question refused.")}
                        </div>
                    );
                }
                if (item.kind === "profile") {
                    return <Alert key={index} variant="info" isInline isPlain title={t("The conversation goes on in the profile {{profile}}.", { profile: profiles.name(item.profile) })} />;
                }
                return (
                    <div key={index} className={`fleet-chat-message fleet-chat-${item.kind}`}>
                        <div className="fleet-chat-who">{who[item.kind]}</div>
                        {item.kind === "notice" && item.text.startsWith(NOTICE_MARK) ? item.text.slice(NOTICE_MARK.length) : item.text}
                        {item.attachments && <MessageAttachments attachments={item.attachments} />}
                    </div>
                );
            })}
            {busy && <Spinner size="md" aria-label={t("The assistant is answering")} />}
        </div>
    );
}

// How long the buttons of a question wait before they can be pressed.
const ASK_PAUSE = 600;

// What an identifier in a question names, from object.names: null until it
// is known, or when it cannot be asked.
function useObjectNames(ask: Ask): Record<string, ObjectName> | null {
    const can = useCan();
    const [names, setNames] = useState<Record<string, ObjectName> | null>(null);
    useEffect(() => {
        setNames(null);
        const ids = objectIds(ask.input);
        if (ids.length === 0 || !can("object.names")) return;
        let live = true;
        call<{ names: Record<string, ObjectName> }>("object.names", { ids })
            .then(found => { if (live) setNames(found.names); })
            .catch(() => undefined);
        return () => { live = false; };
    }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
    return names;
}

// An identifier of a question, with the kind and name of what it names; or
// said to name nothing, once object.names has answered without it.
function ObjectValue({ id, names }: { id: string; names: Record<string, ObjectName> | null }) {
    const { t } = useTranslation();
    const kinds = useObjectKinds();
    const found = names?.[id];
    if (found) {
        return (
            <span>
                <Label isCompact>{kinds[found.kind] ?? found.kind}</Label>{" "}
                <strong>{found.name || id}</strong>{" "}
                <code className="fleet-chat-value">{id}</code>
            </span>
        );
    }
    return (
        <span>
            <code className="fleet-chat-value">{id}</code>
            {names && OBJECT_ID.test(id) && <>{" "}<Label isCompact color="orange">{t("Nothing in Fleet has this identifier")}</Label></>}
        </span>
    );
}

// The value of a field of a question: what its identifiers name, or the value as it is.
function FieldValue({ field, value, names }: { field: string; value: unknown; names: Record<string, ObjectName> | null }) {
    const ids = Array.isArray(value) ? value : [value];
    if (namesObjects(field) && ids.length > 0 && ids.every(one => typeof one === "string" && OBJECT_ID.test(one))) {
        return <>{(ids as string[]).map(id => <div key={id}><ObjectValue id={id} names={names} /></div>)}</>;
    }
    return <code className="fleet-chat-value">{shown(value)}</code>;
}

// A call that changes something, said in words before it is made.
export function AskModal({ ask, profile }: { ask: Ask; profile: string }) {
    const { t } = useTranslation();
    const profiles = useProfiles();
    const kind = useClasses();
    const fields = ask.input && typeof ask.input === "object" && !Array.isArray(ask.input)
        ? Object.entries(ask.input as Record<string, unknown>)
        : [];
    const explained = ask.tool?.inputSchema.properties ?? {};
    const names = useObjectNames(ask);
    // Another question takes the place of one just answered, under the same
    // buttons: a second click, or one landing as it changes, must not allow
    // it unread.
    const [ready, setReady] = useState(false);
    useEffect(() => {
        setReady(false);
        const timer = window.setTimeout(() => setReady(true), ASK_PAUSE);
        return () => window.clearTimeout(timer);
    }, [ask]);
    return (
        <Modal variant={ModalVariant.medium} isOpen onClose={() => chat.answer("refuse")}>
            <ModalHeader title={t("Allow this action?")} titleIconVariant="warning"
                description={ask.tool
                    ? t("Profile {{profile}} · {{kind}}", { profile: profiles.name(profile), kind: kind(ask.tool.class) })
                    : t("Profile {{profile}}", { profile: profiles.name(profile) })} />
            <ModalBody>
                {ask.web && (
                    <Alert variant="warning" isInline
                        title={ask.web.kind === "search" ? t("The assistant asks to search the web") : t("The assistant asks to open a page of {{site}}", { site: ask.web.site })}>
                        {ask.web.kind === "search"
                            ? t("What it searches for leaves the controller: read it before allowing it.")
                            : t("The address leaves the controller, and whoever writes the page may try to steer the assistant: read the address before allowing it.")}
                    </Alert>
                )}
                {ask.tool && <Content component="p">{ask.tool.description}</Content>}
                {!ask.tool && !ask.web && (
                    <Alert variant="warning" isInline title={t("The assistant asks to use something that is not one of your tools in Fleet: {{name}}", { name: ask.title })} />
                )}
                {fields.length > 0 && (
                    <DescriptionList isHorizontal isCompact style={{ marginBlockStart: "1rem" }}>
                        {fields.map(([name, value]) => (
                            <DescriptionListGroup key={name}>
                                <DescriptionListTerm>{name}</DescriptionListTerm>
                                <DescriptionListDescription>
                                    <FieldValue field={name} value={value} names={names} />
                                    {explained[name]?.description && <Content component="small">{explained[name].description}</Content>}
                                </DescriptionListDescription>
                            </DescriptionListGroup>
                        ))}
                    </DescriptionList>
                )}
                {fields.length === 0 && ask.input !== null && <pre className="fleet-log">{shown(ask.input)}</pre>}
            </ModalBody>
            <ModalFooter>
                <Button variant="primary" isDisabled={!ready} onClick={() => chat.answer("once")}>{t("Allow once")}</Button>
                {ask.always && ask.tool && (
                    <Button variant="secondary" isDisabled={!ready} onClick={() => chat.answer("always")}>
                        {t("Always allow {{kind}} in this conversation", { kind: kind(ask.tool.class) })}
                    </Button>
                )}
                {ask.always && ask.web && (
                    <Button variant="secondary" isDisabled={!ready} onClick={() => chat.answer("always")}>
                        {ask.web.kind === "search" ? t("Always allow searches in this conversation") : t("Always allow {{site}} in this conversation", { site: ask.web.site })}
                    </Button>
                )}
                <Button variant="link" onClick={() => chat.answer("refuse")}>{t("Refuse")}</Button>
            </ModalFooter>
        </Modal>
    );
}

// The risks of a profile, before its first session, and the box that accepts them.
function Risks({ profile, accepted, onAccepted }: { profile: string; accepted: boolean; onAccepted: (accepted: boolean) => void }) {
    const { t } = useTranslation();
    const profiles = useProfiles();
    return (
        <Alert variant="warning" isInline title={t("Before the first session as {{profile}}", { profile: profiles.name(profile) })} style={{ marginBlockEnd: "1rem" }}>
            <Content component="ul">
                {profiles.risks(profile).map(risk => <Content component="li" key={risk}>{risk}</Content>)}
            </Content>
            <Checkbox id="chat-accept" isChecked={accepted} onChange={(_event, checked) => onAccepted(checked)}
                label={t("I understand what it may do and these risks. This is asked once, and recorded in the audit trail.")} />
        </Alert>
    );
}

// Another profile for the session, the conversation going on in it.
function ChangeProfile({ info, state, chosen, onClose, onAccepted }: { info: ChatInfo; state: ChatState; chosen: string; onClose: () => void; onAccepted: () => void }) {
    const { t } = useTranslation();
    const profiles = useProfiles();
    const others = info.profiles.filter(one => one !== state.profile);
    const [profile, setProfile] = useState(others.includes(chosen) ? chosen : others[0] ?? "");
    const [accepted, setAccepted] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [changing, setChanging] = useState(false);
    const toAccept = info.to_accept.includes(profile);

    async function change() {
        setProblem(null);
        if (toAccept) {
            setChanging(true);
            try {
                await call("chat.accept", { profile });
            } catch (ex) {
                setProblem(ex instanceof Error ? ex.message : String(ex));
                setChanging(false);
                return;
            }
            onAccepted();
        }
        chat.changeProfile(profile);
        onClose();
    }

    return (
        <Modal variant={ModalVariant.medium} isOpen onClose={onClose}>
            <ModalHeader title={t("Change the profile")}
                description={t("Now {{profile}}. The assistant is started again in the profile you choose, and the conversation goes on.", { profile: profiles.name(state.profile) })} />
            <ModalBody>
                {problem && <Alert variant="danger" isInline title={problem} style={{ marginBlockEnd: "1rem" }} />}
                <FormSelect value={profile} aria-label={t("Profile")} style={{ marginBlockEnd: "0.5rem" }}
                    onChange={(_event, value) => { setProfile(value); setAccepted(false); }}>
                    {others.map(one => <FormSelectOption key={one} value={one} label={profiles.name(one)} />)}
                </FormSelect>
                <Content component="p" style={{ marginBlockEnd: "1rem" }}>{profiles.what(profile)}</Content>
                {toAccept && <Risks profile={profile} accepted={accepted} onAccepted={setAccepted} />}
                {RISKY.includes(profile) && (
                    <Alert variant="warning" isInline isPlain title={t("What has been said so far goes on with it: the output of runs and commands read in this conversation, written by the nodes, included.")} />
                )}
                <Content component="small">{t("What you allowed always in this conversation is asked again.")}</Content>
            </ModalBody>
            <ModalFooter>
                <Button variant="primary" isDisabled={!profile || (toAccept && !accepted) || changing} isLoading={changing} onClick={change}>{t("Change the profile")}</Button>
                <Button variant="link" onClick={onClose}>{t("Cancel")}</Button>
            </ModalFooter>
        </Modal>
    );
}

// What happens when the chat is started, said before it is.
function Start({ info, state, onAccepted }: { info: ChatInfo; state: ChatState; onAccepted: () => void }) {
    const { t } = useTranslation();
    const profiles = useProfiles();
    const [name, setName] = useState(state.agent || info.agents[0].name);
    // The backend offers a profile only to a role it does more for.
    const suggested = info.profiles.includes(state.suggested) ? state.suggested : "";
    // A profile suggested with a prepared message comes first, then that of the last session.
    const [profile, setProfile] = useState(suggested
        || (info.profiles.includes(state.profile) ? state.profile : info.default_profile));
    const [accepted, setAccepted] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [starting, setStarting] = useState(false);
    const full = info.open_sessions >= info.max_sessions;
    const agent = info.agents.find(one => one.name === name) ?? info.agents[0];
    const toAccept = info.to_accept.includes(profile);

    async function start() {
        setProblem(null);
        if (toAccept) {
            setStarting(true);
            try {
                await call("chat.accept", { profile });
            } catch (ex) {
                setProblem(ex instanceof Error ? ex.message : String(ex));
                setStarting(false);
                return;
            }
            setStarting(false);
            onAccepted();
        }
        chat.start(agent.name, profile);
    }

    return (
        <>
            {state.error && <Alert variant="danger" isInline title={t("The assistant ended")} style={{ marginBlockEnd: "1rem" }}><pre>{state.error}</pre></Alert>}
            {problem && <Alert variant="danger" isInline title={problem} style={{ marginBlockEnd: "1rem" }} />}
            {state.draft && (
                <Alert variant="info" isInline title={t("A message is ready for the assistant")} style={{ marginBlockEnd: "1rem" }}>
                    {t("It will be in the message box once the assistant has started, for you to edit and send.")}
                    {suggested && <> {t("The profile {{profile}} is suggested for it; you may choose another.", { profile: profiles.name(state.suggested) })}</>}
                </Alert>
            )}
            <Content component="p">{t("An assistant that works on this controller through Fleet, within what you may do and what its profile allows.")}</Content>
            <Content component="ul">
                <Content component="li">{t("What you write or attach, and what Fleet answers to the assistant (inventories, job templates, the outcome of runs and, when asked, their output), is sent to the provider of the model.")}</Content>
                <Content component="li">{t("It acts with your role, and never above the one set for agents on this controller: {{role}}.", { role: info.max_role })}</Content>
                <Content component="li">{t("It runs while this page is open: closing or reloading the page ends it. The conversation is kept, and can be continued later.")}</Content>
            </Content>
            <DescriptionList isHorizontal isCompact style={{ marginBlockEnd: "1rem" }}>
                <DescriptionListGroup>
                    <DescriptionListTerm>{t("Profile")}</DescriptionListTerm>
                    <DescriptionListDescription>
                        {info.profiles.length > 1
                            ? (
                                <div style={{ maxInlineSize: "20rem" }}>
                                    <FormSelect value={profile} aria-label={t("Profile")}
                                        onChange={(_event, value) => { setProfile(value); setAccepted(false); }}>
                                        {info.profiles.map(one => <FormSelectOption key={one} value={one} label={profiles.name(one)} />)}
                                    </FormSelect>
                                </div>
                            )
                            : profiles.name(profile)}
                        <Content component="p" style={{ marginBlockStart: "0.5rem" }}>{profiles.what(profile)}</Content>
                    </DescriptionListDescription>
                </DescriptionListGroup>
            </DescriptionList>
            {toAccept && <Risks profile={profile} accepted={accepted} onAccepted={setAccepted} />}
            {full && <Alert variant="info" isInline title={t("{{open}} sessions of the assistant are open on this controller, the most it allows.", { open: info.open_sessions })} style={{ marginBlockEnd: "1rem" }} />}
            {!agent.installed && (
                <Alert variant="warning" isInline title={t("{{agent}} is not installed on this machine", { agent: agent.label })} style={{ marginBlockEnd: "1rem" }}>
                    {agent.setup
                        ? (
                            <>
                                <Content component="p">{t("An administrator of this machine installs it once, for all users, from a terminal:")}</Content>
                                <Command text={agent.setup} here />
                            </>
                        )
                        : <Content component="p">{t("An administrator of this machine has to install it, or correct its command in /etc/cockpit-fleet/config.toml.")}</Content>}
                </Alert>
            )}
            <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                {info.agents.length > 1 && (
                    <FlexItem>
                        <FormSelect value={name} onChange={(_event, value) => setName(value)} aria-label={t("Assistant")}>
                            {info.agents.map(agent => <FormSelectOption key={agent.name} value={agent.name} label={agent.label} />)}
                        </FormSelect>
                    </FlexItem>
                )}
                <Button variant="primary" isDisabled={!agent.installed || (toAccept && !accepted) || starting} isLoading={starting}
                    onClick={start}>{t("Start the assistant")}</Button>
            </Flex>
        </>
    );
}

// What the agent was told before the first message, layer by layer, from
// the menu of the header: it would take the conversation's room.
function Instructions({ state, onClose }: { state: ChatState; onClose: () => void }) {
    const { t } = useTranslation();
    const from = (layer: { layer: string; source: string }) => {
        if (layer.layer === "base") return t("From Fleet");
        if (layer.layer === "profile") return t("From Fleet, for the profile");
        if (layer.layer === "web") return t("From Fleet, for the web");
        if (layer.layer === "controller") return t("From this controller ({{source}})", { source: layer.source });
        if (layer.layer === "skills") return t("Skills of the projects, their collections, this controller and the documents");
        return layer.source;
    };
    return (
        <Modal variant={ModalVariant.large} isOpen onClose={onClose}>
            <ModalHeader title={t("Instructions the assistant was given")}
                description={t("They guide it; they do not hold it: what it may do is decided by Fleet, by your role and the profile.")} />
            <ModalBody>
                <DescriptionList isCompact>
                    {state.layers.map(layer => (
                        <DescriptionListGroup key={layer.layer}>
                            <DescriptionListTerm>{from(layer)}</DescriptionListTerm>
                            <DescriptionListDescription><pre className="fleet-chat-instructions">{layer.text}</pre></DescriptionListDescription>
                        </DescriptionListGroup>
                    ))}
                </DescriptionList>
            </ModalBody>
            <ModalFooter>
                <Button variant="primary" onClick={onClose}>{t("Close")}</Button>
            </ModalFooter>
        </Modal>
    );
}

// The profile of the session, in the message box as an agent's mode is:
// choosing another asks, as before, in ChangeProfile.
function ProfileMenu({ state, info, disabled, onChoose }: { state: ChatState; info: ChatInfo; disabled: boolean; onChoose: (profile: string) => void }) {
    const { t } = useTranslation();
    const profiles = useProfiles();
    const [open, setOpen] = useState(false);
    const label = (
        <Label isCompact color={state.unattended || state.profile === "administrator" ? "orange" : "blue"}>
            {t("Profile {{profile}}", { profile: profiles.name(state.profile) })}
        </Label>
    );
    if (info.profiles.length < 2) return <FlexItem>{label}</FlexItem>;
    return (
        <FlexItem>
            <Select isOpen={open} onOpenChange={setOpen} selected={state.profile} popperProps={{ direction: "up", maxWidth: "min(36rem, 90vw)" }}
                onSelect={(_event, value) => {
                    setOpen(false);
                    if (typeof value === "string" && value !== state.profile) onChoose(value);
                }}
                toggle={toggleRef => (
                    <MenuToggle ref={toggleRef} variant="plainText" size="sm" isDisabled={disabled} isExpanded={open}
                        onClick={() => setOpen(!open)}>{label}</MenuToggle>
                )}>
                <SelectList aria-label={t("Profile")}>
                    {info.profiles.map(one => (
                        <SelectOption key={one} value={one} isSelected={one === state.profile} description={profiles.what(one)}>
                            {profiles.name(one)}
                        </SelectOption>
                    ))}
                </SelectList>
            </Select>
        </FlexItem>
    );
}

export function Composer({ state, info, attaching, controls }: { state: ChatState; info?: ChatInfo; attaching: Attaching; controls?: React.ReactNode }) {
    const { t } = useTranslation();
    // What was being written comes back after a visit to another tab.
    const [text, setText] = useState(() => chat.typed);
    const box = useRef<HTMLTextAreaElement>(null);
    const chooser = useRef<HTMLInputElement>(null);
    const idle = state.phase === "ready" && !state.busy && !state.loading && !state.changing;
    const sendable = idle && (!!text.trim() || state.attached.length > 0) && !attaching.reading && !chat.blocked();

    function write(value: string) {
        chat.typed = value;
        setText(value);
    }

    // A message prepared on another page (the help of a run) replaces what
    // was being written, to be read, edited and sent by the user.
    useEffect(() => {
        if (!state.draft) return;
        write(chat.takeDraft());
        box.current?.focus();
    }, [state.draft]);

    function send() {
        if (!sendable) return;
        chat.send(text.trim());
        write("");
        attaching.dismiss();
    }

    // Without questions, said by the box itself and one line under it: the
    // conversation above gives up the room, not the box.
    const unattended = state.unattended && state.phase === "ready";
    return (
        <div>
        <AttachedList attached={state.attached} blocked={chat.blocked()} attaching={attaching} />
        <input ref={chooser} type="file" multiple hidden aria-hidden tabIndex={-1}
            onChange={event => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                void attaching.add(files);
                box.current?.focus();
            }} />
        <div className={unattended ? "fleet-chat-composer fleet-chat-unattended" : "fleet-chat-composer"}>
            <TextArea ref={box} value={text} onChange={(_event, value) => write(value)} rows={2} resizeOrientation="vertical"
                aria-label={t("Message")} placeholder={t("Write a message; Enter sends it, Shift+Enter goes to a new line")}
                onPaste={pasteToAttach(attaching)}
                onKeyDown={event => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        send();
                    }
                }} />
            <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }} className="fleet-chat-composer-bar">
                <FlexItem>
                    <Tooltip content={t("Attach")}>
                        <Button variant="plain" aria-label={t("Attach")} icon={<PaperclipIcon />} isLoading={attaching.reading}
                            isDisabled={state.phase !== "ready"} onClick={() => chooser.current?.click()} />
                    </Tooltip>
                </FlexItem>
                {controls}
                <FlexItem align={{ default: "alignRight" }}>
                    {state.busy
                        ? (
                            <Tooltip content={t("Stop")}>
                                <Button variant="secondary" aria-label={t("Stop")} icon={<StopIcon />} onClick={() => chat.cancel()} />
                            </Tooltip>
                        )
                        : (
                            <Tooltip content={t("Send")}>
                                <Button variant="primary" aria-label={t("Send")} icon={<PaperPlaneIcon />} onClick={send} isAriaDisabled={!sendable} />
                            </Tooltip>
                        )}
                </FlexItem>
            </Flex>
        </div>
        {unattended && (
            <div className="fleet-chat-unattended-note">
                {info?.modes[state.profile] === "autonomous"
                    ? t("Without questions: the assistant launches what is defined and changes the documents without asking you, within the limits of Fleet.")
                    : t("Without questions: the assistant runs commands and makes changes without asking you; it asks only before deleting.")}
            </div>
        )}
        </div>
    );
}

// What the assistant launched in this conversation: acting without asking in
// assisted, how many runs of those it may, and more allowed when they are
// spent; in any profile its runs not ended, to be canceled with the answer
// under way. Asked for again as the conversation goes on, and while runs are.
// Where the output beside the conversation is offered, the runs not ended
// open it, which links each run to its page; elsewhere each is a link.
export function SessionRuns({ state, info, panel }: { state: ChatState; info: ChatInfo; panel?: RunPanel }) {
    const { t } = useTranslation();
    const session = useSession();
    const [failed, setFailed] = useState("");
    const [stopping, setStopping] = useState(false);
    const [granting, setGranting] = useState(false);
    const fleetSession = state.fleetSession;
    const runs = state.sessionRuns;
    const error = failed || state.runsError;
    useEffect(() => { setFailed(""); }, [fleetSession]);

    if (!fleetSession || !runs) return null;
    const autonomous = state.unattended && info.modes[state.profile] === "autonomous";
    const spent = autonomous && runs.launched >= runs.allowed;
    const open = runs.not_ended.length;
    if (!autonomous && open === 0 && !error) return null;

    async function grant() {
        setGranting(true);
        try {
            await call("chat.grant_runs", { session: fleetSession, runs: info.autonomous_runs });
            await chat.refreshRuns();
        } catch (ex) {
            setFailed(ex instanceof Error ? ex.message : String(ex));
        }
        setGranting(false);
    }

    async function stopAll() {
        chat.silenceRuns();
        chat.cancel();
        await call("chat.cancel_runs", { session: fleetSession });
        setStopping(false);
        await chat.refreshRuns();
    }

    return (
        <div className="fleet-chat-runs">
            {error && <Alert variant="danger" isInline title={error} style={{ marginBlockEnd: "0.5rem" }} />}
            <ChatApprovals runIds={runs.not_ended.filter(run => run.status === "pending_approval").map(run => run.id)} />
            <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                {!panel?.offered && runs.not_ended.map(run => (
                    <FlexItem key={run.id}>
                        <Button variant="link" isInline onClick={() => openRun(run.id)}>{run.title || run.id}</Button>
                    </FlexItem>
                ))}
                {autonomous && (
                    <FlexItem>
                        <Label color={spent ? "orange" : "grey"}>
                            {t("Runs launched in this conversation: {{launched}} of {{allowed}}", { launched: runs.launched, allowed: runs.allowed })}
                        </Label>
                    </FlexItem>
                )}
                {spent && session.commands.includes("chat.grant_runs") && (
                    <Button variant="secondary" size="sm" isLoading={granting} isDisabled={granting} onClick={grant}>
                        {t("Allow {{runs}} more", { runs: info.autonomous_runs })}
                    </Button>
                )}
                {open > 0 && (
                    <FlexItem>
                        <Label color="blue" icon={<Spinner size="sm" aria-hidden />}
                            onClick={panel?.offered ? () => panel.setOpen(true) : undefined}>{t("chat_runs_not_ended", { count: open })}</Label>
                    </FlexItem>
                )}
                {open > 0 && session.commands.includes("chat.cancel_runs") && (
                    <Button variant="danger" size="sm" onClick={() => setStopping(true)}>{t("Stop everything")}</Button>
                )}
            </Flex>
            {spent && <Content component="small">{t("The assistant has launched as many runs as it may in this conversation without asking you. Allow more if it should go on, then tell it so.")}</Content>}
            {stopping && (
                <FormModal title={t("Stop everything?")} submitLabel={t("Stop everything")} isDanger
                    cancelLabel={t("Keep them")} onSubmit={stopAll} onClose={() => setStopping(false)}>
                    <Content component="p">{t("The assistant stops answering, and the runs it launched in this conversation that have not ended are canceled: queued, running or waiting for an approval. A run stopped halfway may leave the nodes halfway too.")}</Content>
                    <Content component="ul">
                        {runs.not_ended.map(run => <Content component="li" key={run.id}>{run.title || run.id}</Content>)}
                    </Content>
                </FormModal>
            )}
        </div>
    );
}

function Login({ agent }: { agent: ChatAgentInfo | undefined }) {
    const { t } = useTranslation();
    return (
        <Alert variant="warning" isInline title={t("The assistant is not logged in to its model")} style={{ marginBlockEnd: "1rem" }}>
            <Content component="p">{t("Log in once, as your user, from a terminal on this machine, then send the message again. The login is kept for the next times.")}</Content>
            {agent?.login && <Command text={agent.login} here />}
        </Alert>
    );
}

function Step({ done, children }: { done: boolean; children: React.ReactNode }) {
    const { t } = useTranslation();
    return (
        <FlexItem>
            {done ? <StatusLabel tone="good">{children}</StatusLabel> : <Label isCompact color="grey">{children}</Label>}
            <span className="pf-v6-screen-reader">{done ? t("done") : t("not yet")}</span>
        </FlexItem>
    );
}

// For an administrator, while the chat cannot be used: what is missing, and the
// lines to paste in Cockpit's terminal. The page looks again by itself, and
// shows the start of the chat once nothing is missing.
function Setup({ guide, onCheck }: { guide: ChatGuide; onCheck: () => void }) {
    const { t } = useTranslation();
    return (
        <>
            <SectionHeader title={t("Set up the assistant")}>
                <Button variant="secondary" onClick={onCheck}>{t("Check again")}</Button>
            </SectionHeader>
            <Content component="p">{t("An assistant that works on this controller through Fleet: it reads what each user may read and launches what each user may launch, and asks before every action that changes something. It is not set up on this machine yet.")}</Content>
            <Alert variant="info" isInline title={t("What is said in the chat leaves this machine")} style={{ marginBlockEnd: "1rem" }}>
                {t("What users write or attach, and what Fleet answers to the assistant (inventories, job templates, the outcome of runs and, when asked, their output), is sent to the provider of the model. Set it up only where that is acceptable.")}
            </Alert>
            <Content component="ol">
                <Content component="li">
                    <Content component="p">{t("Install Claude's agent and turn the chat on: paste this line in a terminal, as a user who may use sudo on this machine. It downloads about 510 MB.")}</Content>
                    <Command text={guide.command} here />
                    <Flex gap={{ default: "gapSm" }} style={{ marginBlock: "0.5rem 1rem" }}>
                        <Step done={guide.installed}>{t("Agent installed")}</Step>
                        <Step done={guide.configured}>{t("Agent named in config.toml")}</Step>
                        <Step done={guide.mcp_enabled}>{t("Agents enabled ([mcp])")}</Step>
                    </Flex>
                </Content>
                <Content component="li">
                    <Content component="p">{t("Log in to the model, once, as your own user and without sudo. Every user who opens the assistant does this once.")}</Content>
                    <Command text={guide.login} here />
                </Content>
            </Content>
        </>
    );
}

export function ChatPage() {
    const { t, i18n } = useTranslation();
    const session = useSession();
    const profiles = useProfiles();
    const state = useSyncExternalStore(chat.subscribe, chat.getState);
    // The profile chosen in the message box, until the change is confirmed.
    const [changing, setChanging] = useState("");
    const [reading, setReading] = useState(false);
    const attaching = useAttaching();
    const panel = useRunPanel();
    // Asked again when the agent starts or ends: the sessions open change.
    const info = useLoad(() => call<ChatInfo>("chat.agents"));
    const reload = info.reload;
    useEffect(() => { if (state.phase === "ended" || state.phase === "idle") reload(); }, [state.phase, reload]);
    const setup = session.role === "admin" && !!info.data && (!!info.data.unavailable || info.data.agents.length === 0);
    usePolling(reload, 5000, setup && !info.error);

    if (info.error) return <Alert variant="danger" isInline title={info.error.message} />;
    if (!info.data) return <Spinner aria-label={t("Loading")} />;
    if (setup) return <Setup guide={info.data.guide} onCheck={reload} />;
    if (info.data.unavailable || info.data.agents.length === 0) {
        return (
            <EmptyState titleText={t("The assistant cannot be used yet")} headingLevel="h3">
                <EmptyStateBody>
                    {t("The assistant works through the agents of Fleet, which an administrator of this machine enables in /etc/cockpit-fleet/config.toml ([mcp] enabled = true), together with the agent to start ([chat]).")}
                    {session.role === "admin" && info.data.unavailable && <><br />{info.data.unavailable}</>}
                </EmptyStateBody>
            </EmptyState>
        );
    }

    const agent = info.data.agents.find(one => one.name === state.agent);
    const running = state.phase === "ready";
    // While the profile changes, the conversation stays in sight.
    const shown = running || !!state.changing;
    const idle = !state.busy && !state.loading && !state.changing;
    return (
        <div className={shown ? "fleet-chat" : undefined} {...(shown ? dropToAttach(attaching) : {})}>
            <SectionHeader title={shown && agent ? t("Assistant: {{agent}}", { agent: agent.label }) : t("Assistant")}>
                {running && (
                    <>
                        {state.sessions.length > 0 && (
                            <FlexItem style={{ inlineSize: "20rem", maxInlineSize: "100%" }}>
                                <FormSelect value={state.sessions.some(one => one.sessionId === state.sessionId) ? state.sessionId : ""}
                                    isDisabled={!idle} aria-label={t("Earlier conversations")}
                                    onChange={(_event, value) => { if (value) chat.open(value); }}>
                                    <FormSelectOption value="" label={t("Earlier conversations…")} isPlaceholder />
                                    {state.sessions.map(one => (
                                        <FormSelectOption key={one.sessionId} value={one.sessionId}
                                            label={`${one.updatedAt ? formatTime(Date.parse(one.updatedAt) / 1000, i18n.language) + " · " : ""}${(one.title || one.sessionId).slice(0, 60)}`} />
                                    ))}
                                </FormSelect>
                            </FlexItem>
                        )}
                        <Button variant="secondary" isDisabled={!idle || state.items.length === 0} onClick={() => chat.fresh()}>{t("New conversation")}</Button>
                        <RunPanelToggle panel={panel} />
                        <KebabMenu items={[
                            ...(state.layers.length > 0 ? [{ label: t("Instructions the assistant was given"), onClick: () => setReading(true) }] : []),
                            { label: t("End the session"), onClick: () => chat.stop() },
                        ]} />
                    </>
                )}
            </SectionHeader>
            {state.phase === "starting" && !state.changing && <Spinner aria-label={t("Starting the assistant")} />}
            {session.commands.includes("draft.list") && <ChatDrafts state={state} />}
            {state.phase === "ended" && state.items.length > 0 && <Conversation items={state.items} busy={false} />}
            {shown && (
                <WithRunPanel panel={panel} state={state}>
                    <Conversation items={state.items} busy={state.busy || state.loading || !!state.changing}>
                        {!state.loading && <Content component="p">{t("The assistant is ready. It ends when this page is closed or reloaded; the conversation is kept.")}</Content>}
                    </Conversation>
                    {running && state.needsLogin && <Login agent={agent} />}
                    {running && <SessionRuns state={state} info={info.data} panel={panel} />}
                    <Composer state={state} info={info.data} attaching={attaching} controls={
                        state.changing
                            ? (
                                <FlexItem>
                                    <Label isCompact color="grey" icon={<Spinner size="sm" aria-hidden />}>
                                        {t("Changing to the profile {{profile}}…", { profile: profiles.name(state.changing) })}
                                    </Label>
                                </FlexItem>
                            )
                            : running && (
                                <>
                                    <ProfileMenu state={state} info={info.data} disabled={!idle || !!state.ask} onChoose={setChanging} />
                                    <UnattendedSwitch state={state} info={info.data} onAccepted={reload} />
                                </>
                            )
                    } />
                </WithRunPanel>
            )}
            {(state.phase === "idle" || state.phase === "ended") && <Start info={info.data} state={state} onAccepted={reload} />}
            {state.ask && <AskModal ask={state.ask} profile={state.profile} />}
            {changing && running && <ChangeProfile info={info.data} state={state} chosen={changing} onClose={() => setChanging("")} onAccepted={reload} />}
            {reading && running && <Instructions state={state} onClose={() => setReading(false)} />}
        </div>
    );
}
