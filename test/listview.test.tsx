import "./dom.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { Table, Tbody, Td, Tr } from "@patternfly/react-table";
import { GroupedRows } from "../src/components/ListView.tsx";
import { pageGroups, pageOf, PER_PAGE, readPerPage, type Group } from "../src/lib/listview.ts";

afterEach(() => cleanup());

// Rows are highlighted under the pointer (app.scss); the head of a group is a
// title, not an item, and carries the class that keeps it out.
test("the head of a group of rows is kept out of the highlight of rows", () => {
    const groups = [{ key: "lab", items: ["ping"] }] as unknown as Group<string>[];
    render(
        <Table aria-label="Templates">
            <GroupedRows groups={groups} grouped width={2} isOpen={() => true} onToggle={() => {}}
                title={() => "lab"} count={() => "1 template"}
                row={item => <Tr key={item}><Td /><Td>{item}</Td></Tr>} />
        </Table>,
    );
    const head = screen.getByText("lab").closest("tr");
    const item = screen.getByText("ping").closest("tr");
    assert.ok(head?.classList.contains("fleet-group-row"));
    assert.ok(!item?.classList.contains("fleet-group-row"));
});

test("rows without groups have no head", () => {
    const groups = [{ key: "", items: ["ping"] }] as unknown as Group<string>[];
    const { container } = render(
        <Table aria-label="Templates">
            <GroupedRows groups={groups} grouped={false} width={1} isOpen={() => true} onToggle={() => {}}
                title={() => ""} count={() => ""} row={item => <Tr key={item}><Td>{item}</Td></Tr>} />
        </Table>,
    );
    assert.equal(container.querySelectorAll(".fleet-group-row").length, 0);
});

test("a long list is drawn a page at a time", () => {
    const items = Array.from({ length: 250 }, (_, i) => i);
    assert.deepEqual(pageOf(items, 1, 100).items, items.slice(0, 100));
    assert.deepEqual(pageOf(items, 3, 100), { items: items.slice(200), page: 3 });
    // Beyond the last page, as when the list shrank: the last one.
    assert.deepEqual(pageOf(items, 9, 100), { items: items.slice(200), page: 3 });
    assert.deepEqual(pageOf([], 4, 50), { items: [], page: 1 });
    assert.equal(pageOf(items, 0, 50).page, 1);
    assert.equal(readPerPage("200"), 200);
    assert.equal(readPerPage("7"), 100);
    assert.equal(readPerPage(null), 100);
    assert.ok(PER_PAGE.includes(readPerPage(null)));
    assert.equal(readPerPage(null, 50), 50);
});

const group = (key: string, size: number): Group<number> => ({ key, name: key, items: Array.from({ length: size }, (_, i) => i) });

test("a page of groups counts the rows drawn: an item of an open group, a closed group once", () => {
    const groups = [group("a", 3), group("b", 4), group("c", 2)];
    const closed = (one: Group<number>) => one.key !== "b";
    const first = pageGroups(groups, closed, 1, 3);
    assert.equal(first.rows, 6);
    assert.equal(first.groups.map(one => `${one.key}:${one.items.length}`).join(" "), "a:3");
    const second = pageGroups(groups, closed, 2, 3);
    // B is closed: one row, no items drawn, the whole group kept for its count.
    assert.equal(second.groups.map(one => `${one.key}:${one.items.length}`).join(" "), "b:0 c:2");
    assert.equal(second.groups[0].whole.items.length, 4);
});

test("a group split between two pages leads both", () => {
    const groups = [group("a", 5), group("b", 1)];
    const open = () => true;
    assert.equal(pageGroups(groups, open, 1, 4).groups.map(one => `${one.key}:${one.items.join(",")}`).join(" "), "a:0,1,2,3");
    assert.equal(pageGroups(groups, open, 2, 4).groups.map(one => `${one.key}:${one.items.join(",")}`).join(" "), "a:4 b:0");
    // Beyond the last page: the last.
    assert.equal(pageGroups(groups, open, 7, 4).page, 2);
    assert.equal(pageGroups([], open, 3, 4).page, 1);
});
