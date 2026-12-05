// The output of a run, and a workflow's steps with the output of one below
// them: on a run's page and beside the chat.

import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Content, Flex, FlexItem } from "@patternfly/react-core";
import { formatTime } from "../lib/format.ts";
import { useRunOutput } from "../lib/run-output.ts";
import { useCan } from "../lib/session.tsx";
import type { Run } from "../lib/types.ts";
import { stepFollowed } from "../lib/workflow.ts";
import { isActiveRun, openRun } from "./common.tsx";
import { Output } from "./Output.tsx";
import { WorkflowStepsView, useWorkflowProgress } from "./WorkflowsPage.tsx";
import { Alert, Button } from "./pf.tsx";

// What a run wrote, as far as this role may read it; another run takes another key.
export function RunLog({ data }: { data: Pick<Run, "id" | "kind" | "status" | "pruned_at"> }) {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const ended = !isActiveRun(data.status);
    const mayRead = !data.pruned_at && can("run.log") && (data.kind !== "netscan" || can("netscan.result"));
    const { log, error } = useRunOutput(data.id, { mayRead, active: mayRead && !ended, ended, events: false });
    return (
        <>
            {error && <Alert variant="danger" isInline title={error} />}
            {data.pruned_at
                ? <Alert variant="info" isInline title={t("The output of this run was deleted on {{when}}, as runs this old keep only their outcome.", { when: formatTime(data.pruned_at, i18n.language) })} />
                : !mayRead
                    ? <Alert variant="info" isInline title={t("The output of a run is shown to operators and administrators only, because it may contain sensitive data.")} />
                    : log
                        ? <Output text={log} />
                        : <Content component="p">{ended ? t("The run wrote no output.") : t("No output yet.")}</Content>}
        </>
    );
}

// A workflow's steps, and below them the output of one: the step running,
// else the first that failed, else the last ended, as the run goes on,
// until another is chosen by its name. In the chat's panel (contained) the
// steps scroll in a box of their own, which keeps the step followed in
// sight; on a page, the page is not scrolled under its reader.
export function WorkflowOutput({ id, contained = false }: { id: string; contained?: boolean }) {
    const { t } = useTranslation();
    const progress = useWorkflowProgress(id);
    const [chosen, setChosen] = useState("");
    const steps = useRef<HTMLDivElement>(null);
    const nodes = progress.data?.nodes ?? [];
    const followed = stepFollowed(nodes);
    const picked = nodes.some(node => node.id === chosen && node.run) ? chosen : "";
    const shown = nodes.find(node => node.id === (picked || followed));
    const name = shown ? shown.name || shown.run?.title || shown.id : "";

    useEffect(() => {
        if (contained) steps.current?.querySelector(".fleet-wf-shown")?.scrollIntoView?.({ block: "nearest" });
    }, [shown?.id, contained]);

    return (
        <>
            <div className={contained ? "fleet-chat-run-steps" : undefined} ref={steps}>
                <WorkflowStepsView id={id} progress={progress} shown={shown?.id} graph={!contained}
                    onShow={step => setChosen(step === followed ? "" : step)} />
            </div>
            {progress.data && (shown?.run
                ? (
                    <>
                        <Flex gap={{ default: "gapMd" }} alignItems={{ default: "alignItemsCenter" }}
                            style={contained ? undefined : { marginBlock: "var(--pf-t--global--spacer--md) var(--pf-t--global--spacer--sm)" }}>
                            {/* Said as the step followed changes. */}
                            <FlexItem aria-live="polite"><strong>{t("Output of {{step}}", { step: name })}</strong></FlexItem>
                            <FlexItem><Button variant="link" isInline onClick={() => openRun(shown.run!.id)}>{t("Open the step's run")}</Button></FlexItem>
                            {picked && picked !== followed && (
                                <FlexItem><Button variant="link" isInline onClick={() => setChosen("")}>{t("Follow the workflow")}</Button></FlexItem>
                            )}
                        </Flex>
                        <RunLog key={shown.run.id} data={shown.run} />
                    </>
                )
                : <Content component="p">{t("No step has started yet.")}</Content>)}
        </>
    );
}
