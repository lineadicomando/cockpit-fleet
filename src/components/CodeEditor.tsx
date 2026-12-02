import React, { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionSource } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { jinja } from "@codemirror/lang-jinja";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { yaml } from "@codemirror/lang-yaml";
import {
    HighlightStyle, StreamLanguage, bracketMatching, foldGutter, foldKeymap, indentOnInput, indentService, indentUnit, syntaxHighlighting,
} from "@codemirror/language";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, placeholder as hint } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { indentAfter } from "../lib/ansible.ts";
import { replacement } from "../lib/diff.ts";

// The language of a file, from its name. A YAML file is read as Jinja around
// YAML, which is what Ansible makes of it.
function languageFor(path: string): Extension {
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (/\.ya?ml$/.test(name)) return [jinja({ base: yaml() }), yamlIndent];
    if (/\.j2$/.test(name)) return jinja();
    if (/\.py$/.test(name)) return python();
    if (/\.json$/.test(name)) return json();
    if (/\.md$/i.test(name)) return [markdown(), EditorView.lineWrapping];
    if (/\.(ini|cfg|conf|toml)$/.test(name) || name === "hosts" || name === "inventory") return StreamLanguage.define(properties);
    return [];
}

// Where a new line starts in YAML. The grammar leaves it at the level of the
// line above, also after "key:", where what follows always goes further in.
const yamlIndent = indentService.of((context, pos) => {
    if (context.simulatedBreak === null) return undefined;
    return indentAfter(context.lineAt(pos, -1).text);
});

// The theme's own variables, so that the editor follows the light and the
// dark theme like the rest of the page.
const color = (name: string) => `var(--pf-t--global--${name})`;

const look = EditorView.theme({
    "&": {
        // Fills the box the page gives it and scrolls inside.
        blockSize: "100%",
        color: color("text--color--regular"),
        backgroundColor: color("background--color--primary--default"),
        border: `${color("border--width--regular")} solid ${color("border--color--default")}`,
        borderRadius: color("border--radius--small"),
        fontSize: color("font--size--sm"),
    },
    "&.cm-focused": { outline: `${color("border--width--strong")} solid ${color("border--color--clicked")}`, outlineOffset: "-1px" },
    ".cm-scroller": { fontFamily: color("font--family--mono"), lineHeight: "1.5" },
    ".cm-content": { caretColor: color("text--color--regular") },
    ".cm-cursor": { borderLeftColor: color("text--color--regular") },
    // CodeMirror's own grey falls short of the contrast text needs (4.5:1) on the active line.
    ".cm-placeholder": { color: color("text--color--subtle") },
    ".cm-gutters": {
        color: color("text--color--subtle"),
        backgroundColor: color("background--color--secondary--default"),
        borderRight: `${color("border--width--regular")} solid ${color("border--color--default")}`,
    },
    ".cm-activeLineGutter": { backgroundColor: color("background--color--primary--hover") },
    // The selection is drawn in a layer behind the text: an opaque active line
    // would hide it, so the line only tints what lies under it.
    ".cm-activeLine": { backgroundColor: `color-mix(in srgb, ${color("background--color--primary--hover")} 50%, transparent)` },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": {
        backgroundColor: `color-mix(in srgb, ${color("color--brand--default")} 35%, transparent)`,
    },
    ".cm-selectionMatch": { backgroundColor: color("background--color--secondary--hover") },
    ".cm-tooltip": {
        color: color("text--color--regular"),
        backgroundColor: color("background--color--floating--default"),
        border: `${color("border--width--regular")} solid ${color("border--color--default")}`,
        borderRadius: color("border--radius--small"),
        boxShadow: color("box-shadow--md"),
    },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        color: color("text--color--regular"),
        backgroundColor: color("background--color--action--plain--clicked"),
    },
    ".cm-tooltip.cm-completionInfo": { maxWidth: "28rem", padding: color("spacer--sm") },
    ".cm-completionDetail": { color: color("text--color--subtle") },
    ".cm-panels": {
        color: color("text--color--regular"),
        backgroundColor: color("background--color--secondary--default"),
    },
    ".cm-panels input, .cm-panels button": { fontSize: "inherit" },
    // CodeMirror draws its fields and buttons for a light page (white, a pale
    // gradient) while the text inherits the theme's: unreadable in the dark one.
    ".cm-textfield": {
        color: color("text--color--regular"),
        backgroundColor: color("background--color--control--default"),
        border: `${color("border--width--control--default")} solid ${color("border--color--control--default")}`,
        borderRadius: color("border--radius--small"),
    },
    ".cm-button": {
        color: color("text--color--regular"),
        backgroundImage: "none",
        backgroundColor: color("background--color--primary--default"),
        border: `${color("border--width--regular")} solid ${color("border--color--default")}`,
        borderRadius: color("border--radius--small"),
        cursor: "pointer",
        "&:hover": { backgroundColor: color("background--color--primary--hover") },
        "&:active": { backgroundImage: "none", backgroundColor: color("background--color--primary--clicked") },
    },
    ".cm-panel input[type=checkbox]": { accentColor: color("color--brand--default") },
    ".cm-panel.cm-search [name=close]": { color: color("text--color--subtle") },
    ".cm-searchMatch": {
        backgroundColor: `color-mix(in srgb, ${color("color--status--warning--default")} 35%, transparent)`,
        outline: `1px solid ${color("border--color--status--warning--default")}`,
    },
    ".cm-searchMatch-selected": { backgroundColor: `color-mix(in srgb, ${color("color--brand--default")} 45%, transparent)` },
    ".cm-foldPlaceholder": { color: color("text--color--subtle"), backgroundColor: "transparent", border: "none" },
});

const status = (name: string) => color(`text--color--status--${name}--default`);

const highlight = HighlightStyle.define([
    { tag: [tags.propertyName, tags.definition(tags.propertyName), tags.keyword, tags.heading], color: status("info") },
    { tag: [tags.string, tags.special(tags.string), tags.content], color: status("success") },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], color: status("warning") },
    { tag: [tags.comment, tags.meta], color: color("text--color--subtle"), fontStyle: "italic" },
    { tag: [tags.variableName, tags.function(tags.variableName), tags.labelName], color: status("custom") },
    { tag: [tags.brace, tags.operator, tags.punctuation, tags.separator], color: color("text--color--subtle") },
    { tag: tags.invalid, color: status("danger") },
]);

interface Props {
    value: string;
    onChange: (value: string) => void;
    // Decides the language; not shown.
    path: string;
    label: string;
    readOnly?: boolean;
    // Called on Ctrl+S.
    onSave?: () => void;
    // Suggestions on top of the language's own.
    complete?: CompletionSource;
    // Shown while there is no text.
    placeholder?: string;
    className?: string;
}

// A text editor with highlighting, automatic indentation and completion.
export function CodeEditor({ value, onChange, path, label, readOnly = false, onSave, complete, placeholder, className }: Props) {
    const { t } = useTranslation();
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<EditorView | null>(null);
    const latest = useRef({ onChange, onSave });
    latest.current = { onChange, onSave };
    // What the editor sent up and may come back as value: a value among them
    // is an echo, older than the text when keys come faster than renders, and
    // must not be written back over what was typed since.
    const sent = useRef<string[]>([]);
    const parts = useRef({ language: new Compartment(), access: new Compartment(), completion: new Compartment() });

    const completion = (source?: CompletionSource) => (source ? EditorState.languageData.of(() => [{ autocomplete: source }]) : []);
    const access = (locked: boolean) => [EditorState.readOnly.of(locked), EditorView.contentAttributes.of({ "aria-label": label, "aria-readonly": String(locked) })];

    useEffect(() => {
        const { language, access: accessPart, completion: completionPart } = parts.current;
        // CodeMirror writes its styles into the page, which Cockpit's content
        // security policy refuses. In a shadow root it uses constructed style
        // sheets instead, which the policy allows; the theme's variables and
        // fonts are inherited through it.
        const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" });
        const created = new EditorView({
            parent: root,
            root,
            state: EditorState.create({
                doc: value,
                extensions: [
                    lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), foldGutter(), drawSelection(),
                    EditorState.allowMultipleSelections.of(true), indentOnInput(), bracketMatching(), closeBrackets(),
                    autocompletion(), highlightActiveLine(), highlightSelectionMatches(),
                    // YAML takes no tabs: two spaces, as Ansible's own examples.
                    indentUnit.of("  "), EditorState.tabSize.of(2),
                    keymap.of([
                        { key: "Mod-s", preventDefault: true, run: () => { latest.current.onSave?.(); return true; } },
                        ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap,
                        indentWithTab,
                    ]),
                    look, syntaxHighlighting(highlight), placeholder ? hint(placeholder) : [],
                    EditorState.phrases.of({
                        Find: t("Find"), Replace: t("Replace"), next: t("next"), previous: t("previous"), all: t("all"),
                        "match case": t("match case"), regexp: t("regexp"), "by word": t("by word"), replace: t("replace"),
                        "replace all": t("replace all"), close: t("close"),
                    }),
                    language.of(languageFor(path)), accessPart.of(access(readOnly)), completionPart.of(completion(complete)),
                    EditorView.updateListener.of(update => {
                        if (!update.docChanged) return;
                        const text = update.state.doc.toString();
                        sent.current = [...sent.current.slice(-49), text];
                        latest.current.onChange(text);
                    }),
                ],
            }),
        });
        view.current = created;
        return () => created.destroy();
    }, []);

    useEffect(() => {
        view.current?.dispatch({ effects: parts.current.language.reconfigure(languageFor(path)) });
    }, [path]);
    useEffect(() => {
        view.current?.dispatch({ effects: parts.current.access.reconfigure(access(readOnly)) });
    }, [readOnly, label]);
    useEffect(() => {
        view.current?.dispatch({ effects: parts.current.completion.reconfigure(completion(complete)) });
    }, [complete]);
    // A value set from outside: a file loaded or read again, changes given
    // up. Only what differs is written, so the cursor and the lines in sight
    // stay where they are. The editor ends its lines in its own way: a value
    // that differs in that alone is what it has already.
    useEffect(() => {
        const current = view.current;
        const text = value.replace(/\r\n?/g, "\n");
        const shown = current?.state.doc.toString();
        if (!current || shown === undefined || text === shown) {
            sent.current = [];
            return;
        }
        if (sent.current.includes(value)) return;
        sent.current = [];
        current.dispatch({ changes: replacement(shown, text) });
    }, [value]);

    return <div ref={host} className={`fleet-code${className ? ` ${className}` : ""}`} />;
}
