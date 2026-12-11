// The screenshots of the assistant in README.md, in the dark theme, at
// BROWSER_SIZE=1920x1080 (the panel of the runs' output wants a wide frame)
// and BROWSER_LANG=en: a template launched and followed beside the
// conversation, then a workflow. The agent is a real one, logged in to its
// model as BROWSER_USER (docs/chat.md): what it answers differs each time,
// so look at the shots before taking them. Into
// it-results/browser/readme-chat/, then copied to docs/screenshots/ by hand.
// Data: 'browser.sh setup readme', on a lab VM.

const button = (s, name) => s.app.getByRole("button", { name: s.t(name), exact: true });
const box = s => s.app.getByRole("textbox", { name: s.t("Message"), exact: true });
const panel = s => s.app.getByRole("region", { name: s.t("Output of the runs"), exact: true });
const frameOf = s => s.page.frame({ name: "cockpit1:localhost/fleet" });
const ANSWER_MS = 300_000;

// A message sent, each launch it asks about allowed once, until its answer
// ends ("Stop" gone) and the runs it launched have ended.
async function ask(s, text) {
    await box(s).fill(text);
    await s.page.keyboard.press("Enter");
    await s.see(button(s, "Stop"));
    const deadline = Date.now() + ANSWER_MS;
    for (;;) {
        if (Date.now() > deadline) throw new Error("no answer in time");
        const allow = button(s, "Allow once");
        if (await allow.isVisible().catch(() => false)) {
            await s.page.waitForTimeout(1_000);  // the buttons of a question wait a little
            await allow.click();
        } else if (!await button(s, "Stop").isVisible().catch(() => false)) {
            return;
        }
        await s.page.waitForTimeout(1_000);
    }
}

async function shot(s, name) {
    await s.page.mouse.move(0, 0);
    await s.page.waitForTimeout(2_000);
    await s.page.screenshot({ path: `/out/${name}.png` });
}

export default {
    title: "The screenshots of the assistant in the README",
    start: "#/chat",
    steps: [
        {
            name: "the dark theme, the assistant started",
            run: async (s) => {
                await s.page.emulateMedia({ colorScheme: "dark" });
                await s.refresh();
                if (!await frameOf(s).evaluate(() => document.documentElement.classList.contains("pf-v6-theme-dark")))
                    throw new Error("the theme is not dark");
                // The risks of the profile, accepted once per account.
                await s.see(button(s, "Start the assistant"));
                const accept = s.app.locator("#chat-accept");
                if (await accept.isVisible()) await accept.check();
                await s.click(button(s, "Start the assistant"));
                await s.see(box(s), 120_000);
            },
        },
        {
            name: "a template launched and followed beside the conversation",
            run: async (s) => {
                await ask(s, "Deploy version 2.5.0 of the site to production and restart the application,"
                    + " then tell me in two lines how it went.");
                if (!await panel(s).isVisible().catch(() => false)) await s.click(button(s, "Output of the runs"));
                await s.see(panel(s).getByText(/PLAY RECAP/).first(), 120_000);
                await shot(s, "chat-run");
            },
        },
        {
            name: "a workflow launched, its steps down the panel",
            run: async (s) => {
                // In a conversation of its own: after the deploy above, the
                // assistant rightly asks before a workflow that deploys 2.4.0.
                await s.click(button(s, "New conversation"));
                await s.see(box(s));
                await ask(s, "Run the workflow Release as it is defined, wait for it to end and give me"
                    + " a short summary of its steps.");
                await s.see(panel(s).getByText("Clean up old releases").first(), 120_000);
                await shot(s, "chat-workflow");
            },
        },
    ],
};
