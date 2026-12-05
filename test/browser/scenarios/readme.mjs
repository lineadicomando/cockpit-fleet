// The screenshots of README.md, in the dark theme, at BROWSER_SIZE=1440x900
// and BROWSER_LANG=en: the overview, the problems of the hosts, a host, the
// assets, a template launched with its survey, its run, a workflow's run as a
// graph, the runs with one waiting for approval, a playbook in the editor.
// Into it-results/browser/readme/, then copied to docs/screenshots/ by hand.
// Data: 'browser.sh setup readme'.

const row = (s, name) => s.app.getByRole("row").filter({ hasText: name });
const frameOf = s => s.page.frame({ name: "cockpit1:localhost/fleet" });

// What moves (a spinner, a caret, a tooltip) settled, then the shot.
async function shot(s, name) {
    await s.page.mouse.move(0, 0);
    await s.page.waitForTimeout(1500);
    await s.page.screenshot({ path: `/out/${name}.png` });
}

export default {
    title: "The screenshots of the README",
    start: "#/overview",
    steps: [
        {
            name: "the dark theme",
            run: async (s) => {
                await s.page.emulateMedia({ colorScheme: "dark" });
                await s.refresh();
                if (!await frameOf(s).evaluate(() => document.documentElement.classList.contains("pf-v6-theme-dark")))
                    throw new Error("the theme is not dark");
            },
        },
        {
            name: "the overview",
            run: async (s) => {
                await s.see(s.app.getByRole("heading", { name: s.t("State of the checks") }));
                await shot(s, "overview");
            },
        },
        {
            name: "the problems of the hosts",
            run: async (s) => {
                await s.section("Nodes", "Hosts");
                await s.see(s.app.getByRole("gridcell", { name: "files-01", exact: true }).first());
                await shot(s, "hosts");
            },
        },
        {
            name: "a host",
            run: async (s) => {
                await s.click(s.app.getByRole("button", { name: "files-01", exact: true }).first());
                await s.see(s.app.getByRole("heading", { name: "files-01" }).first());
                await shot(s, "host");
            },
        },
        {
            name: "the assets",
            run: async (s) => {
                await s.section("Nodes", "Assets");
                await s.see(s.app.getByRole("gridcell", { name: "db-01", exact: true }).first());
                await shot(s, "assets");
            },
        },
        {
            name: "a template launched with its survey",
            run: async (s) => {
                await s.section("Automation", "Job templates");
                await s.click(row(s, "Deploy the site").getByRole("button", { name: s.t("Launch"), exact: true }));
                const dialog = s.app.getByRole("dialog");
                const version = dialog.getByLabel("Version");
                await s.see(version);
                await version.fill("2.5.0");
                await dialog.getByLabel("Environment").selectOption("production").catch(() => {});
                await shot(s, "launch");
                await s.click(dialog.getByRole("button", { name: s.t("Cancel"), exact: true }));
            },
        },
        {
            name: "a run",
            run: async (s) => {
                await s.section("Automation", "Runs");
                // The last is the one launched alone, the first a step of the workflow.
                await s.click(s.app.getByRole("button", { name: "Deploy the site", exact: true }).last());
                await s.see(s.app.getByText(/Point current at the release/).first(), 60_000);
                await s.app.getByRole("button", { name: s.t("All runs") }).or(s.app.getByRole("link", { name: s.t("All runs") }))
                    .first().scrollIntoViewIfNeeded();
                await shot(s, "run");
            },
        },
        {
            name: "a workflow's run as a graph",
            run: async (s) => {
                await s.section("Automation", "Runs");
                await s.click(s.app.getByRole("button", { name: "Release", exact: true }).first());
                await s.see(s.app.locator(".fleet-wfg"));
                await shot(s, "workflow");
            },
        },
        {
            name: "the runs, one waiting for approval",
            run: async (s) => {
                await s.section("Automation", "Runs");
                await s.see(s.app.getByText(s.t("Waiting for approval")).first());
                await shot(s, "runs");
            },
        },
        {
            name: "a playbook in the editor",
            run: async (s) => {
                await s.section("Resources", "Projects");
                await s.click(s.app.getByRole("button", { name: "site", exact: true }).first());
                await s.click(s.app.getByText("deploy.yml", { exact: true }).first());
                await s.see(s.app.getByText("Point current at the release").first());
                await shot(s, "editor");
            },
        },
    ],
};
