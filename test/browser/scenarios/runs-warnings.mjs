// Runs with warnings: the template "tollerante", whose rescue lets pc-02
// pass, launched and shown "With warnings" on its run's page, with the host
// named under the title; found again in the list of runs by that filter and
// among the templates by the outcome of their last run. Then the workflow
// "giro" followed to its end: the run "With warnings", the step that let a
// host pass framed yellow, the one that failed and was handled framed red,
// the steps' summary counting one with warnings; in both themes.
// Data: 'browser.sh setup warnings'.

const fail = text => { throw new Error(text); };
const frameOf = s => s.page.frame({ name: "cockpit1:localhost/fleet" });
const steps = s => s.app.getByRole("list", { name: s.t("Steps") });

// Launched through fleetctl from the plugin's frame, as the page would: its id.
async function launch(s, command, list, key, name) {
    return await frameOf(s).evaluate(async ([command, list, key, name]) => {
        const fleetctl = async (verb, input) => JSON.parse(await window.cockpit.spawn(
            ["sudo", "-n", "-u", "cockpit-fleet", "/usr/libexec/cockpit-fleet/fleetctl", verb], { err: "message" }).input(JSON.stringify(input)));
        const found = (await fleetctl(list, {})).data[key].find(one => one.name === name);
        const input = command === "run.start" ? { template_id: found.id } : { id: found.id };
        return (await fleetctl(command, input)).data.id;
    }, [command, list, key, name]);
}

const warned = s => s.t("With warnings");

export default {
    title: "Runs with warnings",
    start: "#/runs",
    steps: [
        {
            name: "a run whose rescue let a host pass ends with warnings, the host named under its title",
            run: async (s) => {
                const run = await launch(s, "run.start", "template.list", "templates", "tollerante");
                await s.open(`#/runs/${run}`);
                await s.see(s.app.getByText(warned(s), { exact: true }), 90_000);
                await s.see(s.app.getByText("pc-02").first());
                await s.page.screenshot({ path: "/out/run.png" });
            },
        },
        {
            name: "the list of runs filtered by it shows runs with warnings alone",
            run: async (s) => {
                await s.open("#/runs?outcome=warning");
                await s.see(s.app.getByRole("row").filter({ hasText: "tollerante" }).first());
                // Header aside, every row says so; breve and rotta never let anything pass.
                const rows = s.app.getByRole("row").filter({ has: s.app.locator("td") });
                const count = await rows.count();
                const said = await rows.filter({ hasText: warned(s) }).count();
                if (said !== count) fail(`${said} of ${count} rows say ${warned(s)}`);
                for (const other of ["breve", "rotta"]) {
                    if (await rows.filter({ hasText: other }).count()) fail(`a run of ${other} is listed`);
                }
                await s.page.screenshot({ path: "/out/runs.png" });
            },
        },
        {
            name: "the templates filtered by the outcome of their last run: tollerante alone",
            run: async (s) => {
                await s.open("#/templates");
                await s.choose(s.app.getByRole("combobox", { name: s.t("Filter by last run") }), s.t("Last run with warnings"));
                const row = s.app.getByRole("row").filter({ hasText: "tollerante" });
                await s.see(row.getByText(warned(s), { exact: true }));
                for (const other of ["breve", "rotta"]) {
                    if (await s.app.getByRole("row").filter({ hasText: other }).count()) fail(`${other} is listed`);
                }
            },
        },
        {
            name: "the workflow ends with warnings: a step yellow, the failure it handled red, counted in the summary",
            run: async (s) => {
                const run = await launch(s, "workflow.launch", "workflow.list", "workflows", "giro");
                await s.open(`#/runs/${run}`);
                // By its title: a card also says after which step it comes.
                const card = name => steps(s).locator(".pf-v6-c-card").filter({ has: s.app.locator(".pf-v6-c-card__title").getByText(name, { exact: true }) });
                await s.see(card("avvisa").getByText(s.t("Successful"), { exact: true }), 120_000);
                await s.see(s.app.locator("dd").getByText(warned(s), { exact: true }), 30_000);
                await s.see(card("tollera").getByText(warned(s), { exact: true }));
                await s.see(card("rompe").getByText(s.t("Failed"), { exact: true }));
                for (const [name, frame] of [["tollera", "fleet-wf-warning"], ["rompe", "fleet-wf-failed"], ["avvisa", "fleet-wf-successful"]]) {
                    if (!await card(name).evaluate((box, frame) => box.classList.contains(frame), frame)) fail(`${name} is not framed as ${frame}`);
                }
                // PatternFly draws the frame from the card's variable, which app.scss sets.
                const borderOf = name => card(name).evaluate(box => getComputedStyle(box).getPropertyValue("--pf-v6-c-card--BorderColor").trim());
                const border = await borderOf("tollera");
                const plain = await borderOf("avvisa");
                if (!border || border === plain || border === await borderOf("rompe")) fail(`the step with warnings is framed ${border}, as another`);
                const summary = await s.app.locator(".fleet-wf-summary").textContent();
                if (!/1 (with warnings|con avvisi)/.test(summary)) fail(`the summary says: ${summary}`);
                await s.page.screenshot({ path: "/out/workflow.png" });
                await s.page.emulateMedia({ colorScheme: "dark" });
                await s.page.waitForTimeout(1_000);
                await steps(s).screenshot({ path: "/out/workflow-dark.png" });
                await s.page.emulateMedia({ colorScheme: "light" });
            },
        },
    ],
};
