import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Content, FormGroup, FormHelperText, HelperText, HelperTextItem, ModalBody, ModalFooter, ModalHeader, ModalVariant, TextInput,
} from "@patternfly/react-core";
import { extractFiles, extractPlan, extracted, updateExtracted } from "../lib/extract.ts";
import { useLoad } from "../lib/hooks.ts";
import { FormModal } from "./common.tsx";
import { Diff } from "./RunsPage.tsx";
import { Alert, Button, Modal, Spinner } from "./pf.tsx";

// A file or a directory of a project copied into the user's home, or brought
// up to date there after what changed is shown: never by itself.
export function ExtractModal({ project, path, onClose }: { project: string; path: string; onClose: () => void }) {
    const { t } = useTranslation();
    const [folder, setFolder] = useState("");
    // The folder the plan was made for: asked again when the field is left.
    const [asked, setAsked] = useState("");
    const plan = useLoad(() => extractPlan(project, path, asked), [asked]);
    const state = useLoad(() => extracted(project, path));
    const [done, setDone] = useState<string[] | null>(null);

    const files = state.data ?? [];
    const due = files.filter(file => file.state === "behind" || file.state === "missing");
    const changed = files.filter(file => file.state === "changed here");
    const blocked = (plan.data?.files ?? []).filter(file => file.state === "in the way");
    // Already extracted where asked, and the project changed since: an update.
    const updating = due.length > 0 && !asked;
    const loading = plan.loading || state.loading;

    async function submit() {
        if (updating) setDone(await updateExtracted(project, path));
        else setDone((await extractFiles(project, path, asked)).files.map(file => file.target));
    }

    const title = updating ? t("Update {{path}} in your home", { path }) : t("Extract {{path}} into your home", { path });

    // Done: what was written, and a way out. A form stays busy once sent,
    // as it expects to be closed.
    if (done !== null) {
        return (
            <Modal variant={ModalVariant.medium} isOpen onClose={onClose}>
                <ModalHeader title={title} />
                <ModalBody>
                    <Alert variant="success" isInline title={done.length ? t("In your home:") : t("Nothing to change.")}>
                        {done.slice(0, 20).map(target => <div key={target}><code>{target}</code></div>)}
                    </Alert>
                </ModalBody>
                <ModalFooter>
                    <Button variant="primary" onClick={onClose}>{t("Close")}</Button>
                </ModalFooter>
            </Modal>
        );
    }

    return (
        <FormModal title={title}
            submitLabel={updating ? t("Bring up to date") : t("Extract")} variant={ModalVariant.medium}
            isDisabled={loading || (!updating && (!!plan.error || blocked.length > 0))}
            onSubmit={submit} onClose={onClose}>
            <Content component="p">
                {t("A copy for you, with its path and executable bit, to run at the terminal of this machine, as yourself and outside the sandbox of the runs. It is not updated by itself: open this again, or type fleet project extracted, when the project changes.")}
            </Content>
            {loading && <Spinner aria-label={t("Loading")} />}
            {state.error && <Alert variant="danger" isInline title={state.error.message} />}
            {updating && (
                <>
                    <Content component="p">{t("The project changed since it was extracted. What the update writes:")}</Content>
                    {due.map(file => (
                        <div key={file.target}>
                            <code>{file.target}</code>
                            {file.diff
                                ? <Diff text={file.diff} />
                                : <Content component="p">{t("Missing in your home: extracted again.")}</Content>}
                        </div>
                    ))}
                </>
            )}
            {changed.length > 0 && (
                <Alert variant="warning" isInline title={t("Changed in your home, so left as it is:")}>
                    {changed.map(file => <div key={file.target}><code>{file.target}</code></div>)}
                </Alert>
            )}
            {!updating && (
                <>
                    <FormGroup label={t("Folder")} fieldId="extract-folder">
                        <TextInput id="extract-folder" value={folder} placeholder={t("as configured")}
                            onChange={(_e, value) => setFolder(value)} onBlur={() => setAsked(folder.trim())} />
                        <FormHelperText>
                            <HelperText>
                                <HelperTextItem>
                                    {t("Where the projects go, each in a folder of its own: ~/ for your home. Empty: [projects] extract_dir.")}
                                </HelperTextItem>
                            </HelperText>
                        </FormHelperText>
                    </FormGroup>
                    {plan.error && <Alert variant="danger" isInline title={plan.error.message} />}
                    {plan.data && (
                        <Content component="p">{t("It goes to")} <code>{plan.data.target}</code></Content>
                    )}
                    {blocked.length > 0 && (
                        <Alert variant="warning" isInline title={t("In the way, so nothing would be written:")}>
                            {blocked.slice(0, 20).map(file => <div key={file.target}><code>{file.target}</code></div>)}
                        </Alert>
                    )}
                </>
            )}
        </FormModal>
    );
}
