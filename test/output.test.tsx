import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { calls, setSpawnHandler, type SpawnCall } from "./mocks/cockpit.ts";
import { Output } from "../src/components/Output.tsx";
import { MAX_SHOWN, keepEnd, shownEnd, useRunOutput, type Followed } from "../src/lib/run-output.ts";

afterEach(cleanup);

const last = (args: string[]) => args[args.length - 1] ?? "";

// happy-dom lays nothing out: the sizes are the test's.
function sized(box: HTMLElement) {
    let height = 1000;
    Object.defineProperty(box, "scrollHeight", { get: () => height, configurable: true });
    Object.defineProperty(box, "clientHeight", { get: () => 200, configurable: true });
    return (to: number) => { height = to; };
}

test("the output follows what comes, though the event of its last scroll arrives late", () => {
    const { container, rerender } = render(<Output text="one" />);
    const box = container.querySelector("pre")!;
    const grow = sized(box);
    rerender(<Output text="one two" />);
    assert.equal(box.scrollTop, 1000);
    box.scrollTop = 800;  // as a browser holds it, at the end
    fireEvent.scroll(box);
    // Much is written, and only then comes the event of a scroll that went to the old end.
    grow(3000);
    fireEvent.scroll(box);
    rerender(<Output text="one two three" />);
    assert.equal(box.scrollTop, 3000);
});

test("the output stays where the reader scrolled up, and follows again from the end", () => {
    const { container, rerender } = render(<Output text="one" />);
    const box = container.querySelector("pre")!;
    const grow = sized(box);
    box.scrollTop = 800;
    fireEvent.scroll(box);
    box.scrollTop = 300;
    fireEvent.scroll(box);
    grow(1200);
    rerender(<Output text="one two" />);
    assert.equal(box.scrollTop, 300);
    box.scrollTop = 1000;
    fireEvent.scroll(box);
    grow(1500);
    rerender(<Output text="one two three" />);
    assert.equal(box.scrollTop, 1500);
});

test("only the end of a long output is kept, and shown in whole lines", () => {
    assert.equal(keepEnd("short"), "short");
    const long = "line\n".repeat(MAX_SHOWN);
    assert.equal(keepEnd(long).length, MAX_SHOWN + 1);
    const shown = shownEnd(`${"x".repeat(100)}\n${"y".repeat(MAX_SHOWN - 50)}\n`);
    assert.equal(shown.startsWith("y"), true);
});

function Reader(props: Partial<Followed>) {
    const { log, error } = useRunOutput("r1", { mayRead: true, active: false, ended: true, events: false, ...props });
    return <p role="note">{error ?? log}</p>;
}

function answer() {
    setSpawnHandler((call: SpawnCall) => {
        const { offset } = JSON.parse(call.input ?? "{}") as { offset: number };
        const data = last(call.args) === "run.log"
            ? (offset === 0 ? { text: "first ", offset: 6, more: true } : { text: "second", offset: 12, more: false })
            : { text: "", offset: 0, more: false };
        return JSON.stringify({ ok: true, data });
    });
}

test("an ended run is read to its end, once, without the events when they are not asked for", async () => {
    answer();
    await act(async () => { render(<Reader />); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.equal(screen.getByRole("note").textContent, "first second");
    assert.deepEqual(calls.map(call => last(call.args)), ["run.log", "run.log"]);
});

test("the events of a run are read too when asked for, and nothing by who may not", async () => {
    answer();
    let view: ReturnType<typeof render> | undefined;
    await act(async () => { view = render(<Reader events />); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.deepEqual(calls.map(call => last(call.args)), ["run.log", "run.log", "run.events"]);
    view!.unmount();
    answer();
    await act(async () => { render(<Reader events mayRead={false} />); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.equal(calls.length, 0);
});
