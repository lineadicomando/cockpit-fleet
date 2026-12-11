// Files of a project extracted into the home of the person logged in
// (docs/architecture/terminal.md, "A project's tools in a home"): a script
// from the menu of the tree, refused in a folder where a file of one's own
// is in the way, then extracted where configured; a note the project
// changed since it was extracted, its change shown and taken; a
// configuration changed in the home, left as it is.
// Data: 'browser.sh setup extract'.

const button = (s, name) => s.app.getByRole("dialog").getByRole("button", { name: s.t(name), exact: true }).last();
const item = (s, name) => s.app.getByRole("treeitem", { name, exact: true });

async function openFiles(s) {
    await s.section("Resources", "Projects");
    const line = s.app.getByRole("row").filter({ has: s.app.getByRole("gridcell", { name: "tools", exact: true }) });
    await s.click(line.getByRole("button", { name: s.t("Actions") }));
    await s.click(s.app.getByRole("menuitem", { name: s.t("Files"), exact: true }));
    await s.see(item(s, "docs"));
}

// A directory of the tree opened, if it is not.
async function expand(s, name) {
    if (await item(s, name).getAttribute("aria-expanded") !== "true") await s.click(item(s, name).getByText(name, { exact: true }).first());
}

// "Extract into my home" from the menu of a file of the tree.
async function fromMenu(s, directory, name) {
    await expand(s, directory);
    await s.click(item(s, name).locator(".fleet-tree-actions button").first());
    await s.click(s.app.getByRole("menuitem", { name: s.t("Extract into my home"), exact: true }));
    await s.see(s.app.getByRole("dialog"));
    await ready(s);
}

// The dialog done asking fleet.
async function ready(s) {
    await s.app.getByRole("dialog").getByRole("progressbar").waitFor({ state: "hidden" });
}

async function enabled(s, name, wanted) {
    await ready(s);
    if (await button(s, name).isEnabled() !== wanted) throw new Error(`"${name}" is ${wanted ? "disabled" : "enabled"}`);
}

async function inHome(s, file) {
    const done = s.app.getByRole("dialog");
    await s.see(done.getByText(s.t("In your home:")));
    await s.see(done.locator("code", { hasText: file }));
}

export default {
    title: "Files of a project extracted into the home",
    start: "#/projects",
    steps: [
        {
            name: "a script in a folder where a file is in the way: nothing is written",
            run: async (s) => {
                await openFiles(s);
                await fromMenu(s, "bin", "burn.sh");
                await s.see(s.app.getByRole("dialog").locator("code", { hasText: "/fleet/tools/bin/burn.sh" }));
                await s.type(s.app.locator("#extract-folder"), "~/elsewhere");
                await s.page.keyboard.press("Tab");
                await s.see(s.app.getByText(s.t("In the way, so nothing would be written:")));
                await s.see(s.app.getByRole("dialog").locator("code", { hasText: "/elsewhere/tools/bin/burn.sh" }));
                await enabled(s, "Extract", false);
                await s.page.screenshot({ path: "/out/in-the-way.png" });
            },
        },
        {
            name: "extracted where configured",
            run: async (s) => {
                await s.app.locator("#extract-folder").fill("");
                await s.page.keyboard.press("Tab");
                await s.app.getByText(s.t("In the way, so nothing would be written:")).waitFor({ state: "hidden" });
                await enabled(s, "Extract", true);
                await s.click(button(s, "Extract"));
                await inHome(s, "/fleet/tools/bin/burn.sh");
                await s.click(button(s, "Close"));
            },
        },
        {
            name: "a note the project changed: what changed shown, then taken",
            run: async (s) => {
                await expand(s, "docs");
                await s.click(item(s, "notes.txt").getByText("notes.txt", { exact: true }));
                await s.click(s.app.getByRole("button", { name: s.t("Extract"), exact: true }));
                await ready(s);
                await s.see(s.app.getByText(s.t("Update {{path}} in your home", { path: "docs/notes.txt" }), { exact: true }));
                await s.see(s.app.locator(".fleet-diff-added", { hasText: "Second line, added in the project." }));
                await s.page.screenshot({ path: "/out/update.png" });
                await s.click(button(s, "Bring up to date"));
                await inHome(s, "/fleet/tools/docs/notes.txt");
                await s.click(button(s, "Close"));
            },
        },
        {
            name: "once taken, it is up to date",
            run: async (s) => {
                await s.click(s.app.getByRole("button", { name: s.t("Extract"), exact: true }));
                await ready(s);
                await s.see(s.app.getByText(s.t("Extract {{path}} into your home", { path: "docs/notes.txt" }), { exact: true }));
                await enabled(s, "Extract", true);
                await s.click(button(s, "Cancel"));
            },
        },
        {
            name: "a configuration changed in the home is left as it is",
            run: async (s) => {
                await fromMenu(s, "docs", "burn.conf");
                await s.see(s.app.getByText(s.t("Changed in your home, so left as it is:")));
                await s.see(s.app.getByText(s.t("In the way, so nothing would be written:")));
                await enabled(s, "Extract", false);
                await s.page.screenshot({ path: "/out/changed-here.png" });
            },
        },
    ],
};
