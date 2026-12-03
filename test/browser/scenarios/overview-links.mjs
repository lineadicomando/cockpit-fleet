// Each figure of the Overview can be found again (docs/decisions.md,
// "Overview: figures that can be found again"): its link opens the list it
// counts, filtered, the filter shown, the list's total the figure.
// Data: 'browser.sh setup checks' (two weeks of runs and problems).

const card = (s, title) => s.app.locator(".pf-v6-c-card").filter({ has: s.app.getByRole("heading", { name: s.t(title), exact: true }) });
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
                await s.see(s.app.getByText(s.t("Status: {{status}}", { status: s.t("Failed or error") })));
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
                await s.see(s.app.getByText(s.t("Job template: {{name}}", { name })));
                await s.see(s.app.getByText(s.t("Shown: {{shown}} of {{total}}", { shown: Math.min(failed, 50), total: failed })));
            },
        },
    ],
};
