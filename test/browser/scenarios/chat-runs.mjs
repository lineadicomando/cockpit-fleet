// The output of the runs the assistant launched, beside the conversation:
// closed at first, opened and resized by mouse and by keyboard, the run
// launched last followed until another is chosen, as it was left after a
// reload, and not offered on a narrow frame; a workflow's steps down the
// panel, with the output of the step running, then of the one that failed. The agent is that of the tests,
// which launches what it is told. Data: 'browser.sh setup chat-runs'.

const button = (s, name) => s.app.getByRole("button", { name: s.t(name), exact: true });
const box = s => s.app.getByRole("textbox", { name: s.t("Message"), exact: true });
const panel = s => s.app.getByRole("region", { name: s.t("Output of the runs"), exact: true });
const toggle = s => button(s, "Output of the runs");
const output = s => panel(s).locator(".fleet-log");
const splitter = s => panel(s).getByRole("separator");
const choice = s => panel(s).getByRole("combobox", { name: s.t("Run shown") });
const frameOf = s => s.page.frame({ name: "cockpit1:localhost/fleet" });
const fail = text => { throw new Error(text); };
const widthOf = async locator => Math.round((await locator.boundingBox()).width);

async function start(s) {
    // The risks of the profile, accepted once per account.
    await s.see(button(s, "Start the assistant"));
    const accept = s.app.locator("#chat-accept");
    if (await accept.isVisible()) await accept.check();
    await s.click(button(s, "Start the assistant"));
    await s.see(box(s));
}

// The frame of the plugin this wide: Cockpit's menu takes the rest.
async function frameWidth(s, width) {
    const now = await frameOf(s).evaluate(() => window.innerWidth);
    const size = s.page.viewportSize();
    await s.page.setViewportSize({ width: size.width + width - now, height: size.height });
    await s.page.waitForTimeout(500);
    const got = await frameOf(s).evaluate(() => window.innerWidth);
    if (Math.abs(got - width) > 2) fail(`a frame ${got} pixels wide, not ${width}`);
}

// What the agent is told to launch, by the name of the tool that does.
async function launch(s, template) {
    const tool = await frameOf(s).evaluate(async name => {
        const answer = await window.cockpit.spawn(["sudo", "-n", "-u", "cockpit-fleet", "/usr/libexec/cockpit-fleet/fleetctl", "mcp.tools"], { err: "message" }).input("{}");
        return JSON.parse(answer).data.tools.map(one => one.name).find(one => one.startsWith(`launch_${name}_`));
    }, template);
    await box(s).fill(`call ${tool} {}`);
    await s.page.keyboard.press("Enter");
    await s.page.waitForTimeout(1_000);  // the buttons of a question wait a little
    await s.click(button(s, "Allow once"));
    await s.see(s.app.getByText(`${tool} answered.`));
}

// The workflow of this name launched by the agent, on its own inventory.
async function launchWorkflow(s, name) {
    const id = await frameOf(s).evaluate(async wanted => {
        const answer = await window.cockpit.spawn(["sudo", "-n", "-u", "cockpit-fleet", "/usr/libexec/cockpit-fleet/fleetctl", "workflow.list"], { err: "message" }).input("{}");
        return JSON.parse(answer).data.workflows.find(one => one.name === wanted).id;
    }, name);
    await box(s).fill(`call workflow_launch {"id": "${id}"}`);
    await s.page.keyboard.press("Enter");
    await s.page.waitForTimeout(1_000);
    await s.click(button(s, "Allow once"));
    await s.see(s.app.getByText("workflow_launch answered."));
}

// The button of the open panel is filled, and its text can be read (4.5:1).
async function filled(s) {
    const [text, back] = await toggle(s).evaluate(one => {
        const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        const rgb = color => { context.clearRect(0, 0, 1, 1); context.fillStyle = color; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data]; };
        const label = one.querySelector(".pf-v6-c-button__text") ?? one;
        return [rgb(getComputedStyle(label).color), rgb(getComputedStyle(one).backgroundColor)];
    });
    if (back[3] !== 255) fail("the button is not filled");
    const light = ([r, g, b]) => [r, g, b].map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
        .reduce((sum, c, n) => sum + c * [0.2126, 0.7152, 0.0722][n], 0);
    const [low, high] = [light(text), light(back)].sort((a, b) => a - b);
    const contrast = (high + 0.05) / (low + 0.05);
    console.log(`  button: text ${text.slice(0, 3)}, on ${back.slice(0, 3)}, ${contrast.toFixed(1)}:1`);
    if (contrast < 4.5) fail("its text cannot be read");
}

// The page does not scroll, the message box and the panel are in the window.
async function fits(s) {
    const found = await frameOf(s).evaluate(() => {
        const main = document.querySelector(".pf-v6-c-page__main");
        const bottom = one => Math.round(document.querySelector(one)?.getBoundingClientRect().bottom ?? 0);
        const right = one => Math.round(document.querySelector(one)?.getBoundingClientRect().right ?? 0);
        return {
            over: main.scrollHeight - main.clientHeight, height: window.innerHeight, width: window.innerWidth,
            chat: bottom(".fleet-chat textarea"), panel: bottom(".fleet-chat-run-panel .fleet-log"), right: right(".fleet-chat-run-panel"),
        };
    });
    if (found.over > 1 || found.chat > found.height || found.panel > found.height || found.right > found.width) fail(`it does not fit: ${JSON.stringify(found)}`);
}

async function outputAtEnd(s) {
    const left = await output(s).evaluate(log => log.scrollHeight - log.scrollTop - log.clientHeight);
    if (left > 40) fail(`the output is ${left} pixels from its end`);
}

export default {
    title: "The output of the runs beside the chat",
    start: "#/chat",
    steps: [
        {
            name: "closed at first; open with no run, it says so",
            run: async (s) => {
                await start(s);
                await frameWidth(s, 1600);
                await s.see(toggle(s));
                if (await panel(s).count()) fail("the panel is open");
                await s.type(box(s), "being written");
                await s.click(toggle(s));
                await s.see(panel(s).getByText(s.t("No run yet")));
                if (await box(s).inputValue() !== "being written") fail("what was being written is lost");
                await s.page.screenshot({ path: "/out/empty.png" });
            },
        },
        {
            name: "a run launched is followed as it writes, unless scrolled up",
            run: async (s) => {
                await launch(s, "slow");
                await s.see(output(s).getByText(/slow step 12 of 40/), 60_000);
                await outputAtEnd(s);
                await fits(s);
                await s.page.screenshot({ path: "/out/running.png" });
                const high = await output(s).evaluate(log => log.scrollHeight > log.clientHeight);
                if (high) {
                    await output(s).hover();
                    await s.page.mouse.wheel(0, -2000);
                    await s.page.waitForTimeout(4_000);
                    if (await output(s).evaluate(log => log.scrollTop) > 2) fail("scrolled up, it moved");
                } else console.log("  the output is not higher than its box yet");
            },
        },
        {
            name: "another launched takes its place and stays once ended; the first can be chosen",
            run: async (s) => {
                await launch(s, "short");
                await s.see(output(s).getByText(/short done/).first(), 60_000);
                await s.page.waitForTimeout(6_000);  // the runs of the conversation are asked for again
                await s.see(output(s).getByText(/short done/).first());
                await s.choose(choice(s), "slow");
                const end = output(s).getByText(/slow done/);
                await s.see(end, 90_000);
                await s.see(panel(s).getByText(s.t("Successful"), { exact: true }));
                await s.page.screenshot({ path: "/out/chosen.png" });
                // Cockpit's theme follows the browser's, unless told otherwise.
                await s.page.emulateMedia({ colorScheme: "dark" });
                await s.page.waitForTimeout(1_000);
                if (!await frameOf(s).evaluate(() => document.documentElement.classList.contains("pf-v6-theme-dark"))) fail("the theme is not dark");
                await filled(s);
                await s.page.screenshot({ path: "/out/dark.png" });
                await s.page.emulateMedia({ colorScheme: "light" });
                await s.page.waitForTimeout(1_000);
                await filled(s);
            },
        },
        {
            name: "the splitter is dragged, and moved by the arrows",
            run: async (s) => {
                const before = await widthOf(panel(s));
                const at = await splitter(s).boundingBox();
                await s.page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
                await s.page.mouse.down();
                await s.page.mouse.move(at.x - 120, at.y + at.height / 2, { steps: 8 });
                await s.page.mouse.up();
                const dragged = await widthOf(panel(s));
                if (dragged < before + 80) fail(`dragged, it went from ${before} to ${dragged}`);
                await splitter(s).focus();
                for (let n = 0; n < 4; n++) await s.page.keyboard.press("ArrowRight");
                const moved = await widthOf(panel(s));
                if (Math.abs(dragged - 20 - moved) > 4) fail(`by the arrows it went from ${dragged} to ${moved}`);
                await fits(s);
                console.log(`  ${before}, dragged ${dragged}, by the arrows ${moved} pixels`);
            },
        },
        {
            name: "after a reload it is open and as wide as it was left",
            run: async (s) => {
                const before = await widthOf(panel(s));
                await s.page.waitForTimeout(2_000);
                await s.refresh();
                await start(s);
                await s.see(panel(s));
                const after = await widthOf(panel(s));
                if (Math.abs(after - before) > 2) fail(`it was ${before} pixels wide, it is ${after}`);
            },
        },
        {
            name: "at 1200 pixels it fits, narrower it is not offered, wider it comes back",
            run: async (s) => {
                await launch(s, "short");
                await s.see(output(s).getByText(/short done/).first(), 60_000);
                // As wide as it goes, on a frame that has the room.
                await frameWidth(s, 2200);
                const at = await splitter(s).boundingBox();
                await s.page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
                await s.page.mouse.down();
                await s.page.mouse.move(at.x - 1200, at.y + at.height / 2, { steps: 8 });
                await s.page.mouse.up();
                for (const width of [2200, 1200]) {
                    await frameWidth(s, width);
                    await s.see(panel(s));
                    await fits(s);
                    const chat = await widthOf(s.app.locator(".fleet-chat-log"));
                    const beside = await widthOf(panel(s));
                    console.log(`  ${width}: conversation ${chat}, panel ${beside}`);
                    if (chat < 500 || beside < 380) fail("too narrow");
                    await s.page.screenshot({ path: `/out/${width}.png` });
                }
                await frameWidth(s, 1190);
                await panel(s).waitFor({ state: "detached" });
                if (await toggle(s).count()) fail("it is offered on a narrow frame");
                await fits(s);
                await frameWidth(s, 1600);
                await s.see(panel(s));
            },
        },
        {
            name: "a workflow: its steps down the panel, the step running followed, then the one that failed; another chosen in place",
            run: async (s) => {
                await launchWorkflow(s, "chain");
                const steps = panel(s).getByRole("list", { name: s.t("Steps") });
                const stepButton = name => steps.getByRole("button", { name, exact: true });
                const heading = name => panel(s).getByText(s.t("Output of {{step}}", { step: name }), { exact: true });
                await s.see(heading("verify"), 60_000);
                await s.see(output(s).getByText(/medium step \d of 8/).first(), 30_000);
                if (await steps.locator("[aria-current=step]").count() !== 1) fail("no step is marked as running");
                // Down, as the panel is narrower than four columns: all the steps in its width.
                const box = await panel(s).boundingBox();
                for (const name of ["prepare", "verify", "repair", "optimize"]) {
                    const card = steps.locator(".pf-v6-c-card").filter({ hasText: name });
                    const at = await card.boundingBox();
                    if (at.x < box.x || at.x + at.width > box.x + box.width + 1) fail(`${name} is cut off`);
                }
                const across = await steps.evaluate(list => getComputedStyle(list).flexDirection);
                if (across !== "column") fail(`the layers go ${across}`);
                await fits(s);
                await s.page.screenshot({ path: "/out/workflow-running.png" });
                await s.see(heading("repair"), 90_000);
                await s.see(output(s).getByText(/broken as expected/).first(), 60_000);
                await s.see(panel(s).getByText(s.t("Resume from the failed steps")), 30_000);
                await s.see(heading("repair"));
                await s.page.screenshot({ path: "/out/workflow-failed.png" });
                await s.click(stepButton("prepare"));
                await s.see(heading("prepare"));
                await s.see(output(s).getByText(/short done/).first());
                if (!s.page.url().includes("chat")) fail("a step's name left the chat");
                await s.click(button(s, "Follow the workflow"));
                await s.see(heading("repair"));
                // Wide enough for its four layers, they go across.
                await frameWidth(s, 2200);
                const at = await splitter(s).boundingBox();
                await s.page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
                await s.page.mouse.down();
                await s.page.mouse.move(at.x - 1200, at.y + at.height / 2, { steps: 8 });
                await s.page.mouse.up();
                const wide = await widthOf(panel(s));
                const wideAcross = await steps.evaluate(list => getComputedStyle(list).flexDirection);
                console.log(`  panel ${wide} pixels: the layers go ${wideAcross}`);
                if (wide > 1150 && wideAcross !== "row") fail("wide enough, the layers still go down");
                await s.page.screenshot({ path: "/out/workflow-wide.png" });
                await frameWidth(s, 1600);
            },
        },
        {
            name: "closed by the keyboard, the focus goes back to its button and it stays closed",
            run: async (s) => {
                await button(s, "Close the output of the runs").focus();
                await s.page.keyboard.press("Enter");
                await panel(s).waitFor({ state: "detached" });
                if (!await toggle(s).evaluate(one => one === document.activeElement)) fail("the focus is elsewhere");
                if (await toggle(s).getAttribute("aria-expanded") !== "false") fail("the button says it is open");
                await s.page.waitForTimeout(2_000);
                await s.refresh();
                await start(s);
                if (await panel(s).count()) fail("it opened again");
            },
        },
    ],
};
