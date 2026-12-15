// The graph of a workflow on its run's page: the workflow "branches", whose six
// steps branch and join again, launched and followed to its end; a card per
// step, none over another, an arrow per link from the side of its step to
// the side of the next, a link three layers long through the places left
// for it; the conditions told in the legend; links waiting while a step
// runs, then six taken and one left; in both themes; the list of
// layers on a frame too narrow for it. Then the same graph as the preview of
// the workflow's form, whose step's name leads to its fields. Data: 'browser.sh setup workflow-graph'.

const fail = text => { throw new Error(text); };
const frameOf = s => s.page.frame({ name: "cockpit1:localhost/fleet" });
const graph = s => s.app.locator(".fleet-wfg");
const steps = s => s.app.getByRole("list", { name: s.t("Steps") });
const STEPS = ["prepare", "verify", "clean", "repair", "alert", "report"];

// The frame of the plugin this wide: Cockpit's menu takes the rest.
async function frameWidth(s, width) {
    const now = await frameOf(s).evaluate(() => window.innerWidth);
    const size = s.page.viewportSize();
    await s.page.setViewportSize({ width: size.width + width - now, height: size.height });
    await s.page.waitForTimeout(500);
}

// The cards and the ends of the arrows, in the graph's own pixels.
async function geometry(s, where = graph(s)) {
    return await where.evaluate(box => {
        const origin = box.getBoundingClientRect();
        const cards = [...box.querySelectorAll(".fleet-wfg-group > li")].map(item => {
            const rect = item.getBoundingClientRect();
            return { name: item.querySelector(".pf-v6-c-card__title")?.textContent ?? "", left: rect.left - origin.left,
                right: rect.right - origin.left, top: rect.top - origin.top, bottom: rect.bottom - origin.top };
        });
        const arrows = [...box.querySelectorAll(".fleet-wfg-arrows .fleet-wfg-link > path")].map(path => {
            const numbers = path.getAttribute("d").match(/-?\d+(\.\d+)?/g).map(Number);
            const length = path.getTotalLength();
            const along = Array.from({ length: 99 }, (_, n) => path.getPointAtLength(length * (n + 1) / 100)).map(point => ({ x: point.x, y: point.y }));
            return { start: { x: numbers[0], y: numbers[1] }, end: { x: numbers.at(-2), y: numbers.at(-1) }, along,
                segments: (path.getAttribute("d").match(/[CL]/g) ?? []).length };
        });
        return { cards, arrows };
    });
}

function checkShape({ cards, arrows }, width = 0) {
    if (cards.length !== 6) fail(`${cards.length} cards`);
    if (width && cards.some(card => card.right > width + 1)) fail("a card is cut off");
    for (const [i, a] of cards.entries()) {
        for (const b of cards.slice(i + 1)) {
            if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) fail(`${a.name} is over ${b.name}`);
        }
    }
    if (arrows.length !== 7) fail(`${arrows.length} arrows`);
    const near = (x, y, card, side) => Math.abs(x - card[side]) < 2 && y > card.top && y < card.bottom;
    for (const arrow of arrows) {
        if (!cards.some(card => near(arrow.start.x, arrow.start.y, card, "right"))) fail(`an arrow starts at ${JSON.stringify(arrow.start)}, by no card`);
        if (!cards.some(card => near(arrow.end.x, arrow.end.y, card, "left"))) fail(`an arrow ends at ${JSON.stringify(arrow.end)}, by no card`);
    }
    // No arrow goes over a card, its ends aside.
    for (const arrow of arrows) {
        for (const point of arrow.along) {
            const over = cards.find(card => point.x > card.left + 4 && point.x < card.right - 4 && point.y > card.top + 4 && point.y < card.bottom - 4);
            if (over) fail(`an arrow goes over ${over.name} at ${Math.round(point.x)}, ${Math.round(point.y)}`);
        }
    }
    // prepare to report: four gaps and three places between.
    if (!arrows.some(arrow => arrow.segments === 7)) fail("no arrow goes through three places");
}

export default {
    title: "The graph of a workflow on its run's page",
    start: "#/workflows",
    steps: [
        {
            name: "the workflow launched, its run's page draws the graph and follows it to its end",
            run: async (s) => {
                const run = await frameOf(s).evaluate(async () => {
                    const fleetctl = async (command, input) => JSON.parse(await window.cockpit.spawn(
                        ["sudo", "-n", "-u", "cockpit-fleet", "/usr/libexec/cockpit-fleet/fleetctl", command], { err: "message" }).input(JSON.stringify(input)));
                    const list = await fleetctl("workflow.list", {});
                    const id = list.data.workflows.find(one => one.name === "branches").id;
                    return (await fleetctl("workflow.launch", { id })).data.id;
                });
                await frameWidth(s, 1600);
                await s.open(`#/runs/${run}`);
                await s.see(graph(s));
                for (const name of STEPS) await s.see(steps(s).getByText(name, { exact: true }));
                // verify takes 8 s: what follows it waits meanwhile.
                const links = state => graph(s).locator(`.fleet-wfg-arrows .fleet-wfg-link.fleet-wfg-${state}`);
                await s.page.waitForTimeout(500);
                if (await links("waiting").count() === 0) fail("no link is waiting while the workflow runs");
                await graph(s).screenshot({ path: "/out/running.png" });
                // The last step ended well: repair failed, alert ran on its failure.
                const card = name => steps(s).locator(".pf-v6-c-card").filter({ hasText: name });
                await s.see(card("report").getByText(s.t("Successful"), { exact: true }), 120_000);
                await s.see(card("repair").getByText(s.t("Failed"), { exact: true }));
                await s.page.waitForTimeout(1_000);
                checkShape(await geometry(s));
                // All taken but prepare's on failure, as prepare succeeded.
                if (await links("taken").count() !== 6 || await links("left").count() !== 1 || await links("waiting").count() !== 0) {
                    fail("not six links taken and one left");
                }
                if (await graph(s).locator(".fleet-wfg-arrows .fleet-wfg-left.fleet-wfg-failure").count() !== 1) fail("the link left is not the one on failure");
                for (const label of ["Taken", "Not taken", "On success", "On failure", "Either way"]) await s.see(s.app.locator(".fleet-wfg-legend").getByText(s.t(label)));
                await graph(s).screenshot({ path: "/out/light.png" });
            },
        },
        {
            name: "in the dark theme the arrows and their marks are drawn the same",
            run: async (s) => {
                await s.page.emulateMedia({ colorScheme: "dark" });
                await s.page.waitForTimeout(1_000);
                if (!await frameOf(s).evaluate(() => document.documentElement.classList.contains("pf-v6-theme-dark"))) fail("the theme is not dark");
                checkShape(await geometry(s));
                await graph(s).screenshot({ path: "/out/dark.png" });
                await s.page.emulateMedia({ colorScheme: "light" });
            },
        },
        {
            name: "on a frame too narrow for its five layers, the list of layers; wide again, the graph",
            run: async (s) => {
                await frameWidth(s, 1000);
                await graph(s).waitFor({ state: "detached" });
                await s.see(steps(s));
                if (await s.app.locator(".fleet-wf-steps").count() !== 1) fail("no list of layers");
                await s.page.screenshot({ path: "/out/narrow.png" });
                await frameWidth(s, 1600);
                await s.see(graph(s));
                checkShape(await geometry(s));
            },
        },
        {
            name: "the form of the workflow previews the same graph, a step's name leading to its fields",
            run: async (s) => {
                await s.open("#/workflows");
                // Listed under its inventory and under each step's own: the first.
                const row = s.app.getByRole("row").filter({ hasText: "branches" }).first();
                await s.click(row.getByRole("button", { name: s.t("Actions") }));
                await s.click(s.app.getByRole("menuitem", { name: s.t("Edit"), exact: true }));
                const dialog = s.app.getByRole("dialog");
                const preview = dialog.locator(".fleet-wfg");
                await s.see(preview);
                const shape = await geometry(s, preview);
                checkShape(shape, await preview.evaluate(box => box.clientWidth));
                for (const label of ["On success", "On failure", "Either way"]) await s.see(dialog.locator(".fleet-wfg-legend").getByText(s.t(label)));
                if (await dialog.locator(".fleet-wfg-legend").getByText(s.t("Taken")).count()) fail("a form takes no link");
                await preview.screenshot({ path: "/out/form.png" });
                await s.click(dialog.getByRole("list", { name: s.t("Steps") }).getByRole("button", { name: "alert", exact: true }));
                const fields = dialog.locator("[id$='-step']").filter({ hasText: s.t("Step {{id}}", { id: "alert" }) });
                await s.page.waitForTimeout(800);
                if (!await fields.evaluate(card => card === document.activeElement)) fail("the fields of alert have not the focus");
                // The step opens, the others stay folded.
                const open = await dialog.locator("[id$='-fold'][aria-expanded='true']").evaluateAll(toggles => toggles.map(toggle => toggle.id));
                if (open.join() !== "wf-alert-fold") fail(`opened: ${open.join() || "none"}`);
                const box = await fields.boundingBox(), seen = await dialog.boundingBox();
                if (box.y < seen.y || box.y > seen.y + seen.height) fail("the fields of alert are not in sight");
                await s.page.screenshot({ path: "/out/form-fields.png" });
                await s.page.emulateMedia({ colorScheme: "dark" });
                await dialog.locator(".fleet-wf").scrollIntoViewIfNeeded();
                await s.page.waitForTimeout(1_000);
                checkShape(await geometry(s, preview));
                await preview.screenshot({ path: "/out/form-dark.png" });
                await s.page.emulateMedia({ colorScheme: "light" });
                await s.click(dialog.getByRole("button", { name: s.t("Cancel"), exact: true }));
            },
        },
    ],
};
