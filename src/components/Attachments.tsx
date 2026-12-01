// What a person attaches to a message for the assistant, in the message box
// and in the conversation.

import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { Content, ExpandableSection, ModalBody, ModalHeader, ModalVariant } from "@patternfly/react-core";
import { TimesIcon } from "@patternfly/react-icons";
import { AttachmentRefused, MAX_IMAGE, MAX_IMAGES, MAX_TEXTS, readAttachment, type Attachment, type ImageAttachment, type Refusal, type TextAttachment } from "../lib/attachments.ts";
import { chat } from "../lib/chat-agent.ts";
import { formatBytes } from "../lib/checks.ts";
import { Alert, AlertActionCloseButton, Button, Modal } from "./pf.tsx";

export interface Attaching {
    add: (files: File[]) => Promise<void>;
    // Files are being read: a message sent now would go without them.
    reading: boolean;
    problems: string[];
    dismiss: () => void;
}

export function useAttaching(): Attaching {
    const { t } = useTranslation();
    const [reading, setReading] = useState(0);
    const [problems, setProblems] = useState<string[]>([]);

    function words(name: string, code: Refusal): string {
        switch (code) {
        case "pdf": return t("{{name}}: a PDF cannot be attached; attach a screenshot of the page that matters.", { name });
        case "empty": return t("{{name}} is empty.", { name });
        case "unreadable": return t("{{name}} could not be read.", { name });
        case "image-size": return t("{{name}}: an image may be {{size}} at most.", { name, size: formatBytes(MAX_IMAGE) });
        case "image-count": return t("{{name}}: a message takes {{number}} images at most.", { name, number: MAX_IMAGES });
        case "text-size": return t("{{name}}: the texts of a message may be {{size}} in all at most.", { name, size: formatBytes(MAX_TEXTS) });
        case "no-images": return t("{{name}}: this assistant takes no images.", { name });
        default: return t("{{name}}: only images (PNG, JPEG, GIF, WebP) and texts (UTF-8, UTF-16) can be attached.", { name });
        }
    }

    async function add(files: File[]) {
        if (!files.length) return;
        setProblems([]);
        setReading(count => count + 1);
        const found: string[] = [];
        // One at a time, in their order.
        for (const file of files) {
            try {
                const problem = chat.attach(await readAttachment(file));
                if (problem) found.push(words(file.name, problem));
            } catch (ex) {
                found.push(words(file.name, ex instanceof AttachmentRefused ? ex.code : "unreadable"));
            }
        }
        setReading(count => count - 1);
        setProblems(found);
    }

    return { add, reading: reading > 0, problems, dismiss: () => setProblems([]) };
}

// A drop anywhere on the page attaches: elsewhere the browser would open the
// file in place of the page, and end the session with it.
export function dropToAttach(attaching: Attaching): Pick<React.HTMLAttributes<HTMLElement>, "onDragOver" | "onDrop"> {
    const files = (event: React.DragEvent) => event.dataTransfer.types.includes("Files");
    return {
        onDragOver: event => {
            if (!files(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
        },
        onDrop: event => {
            if (!files(event)) return;
            event.preventDefault();
            void attaching.add(Array.from(event.dataTransfer.files));
        },
    };
}

// A paste of files attaches them, unless the clipboard holds a text too: the
// cells of a spreadsheet come with a picture of themselves.
export function pasteToAttach(attaching: Attaching): (event: React.ClipboardEvent) => void {
    return event => {
        const files = Array.from(event.clipboardData.files);
        if (!files.length || event.clipboardData.types.includes("text/plain")) return;
        event.preventDefault();
        void attaching.add(files);
    };
}

// As data: Cockpit's policy lets an image be nothing else that is not a file of the plugin.
function source(image: ImageAttachment): string {
    return `data:${image.mimeType};base64,${image.data}`;
}

function Picture({ image }: { image: ImageAttachment }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const name = image.name || t("Image");
    return (
        <>
            <button type="button" className="fleet-chat-picture" aria-label={t("Show {{name}}", { name })} onClick={() => setOpen(true)}>
                <img src={source(image)} alt="" />
            </button>
            {open && (
                <Modal variant={ModalVariant.large} isOpen onClose={() => setOpen(false)}>
                    <ModalHeader title={name} description={formatBytes(image.size)} />
                    <ModalBody><img src={source(image)} alt={name} className="fleet-chat-picture-whole" /></ModalBody>
                </Modal>
            )}
        </>
    );
}

// How much of a text goes, when it is not the whole of it.
function useExtent() {
    const { t } = useTranslation();
    return (text: TextAttachment) => (text.tail
        ? t("the last {{tail}} of {{size}}", { tail: formatBytes(text.tail), size: formatBytes(text.size) })
        : formatBytes(text.size));
}

function TextFile({ text }: { text: TextAttachment }) {
    const extent = useExtent();
    const [open, setOpen] = useState(false);
    return (
        <ExpandableSection toggleText={`${text.name} (${extent(text)})`} isExpanded={open} onToggle={(_event, expanded) => setOpen(expanded)}>
            {open && <pre className="fleet-log">{text.text}</pre>}
        </ExpandableSection>
    );
}

// Those of a message of the conversation.
export function MessageAttachments({ attachments }: { attachments: Attachment[] }) {
    return (
        <div className="fleet-chat-attachments">
            {attachments.map((one, index) => (one.kind === "image" ? <Picture key={index} image={one} /> : <TextFile key={index} text={one} />))}
        </div>
    );
}

// Those of the message being written, each to be taken away.
export function AttachedList({ attached, blocked, attaching }: { attached: Attachment[]; blocked: boolean; attaching: Attaching }) {
    const { t } = useTranslation();
    const extent = useExtent();
    return (
        <>
            {attaching.problems.length > 0 && (
                <Alert variant="warning" isInline title={t("Not attached")} style={{ marginBlockEnd: "0.5rem" }}
                    actionClose={<AlertActionCloseButton onClose={attaching.dismiss} />}>
                    {attaching.problems.map((problem, index) => <Content component="p" key={index}>{problem}</Content>)}
                </Alert>
            )}
            {attached.length > 0 && (
                <div className="fleet-chat-attached">
                    <ul className="fleet-chat-attachments" aria-label={t("Attachments")}>
                        {attached.map((one, index) => {
                            const name = one.name || t("Image");
                            return (
                                <li key={index} className="fleet-chat-attachment">
                                    {one.kind === "image" && <Picture image={one} />}
                                    <span>{name} <small>({one.kind === "image" ? formatBytes(one.size) : extent(one)})</small></span>
                                    <Button variant="plain" size="sm" icon={<TimesIcon />} aria-label={t("Remove {{name}}", { name })} onClick={() => chat.detach(one)} />
                                </li>
                            );
                        })}
                    </ul>
                    {blocked
                        ? <Alert variant="warning" isInline isPlain title={t("This assistant takes no images: remove them to send the message.")} />
                        : <Content component="small">{t("Attachments go to the provider of the model and stay in the conversation: check that they show no password.")}</Content>}
                </div>
            )}
        </>
    );
}
