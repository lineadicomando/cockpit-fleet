// A damaged database (architecture/maintenance.md, "Integrity"): first among
// what is to be done on the overview, which leads to the System tab, where the
// health says what SQLite found and the way back; a full check asked again;
// the events a rule for everything can tell about (a backup that failed too).
// Data: 'browser.sh setup integrity'.

export default {
    title: "A damaged database",
    start: "#/overview",
    steps: [
        {
            name: "the overview says it first, and leads to the System tab",
            run: async (s) => {
                const item = s.app.getByRole("button", { name: s.t("The database of the controller is damaged") });
                await s.see(item);
                await s.page.screenshot({ path: "/out/overview.png" });
                await s.click(item);
                await s.see(s.app.getByText(s.t("The database is damaged")));
            },
        },
        {
            name: "the health shows what SQLite found, the way back, and a full check",
            run: async (s) => {
                await s.see(s.app.getByText(s.t("Damaged"), { exact: true }));
                await s.see(s.app.getByText(/btreeInitPage|malformed|page \d+/).first());
                await s.see(s.app.getByText(s.t("full check of {{when}}, {{seconds}}", { when: "§", seconds: "" }).split("§")[0].trim(), { exact: false }).first());
                await s.click(s.app.getByRole("button", { name: s.t("Full check") }));
                await s.see(s.app.getByText(s.t("Damaged"), { exact: true }));
                await s.page.screenshot({ path: "/out/system.png", fullPage: true });
            },
        },
        {
            name: "a rule for everything may ask for it, one for an inventory may not",
            run: async (s) => {
                await s.open("#/notifications");
                await s.click(s.app.getByRole("button", { name: s.t("New rule") }));
                await s.see(s.app.getByRole("checkbox", { name: s.t("Could not be backed up") }));
                const damaged = s.app.getByRole("checkbox", { name: s.t("Is found damaged") });
                await s.see(damaged);
                if (await damaged.isDisabled()) throw new Error("disabled for everything");
                await s.page.screenshot({ path: "/out/rule.png" });
                await s.choose(s.app.locator("#rule-scope"), s.t("Runs and checks of an inventory"));
                await s.app.locator("#rule-event-damaged:disabled").waitFor({ timeout: 10_000 });
            },
        },
    ],
};
