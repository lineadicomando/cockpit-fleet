import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React, { useState } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { ExtraVariablesField } from "../src/components/VariablesPage.tsx";

afterEach(cleanup);

function Field({ initial }: { initial: string }) {
    const [value, setValue] = useState(initial);
    return (
        <>
            <ExtraVariablesField id="vars" value={value} onChange={setValue} placeholder="{}" help="A JSON object." />
            <button type="button" data-testid="invalid" onClick={() => setValue("{ \"a\": ")}>invalid</button>
        </>
    );
}

const toggle = (container: HTMLElement) => container.querySelector<HTMLButtonElement>(".pf-v6-c-expandable-section__toggle button")!;
const shown = (container: HTMLElement) => ({
    open: toggle(container).getAttribute("aria-expanded") === "true",
    title: toggle(container).textContent?.trim() ?? "",
});

test("without extra variables the field starts closed", () => {
    const { container } = render(<Field initial="" />);
    assert.deepEqual(shown(container), { open: false, title: "Extra variables" });
});

test("with extra variables it starts open, and once closed counts them in its title", async () => {
    const { container } = render(<Field initial={'{"a": 1, "b": 2}'} />);
    assert.deepEqual(shown(container), { open: true, title: "Extra variables (2)" });
    await act(async () => { fireEvent.click(toggle(container)); });
    assert.deepEqual(shown(container), { open: false, title: "Extra variables (2)" });
});

test("text that is not a JSON object keeps it open", async () => {
    const { container, getByTestId } = render(<Field initial="" />);
    await act(async () => { fireEvent.click(getByTestId("invalid")); });
    assert.equal(shown(container).open, true);
    await act(async () => { fireEvent.click(toggle(container)); });
    assert.deepEqual(shown(container), { open: true, title: "Extra variables" });
});
