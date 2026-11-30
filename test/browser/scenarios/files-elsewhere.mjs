// A file open in the editor and changed elsewhere meanwhile, by a second
// page of the browser (docs/architecture/files.md, "A file changed
// elsewhere"): followed with nothing to save, compared and kept with a text
// not saved, taken and undone. Then one a draft of an agent changes: said on
// the open file, and by the review of a merge over a text not saved.
// Data: 'browser.sh setup files'.

const tree = s => s.app.getByRole("treeitem", { name: /hosts\.yaml/ });
const editor = s => s.app.locator(".cm-content");
const button = (s, name) => s.app.getByRole("button", { name: s.t(name), exact: true });
const CHANGED = "This file was changed elsewhere: what is shown is the version saved now";
const CONFLICT = "This file was changed elsewhere while you were editing it";

async function openHosts(s, name = "aula") {
    await s.section("Resources", "Inventories");
    const line = s.app.getByRole("row").filter({ has: s.app.getByRole("gridcell", { name, exact: true }) });
    await s.click(line.getByRole("button", { name: s.t("Actions") }));
    await s.click(s.app.getByRole("menuitem", { name: s.t("Files"), exact: true }));
    await s.click(tree(s).getByText("hosts.yaml"));
    await s.see(editor(s));
}

// A line at the end of the file, saved or not.
async function add(s, line, save) {
    await s.click(editor(s));
    await s.page.keyboard.press("Control+End");
    await s.page.keyboard.insertText(line + "\n");
    if (save) {
        await s.click(button(s, "Save"));
        await s.app.getByText(s.t("Not saved"), { exact: true }).waitFor({ state: "hidden" });
    }
}

// Saves a line in a second page, as another person would.
async function elsewhere(s, line) {
    if (!s.other) {
        s.other = new s.constructor(await s.page.context().newPage());
        await s.other.open("#/inventories");
    }
    await s.other.page.bringToFront();
    await openHosts(s.other);
    // What the first page saved is read again before this one writes.
    await s.other.page.waitForTimeout(2_000);
    await add(s.other, line, true);
    await s.page.bringToFront();
}

export default {
    title: "A file changed elsewhere while it is open",
    start: "#/inventories",
    steps: [
        {
            name: "with nothing to save, the page shows what is saved elsewhere",
            run: async (s) => {
                await openHosts(s);
                await elsewhere(s, "# elsewhere 1");
                await s.see(editor(s).getByText("# elsewhere 1"));
                await s.see(s.app.getByText(s.t(CHANGED)));
            },
        },
        {
            name: "left for another section, it shows what was saved meanwhile",
            run: async (s) => {
                await s.section("Resources", "Store");
                await elsewhere(s, "# elsewhere 2");
                await openHosts(s);
                await s.see(editor(s).getByText("# elsewhere 2"));
            },
        },
        {
            name: "with a text not saved, it says so and compares the two",
            run: async (s) => {
                await add(s, "# mine 1", false);
                await elsewhere(s, "# elsewhere 3");
                await s.see(s.app.getByText(s.t(CONFLICT)));
                await s.see(editor(s).getByText("# mine 1"));
                await s.click(button(s, "Compare"));
                await s.see(s.app.locator(".fleet-diff-removed", { hasText: "# elsewhere 3" }));
                await s.see(s.app.locator(".fleet-diff-added", { hasText: "# mine 1" }));
                await s.page.screenshot({ path: "/out/compare.png" });
                await s.click(s.app.getByRole("dialog").getByRole("button", { name: s.t("Close"), exact: true }).last());
                await s.page.screenshot({ path: "/out/conflict.png" });
            },
        },
        {
            name: "one's own kept is saved over the other",
            run: async (s) => {
                await s.click(button(s, "Keep mine"));
                await s.click(button(s, "Save"));
                await s.app.getByText(s.t("Not saved"), { exact: true }).waitFor({ state: "hidden" });
                await s.see(editor(s).getByText("# mine 1"));
            },
        },
        {
            name: "the saved version taken, and undone",
            run: async (s) => {
                await add(s, "# mine 2", false);
                await elsewhere(s, "# elsewhere 4");
                await s.click(button(s, "Take the saved version"));
                await s.see(editor(s).getByText("# elsewhere 4"));
                await editor(s).getByText("# mine 2").waitFor({ state: "hidden" });
                await s.click(editor(s));
                await s.page.keyboard.press("Control+z");
                await s.see(editor(s).getByText("# mine 2"));
            },
        },
        {
            name: "an open file says that a draft of the assistant changes it",
            run: async (s) => {
                await openHosts(s, "bozza");
                await s.see(s.app.getByText(s.t("A draft of the assistant changes this file"), { exact: true }));
                await add(s, "# mine 3", false);
                await s.page.screenshot({ path: "/out/draft.png" });
            },
        },
        {
            name: "merged over a text not saved, the review warns and the editor asks",
            run: async (s) => {
                await s.click(button(s, "Review").last());
                await s.see(s.app.getByText(s.t("Files to merge are open with changes of yours that were not saved")));
                await s.page.screenshot({ path: "/out/review.png" });
                await s.click(button(s, "Merge into main"));
                await s.see(s.app.getByText(s.t(CONFLICT)));
                await s.see(editor(s).getByText("# mine 3"));
                await s.app.getByText(s.t("A draft of the assistant changes this file"), { exact: true }).waitFor({ state: "hidden" });
                await s.click(button(s, "Take the saved version"));
                await s.see(editor(s).getByText("# assistant"));
            },
        },
    ],
};
