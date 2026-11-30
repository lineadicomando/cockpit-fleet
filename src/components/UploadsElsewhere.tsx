import React, { useEffect } from "react";
import { useTranslation } from "react-i18next";
import cockpit from "cockpit";
import { Flex, FlexItem } from "@patternfly/react-core";
import { progressOf, unfinished, useUploads } from "../lib/uploads.ts";
import { Button } from "./pf.tsx";

// The uploads of the lists not shown, beside the plugin's title: how far they
// are, or that some failed, with a link to their page.
export function UploadsElsewhere() {
    const { t } = useTranslation();
    const { items, shown } = useUploads();
    const uploading = items.some(unfinished);

    // Reloading or closing the browser's tab while uploads go on asks first.
    useEffect(() => {
        if (!uploading) return;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [uploading]);

    const titles: Record<string, string> = { store: t("Store"), documents: t("Documents") };
    const links = Object.keys(titles).filter(kind => !shown.includes(kind)).flatMap(kind => {
        const { left, failed, percent } = progressOf(items.filter(item => item.kind === kind));
        const parts = [
            ...(left ? [t("uploads_left_count", { count: left, percent })] : []),
            ...(failed ? [t("uploads_failed_count", { count: failed })] : []),
        ];
        return parts.length ? [{ kind, text: `${titles[kind]}: ${parts.join(", ")}` }] : [];
    });
    if (!links.length) return null;
    return (
        <Flex>
            {links.map(link => (
                <FlexItem key={link.kind}>
                    <Button variant="link" isInline onClick={() => cockpit.location.go([link.kind])}>{link.text}</Button>
                </FlexItem>
            ))}
        </Flex>
    );
}
