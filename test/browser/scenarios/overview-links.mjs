// Each figure of the Overview can be found again (docs/decisions.md,
// "Overview: figures that can be found again"): its link opens the list it
// counts, filtered, the filter shown, the list's total the figure.
// Data: 'browser.sh setup checks' (two weeks of runs and problems).

const card = (s, title) => s.app.locator(".pf-v6-c-card").filter({ has: s.app.getByRole("heading", { name: s.t(title), exact: true }) });
// A filter in use: a label under the name of its menu.
const chosen = (s, menu, value) => s.app.locator(".pf-v6-c-label-group").filter({ hasText: s.t(menu) }).getByText(value, { exact: true });
const number = (text) => Number((text ?? "").match(/\d+/)?.[0] ?? NaN);
// A count of the list said in a line: "3 problemi aperti", "3 open problems".
const counted = (count, words) => new RegExp(`(^|\\D)${count} (${words})`);

export default {
    title: "Figures of the Overview found again",
    start: "#/overview",
    steps: [
        {
            name: "the open problems are those of the list of problems",
            run: async (s) => {
                const figure = card(s, "Open problems");
                await s.see(figure);
                const open = number(await figure.locator(".pf-v6-c-card__body > div").first().textContent());
                await s.page.screenshot({ path: "/out/overview.png" });
                await s.click(figure.getByRole("button", { name: s.t("Open problems"), exact: true }));
                await s.see(s.app.getByText(counted(open, "problem[ai] apert|open problem")));
                await s.page.screenshot({ path: "/out/problems.png" });
            },
        },
        {
            name: "the failed runs of the window are the runs listed as failed",
            run: async (s) => {
                await s.open("#/overview");
                const link = card(s, "Successful runs").getByRole("button", { name: /fallit|failed/ });
                const failed = number(await link.first().textContent());
                await s.click(link);
                await s.see(chosen(s, "Status", s.t("Failed or error")));
                await s.see(s.app.getByText(s.t("Shown: {{shown}} of {{total}}", { shown: Math.min(failed, 50), total: failed })));
                await s.page.screenshot({ path: "/out/runs.png" });
            },
        },
        {
            name: "a job template that fails most leads to its failed runs",
            run: async (s) => {
                await s.open("#/overview");
                const item = card(s, "Failing most").getByRole("listitem").first();
                const name = (await item.getByRole("button").textContent()).trim();
                const failed = number(await item.locator("small").textContent());
                await s.click(item.getByRole("button"));
                await s.see(chosen(s, "Job template", name));
                await s.see(s.app.getByText(s.t("Shown: {{shown}} of {{total}}", { shown: Math.min(failed, 50), total: failed })));
            },
        },
        {
            name: "each part of a reachability check is its hosts in that state",
            run: async (s) => {
                await s.open("#/overview");
                const row = () => card(s, "Switched on").getByRole("listitem").first();
                await s.see(row());
                await row().scrollIntoViewIfNeeded();
                await s.page.screenshot({ path: "/out/switched-on.png" });
                // "4 of 4 on": how many hosts the check has.
                const total = Number((await row().locator(".pf-v6-u-text-nowrap").textContent()).match(/\d+/g)?.[1] ?? NaN);
                const parts = await row().locator("small").getByRole("button").allTextContents();
                if (parts.length === 0 || parts.map(number).reduce((a, b) => a + b, 0) !== total) {
                    throw new Error(`the parts ${parts.join(", ")} are not the ${total} hosts`);
                }
                for (const [index, part] of parts.entries()) {
                    if (index > 0) await s.open("#/overview");
                    await s.click(row().locator("small").getByRole("button").nth(index));
                    await s.see(s.app.locator(".pf-v6-c-label-group").filter({ hasText: s.t("State") }));
                    await s.see(s.app.getByText(s.t("Shown: {{shown}} of {{total}}", { shown: Math.min(number(part), 50), total })));
                }
                await s.page.screenshot({ path: "/out/check-state.png" });
            },
        },
        {
            name: "come from the menu, a filter chosen on the page finds the same figure",
            run: async (s) => {
                await s.open("#/overview");
                const hosts = number(await card(s, "Hosts").locator(".pf-v6-c-card__body > div").first().textContent());
                await s.open("#/hosts");
                await s.click(s.app.getByRole("button", { name: s.t("Hosts"), exact: true }));
                await s.click(s.app.getByRole("button", { name: new RegExp(`^${s.t("Reachability")}`) }));
                // Every host is reachable, unreachable or not verified yet: the three are all of them.
                const counts = await s.app.getByRole("menuitem").allTextContents();
                const sum = counts.map(number).reduce((a, b) => a + b, 0);
                if (sum !== hosts) throw new Error(`reachability counts ${counts.join(", ")}: ${sum}, not ${hosts}`);
                await s.click(s.app.getByRole("menuitem", { name: new RegExp(s.t("Can be reached")) }).getByRole("checkbox"));
                await s.page.keyboard.press("Escape");
                await s.see(chosen(s, "Reachability", s.t("Can be reached")));
                await s.page.screenshot({ path: "/out/hosts-filter.png" });
            },
        },
    ],
};
