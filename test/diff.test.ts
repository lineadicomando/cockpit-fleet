import { test } from "node:test";
import assert from "node:assert/strict";
import { replacement, unifiedDiff } from "../src/lib/diff.ts";

test("unifiedDiff shows what differs, with the lines around it", () => {
    const lines = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
    const changed = lines.map(line => (line === "line 10" ? "ten" : line)).concat("line 21");
    assert.equal(unifiedDiff(lines.join("\n"), changed.join("\n")), [
        "@@ -7,7 +7,7 @@", " line 7", " line 8", " line 9", "-line 10", "+ten", " line 11", " line 12", " line 13",
        "@@ -18,3 +18,4 @@", " line 18", " line 19", " line 20", "+line 21",
    ].join("\n"));
});

test("unifiedDiff keeps the lines in common between two changes, and ignores how lines end", () => {
    assert.equal(unifiedDiff("a\nb\nc", "x\nb\ny"), "@@ -1,3 +1,3 @@\n-a\n+x\n b\n-c\n+y");
    assert.equal(unifiedDiff("a\r\nb", "a\nb"), "");
    assert.equal(unifiedDiff("", "a"), "@@ -1,1 +1,1 @@\n-\n+a");
});

test("unifiedDiff takes texts too long to compare as one block", () => {
    const long = (word: string) => Array.from({ length: 3000 }, (_, index) => `${word} ${index}`).join("\n");
    assert.equal(unifiedDiff(long("a"), long("b")).split("\n").length, 6001);
});

test("replacement writes only what differs", () => {
    for (const [old, text] of [["abc", "abXc"], ["aXbc", "abc"], ["aa", "aaa"], ["aaa", "aa"], ["", "x"], ["x", ""], ["one", "two"], ["same", "same"]]) {
        const { from, to, insert } = replacement(old, text);
        assert.equal(old.slice(0, from) + insert + old.slice(to), text);
    }
    assert.deepEqual(replacement("one\ntwo\nthree", "one\n2\nthree"), { from: 4, to: 7, insert: "2" });
});
