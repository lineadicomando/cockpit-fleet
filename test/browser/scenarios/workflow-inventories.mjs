// The inventories a workflow is launched on: the workflow "maintain", whose
// steps both allow room-1 and room-2 and one of them room-3 too, given the
// first two in its form, which offers no other; listed with them; launched,
// a choice among them only and required, on room-2, where both steps run.
// Then one of them taken away: the workflow's own inventory. Data:
// 'browser.sh setup workflow-inventories'.

const fail = text => { throw new Error(text); };
const frameOf = s => s.page.frame({ name: "cockpit1:localhost/fleet" });
const row = s => s.app.getByRole("row").filter({ hasText: "maintain" }).first();

async function edit(s) {
    await s.click(row(s).getByRole("button", { name: s.t("Actions") }));
    await s.click(s.app.getByRole("menuitem", { name: s.t("Edit"), exact: true }));
    return s.app.getByRole("dialog");
}

export default {
    title: "The inventories a workflow is launched on",
    start: "#/workflows",
    steps: [
        {
            name: "the form offers the inventories every step allows, and two chosen are a list",
            run: async (s) => {
                await s.click(s.app.getByRole("button", { name: s.t("No grouping") }));
                const dialog = await edit(s);
                const field = dialog.getByRole("combobox", { name: s.t("Inventories") });
                await s.see(dialog.getByText(s.t("None: a launch may choose any inventory every step allows, or leave each step on its own.")));
                await s.click(field);
                // Each a checkbox in the menu of the field.
                const option = name => s.app.locator(".pf-v6-c-menu").getByText(name, { exact: true });
                await s.see(option("room-1"));
                await s.see(option("room-2"));
                if (await option("room-3").count()) fail("room-3 is offered, which update does not allow");
                await s.click(option("room-1"));
                await s.click(option("room-2"));
                await field.press("Escape");
                await s.see(dialog.getByText(s.t("Every launch chooses one of these inventories, and every step runs on it.")));
                // Its steps open folded, to their name and the buttons that move them.
                const toggles = dialog.locator("[id$='-fold']");
                if (await toggles.count() < 2) fail("the steps have no toggle");
                for (const toggle of await toggles.all()) if (await toggle.getAttribute("aria-expanded") !== "false") fail("a step opens unfolded");
                await dialog.locator("[id$='-step']").first().scrollIntoViewIfNeeded();
                await s.page.screenshot({ path: "/out/form-folded.png" });
                await s.click(dialog.getByRole("button", { name: s.t("Expand all"), exact: true }));
                await s.see(dialog.getByRole("button", { name: s.t("Collapse all"), exact: true }));
                await s.see(dialog.getByText(s.t("Runs on the inventory chosen at launch, among {{inventories}}.", { inventories: "room-1, room-2" })));
                await s.page.screenshot({ path: "/out/form.png" });
                await s.click(dialog.getByRole("button", { name: s.t("Save"), exact: true }));
                await dialog.waitFor({ state: "detached" });
                await s.see(row(s).getByText(`${s.t("Inventories")}: room-1, room-2`));
            },
        },
        {
            name: "a launch chooses one of them, required, and every step runs there",
            run: async (s) => {
                await s.click(row(s).getByRole("button", { name: s.t("Launch"), exact: true }));
                const dialog = s.app.getByRole("dialog");
                await s.see(dialog.getByText(s.t("Every step runs on the inventory chosen, among those the workflow lists.")));
                const select = dialog.locator("#wfl-inventory");
                const options = await select.locator("option").allTextContents();
                if (JSON.stringify(options) !== JSON.stringify([s.t("Choose an inventory"), "room-1", "room-2"])) fail(`offered: ${options.join(", ")}`);
                const launch = dialog.getByRole("button", { name: s.t("Launch"), exact: true });
                if (await launch.isEnabled()) fail("Launch is enabled with no inventory chosen");
                await s.page.screenshot({ path: "/out/launch.png" });
                await s.choose(select, "room-2");
                await s.click(launch);
                await dialog.waitFor({ state: "detached" });
                // Both steps ran on room-2: asked of the backend, the run being the last.
                const where = await frameOf(s).evaluate(async () => {
                    const fleetctl = async (command, input) => JSON.parse(await window.cockpit.spawn(
                        ["sudo", "-n", "-u", "cockpit-fleet", "/usr/libexec/cockpit-fleet/fleetctl", command], { err: "message" }).input(JSON.stringify(input)));
                    const listed = (await fleetctl("workflow.list", {})).data.workflows.find(one => one.name === "maintain");
                    for (let tries = 0; tries < 120; tries++) {
                        const progress = (await fleetctl("workflow.progress", { id: listed.last_run.id })).data;
                        if (progress.run.status !== "running") return { status: progress.run.status, inventories: progress.nodes.map(node => node.inventory) };
                        await new Promise(done => setTimeout(done, 1000));
                    }
                    return { status: "running", inventories: [] };
                });
                if (where.status !== "successful" || where.inventories.join() !== "room-2,room-2") fail(`the run: ${JSON.stringify(where)}`);
            },
        },
        {
            name: "one inventory left is the workflow's own",
            run: async (s) => {
                await s.open("#/workflows");
                const dialog = await edit(s);
                await s.click(dialog.getByRole("button", { name: s.t("Remove {{name}}", { name: "room-2" }) }));
                await s.see(dialog.getByText(s.t("Every step runs on this inventory.")));
                await s.click(dialog.getByRole("button", { name: s.t("Save"), exact: true }));
                await dialog.waitFor({ state: "detached" });
                await s.see(row(s).getByText(`${s.t("Inventory")}: room-1`));
                await s.page.screenshot({ path: "/out/list.png" });
            },
        },
    ],
};
