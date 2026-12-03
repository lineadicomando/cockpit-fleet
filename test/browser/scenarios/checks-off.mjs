// Checks turned off while the hosts are switched off (docs/checks.md,
// "Turning checks off"): a whole group of the list until a time, turned on
// again from the notice above it; one check from its menu until turned on;
// a maintenance window that pauses the checks of its hosts.
// Data: 'browser.sh setup checks'.

const row = (s, name) => s.app.getByRole("row").filter({ has: s.app.getByRole("button", { name, exact: true }) });
const dialog = (s) => s.app.getByRole("dialog");

export default {
    title: "Checks turned off",
    start: "#/checks",
    steps: [
        {
            name: "the checks of the inventory, selected as a group, turned off until tomorrow",
            run: async (s) => {
                await s.see(row(s, "disco"));
                await s.click(s.app.getByRole("checkbox", { name: s.t("Select {{name}}", { name: "laboratorio" }) }));
                await s.click(s.app.getByRole("button", { name: s.t("Turn off…"), exact: true }));
                await s.see(dialog(s).getByRole("radio", { name: s.t("A time, then they turn on by themselves") }));
                await s.type(dialog(s).getByRole("textbox", { name: s.t("Why") }), s.t("Office closed"));
                await s.page.screenshot({ path: "/out/dialog.png" });
                await s.click(dialog(s).getByRole("button", { name: s.t("Turn off"), exact: true }));
                await s.see(row(s, "disco").getByText(s.t("Off until {{when}}", { when: "" }).trim()));
                await s.see(s.app.getByRole("button", { name: s.t("Turn them on now") }));
                await s.page.screenshot({ path: "/out/off.png" });
            },
        },
        {
            name: "turned on again from the notice",
            run: async (s) => {
                await s.click(s.app.getByRole("button", { name: s.t("Turn them on now") }));
                await s.see(row(s, "disco").getByRole("button", { name: s.t("Check now") }));
            },
        },
        {
            name: "one check turned off from its menu until turned on, then on again",
            run: async (s) => {
                await s.click(row(s, "cpu").getByRole("button", { name: s.t("Actions") }));
                await s.click(s.app.getByRole("menuitem", { name: s.t("Turn off…") }));
                await s.click(dialog(s).getByRole("radio", { name: s.t("Until they are turned on again") }));
                await s.click(dialog(s).getByRole("button", { name: s.t("Turn off"), exact: true }));
                await s.see(row(s, "cpu").getByText(s.t("Not enabled"), { exact: true }));
                await s.click(row(s, "cpu").getByRole("button", { name: s.t("Actions") }));
                await s.click(s.app.getByRole("menuitem", { name: s.t("Turn on") }));
                await s.see(row(s, "cpu").getByRole("button", { name: s.t("Check now") }));
            },
        },
        {
            name: "a maintenance window that pauses the checks of its hosts",
            run: async (s) => {
                await s.click(s.app.getByRole("button", { name: s.t("New maintenance window") }));
                await s.click(dialog(s).getByRole("radio", { name: s.t("A group of hosts") }));
                await s.click(dialog(s).getByRole("checkbox", { name: s.t("Pause the checks too") }));
                await s.click(dialog(s).getByRole("button", { name: s.t("Create"), exact: true }));
                const windows = s.app.getByRole("grid", { name: s.t("Maintenance windows") });
                await s.see(windows.getByText(s.t("Checks paused")));
                await s.page.screenshot({ path: "/out/window.png", fullPage: true });
                await s.click(windows.getByRole("button", { name: s.t("End now") }));
                // Ended, it leaves the list of those open or planned.
                await s.app.getByText(s.t("Checks paused")).waitFor({ state: "hidden", timeout: 30_000 });
            },
        },
    ],
};
