import React, { useLayoutEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Content } from "@patternfly/react-core";
import { parseAnsi } from "../lib/ansi.ts";
import { useFollowEnd } from "../lib/hooks.ts";
import { shownEnd } from "../lib/run-output.ts";

// The output of a run, at its end while it comes unless the reader scrolled up.
export function Output({ text }: { text: string }) {
    const { t } = useTranslation();
    const { box, follow, scrolled } = useFollowEnd<HTMLPreElement>();
    const shown = shownEnd(text);
    const spans = useMemo(() => parseAnsi(shown), [shown]);
    useLayoutEffect(follow, [spans]);

    return (
        <>
            {shown.length < text.length && <Content component="small">{t("Only the last part of the output is shown.")}</Content>}
            <pre ref={box} className="fleet-log" onScroll={scrolled}>
                {spans.map((span, index) => (
                    <span key={index} className={`${span.color ? `fleet-ansi-${span.color}` : ""}${span.bold ? " fleet-ansi-bold" : ""}`}>
                        {span.text}
                    </span>
                ))}
            </pre>
        </>
    );
}
