import { test } from "node:test";
import assert from "node:assert/strict";
import { checksForUpdates, repositoryPage, updateAvailable } from "../src/lib/projects.ts";
import type { Project } from "../src/lib/types.ts";

test("repositoryPage links an http(s) repository to its web page", () => {
    assert.equal(repositoryPage("https://github.com/team/playbooks.git"), "https://github.com/team/playbooks");
    assert.equal(repositoryPage("https://git.example.org/team/playbooks/"), "https://git.example.org/team/playbooks");
    assert.equal(repositoryPage("http://git.lan:3000/team/playbooks.git"), "http://git.lan:3000/team/playbooks");
    assert.equal(repositoryPage("git@github.com:team/playbooks.git"), null);
    assert.equal(repositoryPage("ssh://git@github.com/team/playbooks.git"), null);
    assert.equal(repositoryPage("https://user:secret@github.com/team/playbooks.git"), null);
    assert.equal(repositoryPage("https://github.com/"), null);
    assert.equal(repositoryPage("javascript:alert(1)"), null);
});

function git(extra: Partial<Project>): Project {
    return {
        id: "p1", name: "g", kind: "git", path: "", url: "https://example.org/a.git", ref: "main",
        credential_id: null, revision: "a".repeat(40), synced_at: 1, sync_error: "",
        remote: { revision: "", checked_at: null, error: "" },
        collections: { file: "", state: "none", installed_at: null, error: "" }, starter: false,
        ...extra,
    };
}

test("updateAvailable when the server's reference stands elsewhere than the fetch", () => {
    assert.equal(updateAvailable(git({})), false);
    assert.equal(updateAvailable(git({ remote: { revision: "a".repeat(40), checked_at: 2, error: "" } })), false);
    assert.equal(updateAvailable(git({ remote: { revision: "b".repeat(40), checked_at: 2, error: "" } })), true);
    // Never fetched: there is nothing to update yet.
    assert.equal(updateAvailable(git({ revision: "", remote: { revision: "b".repeat(40), checked_at: 2, error: "" } })), false);
    assert.equal(updateAvailable(git({ kind: "archive", remote: { revision: "b".repeat(40), checked_at: 2, error: "" } })), false);
});

test("checksForUpdates leaves out a reference that is a commit", () => {
    assert.equal(checksForUpdates(git({})), true);
    assert.equal(checksForUpdates(git({ ref: "v1.2" })), true);
    assert.equal(checksForUpdates(git({ ref: "c".repeat(40) })), false);
    assert.equal(checksForUpdates(git({ kind: "managed" })), false);
});
