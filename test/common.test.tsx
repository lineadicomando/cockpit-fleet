import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TextInput } from "@patternfly/react-core";
import { FormModal, ListState, RunStatusLabel, SecretInput, SectionHeader, StartedRuns, announceRun } from "../src/components/common.tsx";

afterEach(() => cleanup());

function form(guardClose: boolean, closed: { count: number }) {
    return (
        <FormModal title="New thing" submitLabel="Save" onSubmit={async () => {}} onClose={() => { closed.count += 1; }} guardClose={guardClose}>
            <TextInput aria-label="Name" value="" onChange={() => {}} />
        </FormModal>
    );
}

// A long form typed into asks before it is closed without saving.
test("a guarded form asks before closing once typed into", () => {
    const closed = { count: 0 };
    render(form(true, closed));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    assert.equal(closed.count, 1, "nothing typed: it closes at once");
    cleanup();

    render(form(true, closed));
    fireEvent.input(screen.getByRole("textbox", { name: "Name" }), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    assert.equal(closed.count, 1, "typed into: it does not close yet");
    assert.equal(screen.queryAllByText("Discard the changes?").length, 1);
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    assert.equal(closed.count, 1);
    assert.equal(screen.queryAllByText("Discard the changes?").length, 0);
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    assert.equal(closed.count, 2);
});

test("a form not guarded closes even when typed into", () => {
    const closed = { count: 0 };
    render(form(false, closed));
    fireEvent.input(screen.getByRole("textbox", { name: "Name" }), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    assert.equal(closed.count, 1);
});

// A refresh that fails keeps the list in sight, said to be maybe out of date.
test("a list that cannot be refreshed stays, with a warning and a way to try again", () => {
    let reloads = 0;
    const loaded = { data: ["a"], error: new Error("timed out"), loading: false, reload: () => { reloads += 1; } };
    render(<ListState loaded={loaded} isEmpty={data => data.length === 0} emptyTitle="None" emptyBody="">{data => <p>{data.join()}</p>}</ListState>);
    assert.equal(screen.queryAllByText("a").length, 1);
    assert.equal(screen.queryAllByText("Could not refresh: what is shown may be out of date.").length, 1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    assert.equal(reloads, 1);
    cleanup();

    render(<ListState loaded={{ ...loaded, data: null }} isEmpty={() => false} emptyTitle="None" emptyBody="">{() => <p>a</p>}</ListState>);
    assert.equal(screen.queryAllByText("timed out").length, 1);
    assert.equal(screen.queryAllByText("a").length, 0);
});

test("a run that waits for an approval is not announced as started", () => {
    render(<StartedRuns />);
    act(() => {
        announceRun("r1", "update", "pending_approval");
        announceRun("r2", "backup", "queued");
    });
    assert.equal(screen.queryAllByText("Waiting for an approval: update").length, 1);
    assert.equal(screen.queryAllByText("Started: backup").length, 1);
});

test("a secret is shown and hidden again by its button, and hidden while disabled", () => {
    let submitted = 0;
    const field = (isDisabled: boolean) => (
        <form onSubmit={event => { event.preventDefault(); submitted += 1; }}>
            <SecretInput id="secret" aria-label="Password" value="typed" onChange={() => {}} isDisabled={isDisabled} />
        </form>
    );
    const seen = () => {
        const input = screen.getByLabelText("Password") as HTMLInputElement;
        return [input.type, input.getAttribute("autocomplete"), input.getAttribute("spellcheck"), input.value];
    };
    const { rerender } = render(field(false));
    assert.deepEqual(seen(), ["password", "new-password", "false", "typed"]);
    fireEvent.click(screen.getByRole("button", { name: "Show the value" }));
    assert.deepEqual(seen(), ["text", "off", "false", "typed"]);
    rerender(field(true));
    assert.equal(seen()[0], "password");
    assert.equal((screen.getByRole("button", { name: "Show the value" }) as HTMLButtonElement).disabled, true);
    rerender(field(false));
    fireEvent.click(screen.getByRole("button", { name: "Hide the value" }));
    assert.equal(seen()[0], "password");
    assert.equal(submitted, 0);
});

// What a section is stays out of the page until asked for.
test("a section's help shows only once its icon is pressed", async () => {
    render(<SectionHeader title="Documents" help="Reports and studies." />);
    assert.equal(screen.queryAllByText("Reports and studies.").length, 0);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "About this page" })); });
    assert.equal(screen.queryAllByText("Reports and studies.").length, 1);
    cleanup();
    render(<SectionHeader title="Runs" />);
    assert.equal(screen.queryAllByRole("button", { name: "About this page" }).length, 0);
});

test("a successful run that let something pass says so; any other status as ever", () => {
    const shown = (element: React.ReactElement) => {
        const { container } = render(element);
        const text = container.textContent ?? "";
        cleanup();
        return text;
    };
    assert.equal(shown(<RunStatusLabel status="successful" warnings={2} />), "With warnings");
    assert.equal(shown(<RunStatusLabel status="successful" warnings={0} />), "Successful");
    assert.equal(shown(<RunStatusLabel status="successful" />), "Successful");
    assert.equal(shown(<RunStatusLabel status="failed" warnings={2} />), "Failed");
});
