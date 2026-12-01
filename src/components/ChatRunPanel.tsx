// Beside the conversation, the output of the runs the assistant launched in it.

import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Content,
    Drawer,
    DrawerActions,
    DrawerCloseButton,
    DrawerContent,
    DrawerContentBody,
    DrawerHead,
    DrawerPanelBody,
    DrawerPanelContent,
    EmptyState,
    EmptyStateBody,
    Flex,
    FlexItem,
    FormSelect,
    FormSelectOption,
} from "@patternfly/react-core";
import type { ChatState } from "../lib/chat.ts";
import { call } from "../lib/fleet.ts";
import { formatTime, runDuration } from "../lib/format.ts";
import { useLoad, useMedia, usePolling, useStoredState } from "../lib/hooks.ts";
import { useRunOutput } from "../lib/run-output.ts";
import { launchedLast } from "../lib/runs.ts";
import { useCan, useSession } from "../lib/session.tsx";
import type { ChatSessionRun, ChatSessionRuns, Run } from "../lib/types.ts";
import { RunStatusLabel, StaleAlert, isActiveRun, openRun } from "./common.tsx";
import { Output } from "./Output.tsx";
import { WorkflowSteps } from "./WorkflowsPage.tsx";
import { Alert, Button, Spinner } from "./pf.tsx";

// Where the plugin's frame is narrower, the panel would squeeze the
// conversation, or cover it: it is not offered.
const WIDE = "(min-width: 75rem)";
// What is left to the conversation, however wide the panel was made on another screen.
const WIDEST = "min(70%, 100% - 34rem)";
const PANEL = "fleet-chat-run-panel";

function readWidth(text: string | null): number {
    const width = Number(text);
    return Number.isFinite(width) && width >= 1 ? width : 0;
}

// Whether the panel is offered and open, and how wide: as its user left it.
export function useRunPanel() {
    const can = useCan();
    const { user } = useSession();
    const wide = useMedia(WIDE);
    const [wanted, setWanted] = useStoredState(`cockpit-fleet.chat-runs-open.${user}`, text => text === "true");
    const [width, setWidth] = useStoredState(`cockpit-fleet.chat-runs-width.${user}`, readWidth);
    const toggle = useRef<HTMLButtonElement>(null);
    const offered = wide && can("run.log");
    return { offered, open: offered && wanted, setOpen: setWanted, width, setWidth, toggle };
}

export type RunPanel = ReturnType<typeof useRunPanel>;

// The panel has no title: this names it, and says whether it is open, filled
// as PatternFly's toggles are when selected.
export function RunPanelToggle({ panel }: { panel: RunPanel }) {
    const { t } = useTranslation();
    if (!panel.offered) return null;
    return (
        <Button variant={panel.open ? "primary" : "secondary"} innerRef={panel.toggle} aria-expanded={panel.open} aria-controls={panel.open ? PANEL : undefined}
            onClick={() => panel.setOpen(!panel.open)}>{t("Output of the runs")}</Button>
    );
}

// The output of one run; another takes another key.
function RunOutput({ id, listed }: { id: string; listed: string }) {
    const { t, i18n } = useTranslation();
    const can = useCan();
    // Asked again when the conversation's runs say that it went on.
    const run = useLoad(() => call<Run>("run.get", { id }), [listed]);
    const data = run.data;
    const ended = !!data && !isActiveRun(data.status);
    const isWorkflow = data?.kind === "workflow";
    const mayRead = !!data && !isWorkflow && !data.pruned_at && can("run.log") && (data.kind !== "netscan" || can("netscan.result"));
    const { log, error } = useRunOutput(id, { mayRead, active: mayRead && !ended, ended, events: false });
    const [now, setNow] = useState(() => Date.now() / 1000);
    usePolling(() => setNow(Date.now() / 1000), 1000, !!data && !ended);

    if (run.error && !data) return <Alert variant="danger" isInline title={run.error.message} />;
    if (!data) return <Spinner size="md" aria-label={t("Loading")} />;
    return (
        <>
            <StaleAlert loaded={run} />
            <Flex gap={{ default: "gapMd" }} alignItems={{ default: "alignItemsCenter" }}>
                <FlexItem><RunStatusLabel status={data.status} /></FlexItem>
                {data.started_at && <FlexItem>{runDuration(data, now)}</FlexItem>}
                <FlexItem><Button variant="link" isInline onClick={() => openRun(id)}>{t("Open the run")}</Button></FlexItem>
            </Flex>
            {data.error && <Alert variant="danger" isInline title={data.error} />}
            {error && <Alert variant="danger" isInline title={error} />}
            {isWorkflow
                ? <div className="fleet-chat-run-steps"><WorkflowSteps id={id} /></div>
                : data.pruned_at
                    ? <Alert variant="info" isInline title={t("The output of this run was deleted on {{when}}, as runs this old keep only their outcome.", { when: formatTime(data.pruned_at, i18n.language) })} />
                    : !mayRead
                        ? <Alert variant="info" isInline title={t("The output of a run is shown to operators and administrators only, because it may contain sensitive data.")} />
                        : log
                            ? <Output text={log} />
                            : <Content component="p">{ended ? t("The run wrote no output.") : t("No output yet.")}</Content>}
        </>
    );
}

// The run shown: the one launched last, also as others are launched, until
// another is chosen. Beside the choice, what closes the panel.
export function RunPanelBody({ runs, onClose }: { runs: ChatSessionRuns | null; onClose: () => void }) {
    const { t } = useTranslation();
    const [chosen, setChosen] = useState("");
    const seen = useRef({ known: new Set<string>(), last: "" });
    const all: ChatSessionRun[] = runs ? [...runs.not_ended, ...[...runs.ended].reverse()] : [];
    seen.current = launchedLast(seen.current, runs);
    const picked = all.some(run => run.id === chosen) ? chosen : "";
    const shown = all.find(run => run.id === (picked || seen.current.last));

    const name = (run: ChatSessionRun) => run.title || run.id;
    const choice = shown && (
        <FormSelect value={picked} onChange={(_event, value) => setChosen(value)} aria-label={t("Run shown")}>
            <FormSelectOption value="" label={t("The last one launched: {{title}}", { title: name(all.find(run => run.id === seen.current.last) ?? shown) })} />
            {all.map(run => <FormSelectOption key={run.id} value={run.id} label={name(run)} />)}
        </FormSelect>
    );
    return (
        <>
            <DrawerHead>
                {choice}
                <DrawerActions><DrawerCloseButton onClick={onClose} aria-label={t("Close the output of the runs")} /></DrawerActions>
            </DrawerHead>
            <DrawerPanelBody className="fleet-chat-run-body">
                {shown
                    ? <RunOutput key={shown.id} id={shown.id} listed={shown.status} />
                    : (
                        <EmptyState titleText={t("No run yet")} headingLevel="h3" variant="sm">
                            <EmptyStateBody>{t("The output of the runs the assistant launches in this conversation is shown here.")}</EmptyStateBody>
                        </EmptyState>
                    )}
            </DrawerPanelBody>
        </>
    );
}

// The conversation, and beside it the panel while it is open. What is inside
// stays mounted as the panel opens and closes.
export function WithRunPanel({ panel, state, children }: { panel: RunPanel; state: ChatState; children: React.ReactNode }) {
    const { t } = useTranslation();

    function close() {
        panel.setOpen(false);
        panel.toggle.current?.focus();
    }

    const content = panel.open && (
        <DrawerPanelContent id={PANEL} className="fleet-chat-run-panel" role="region" aria-label={t("Output of the runs")}
            isResizable defaultSize={panel.width ? `${panel.width}px` : "45%"} minSize="24rem" maxSize={WIDEST}
            resizeAriaLabel={t("Width of the output")}
            // PatternFly keeps the first one it is given, and the arrows do not call it.
            onResize={(_event, width) => panel.setWidth(Math.max(1, Math.round(width)))}
            onKeyUp={(event: React.KeyboardEvent<HTMLDivElement>) => {
                if ((event.target as HTMLElement).getAttribute("role") === "separator" && event.key.startsWith("Arrow")) panel.setWidth(event.currentTarget.offsetWidth);
            }}>
            {/* Another conversation has other runs. */}
            <RunPanelBody key={state.fleetSession} runs={state.sessionRuns} onClose={close} />
        </DrawerPanelContent>
    );
    return (
        <Drawer isExpanded={panel.open} isInline className="fleet-chat-drawer">
            <DrawerContent panelContent={content || undefined}>
                <DrawerContentBody className="fleet-chat-column">{children}</DrawerContentBody>
            </DrawerContent>
        </Drawer>
    );
}
