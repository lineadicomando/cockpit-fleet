// Long lists drawn a page at a time (architecture/interface.md, "Long
// lists"): the host keys, the hosts, the assets, a check's hosts and the
// hosts of the inventory opened in Inventories, of an inventory of 120, 50 rows a page; the head of the host keys selects the page, a link every
// host that matches; a filter goes back to the first page; Back from a
// host finds the hosts and the assets filtered, on the page left.
// Data: 'browser.sh setup lists'.

// The rows of a table that are hosts: in the host keys, those that can be
// selected (one closed by its keys has a second row, hidden).
function rows(s, name) {
    const table = s.app.getByRole("grid", { name: s.t(name) });
    if (name === "Trusted host keys") return table.getByRole("checkbox", { name: new RegExp(`^${s.t("Select {{name}}", { name: "192\\.0\\.2" })}`) });
    // A host of a check has a second row, its details.
    if (name === "On its hosts") return table.getByRole("button", { name: /^pc\d{3}$/ });
    return table.locator(":scope > tbody > tr:visible");
}

async function count(s, name, wanted) {
    const found = rows(s, name);
    await s.see(s.app.getByRole("grid", { name: s.t(name) }));
    for (let tries = 0; tries < 50; tries++) {
        if (await found.count() === wanted) return;
        await s.page.waitForTimeout(200);
    }
    throw new Error(`${name}: ${await found.count()} rows, not ${wanted}`);
}

export default {
    title: "Long lists of hosts",
    start: "#/hostkeys",
    steps: [
        {
            name: "the host keys, 50 a page; the next page goes on from the 51st",
            run: async (s) => {
                await count(s, "Trusted host keys", 50);
                await s.see(s.app.getByText("192.0.2.50", { exact: true }));
                await s.page.screenshot({ path: "/out/hostkeys.png" });
                await s.click(s.app.getByRole("button", { name: s.t("Go to the next page") }).first());
                await s.see(s.app.getByText("192.0.2.51", { exact: true }));
                await count(s, "Trusted host keys", 50);
            },
        },
        {
            name: "the head selects the page, the link every host that matches",
            run: async (s) => {
                await s.click(s.app.getByRole("checkbox", { name: s.t("Select the page") }));
                const all = s.app.getByRole("button", { name: /120/ });
                await s.see(all);
                await s.page.screenshot({ path: "/out/hostkeys-page-selected.png" });
                await s.click(all);
                await s.see(s.app.getByText(/120/).first());
                await s.click(s.app.getByRole("button", { name: s.t("Clear the selection") }));
            },
        },
        {
            name: "a filter goes back to the first page; a closed inventory is one row",
            run: async (s) => {
                await s.type(s.app.getByRole("textbox", { name: s.t("Filter hosts") }), "192.0.2.1");
                await s.see(s.app.getByText("192.0.2.1", { exact: true }));
                await count(s, "Trusted host keys", 32);
                await s.click(s.app.getByRole("button", { name: s.t("Clear all filters") }).first());
                await s.click(s.app.getByRole("button", { name: s.t("Inventory"), exact: true }));
                await s.click(s.app.getByRole("button", { name: "office" }).first());
                await count(s, "Trusted host keys", 0);
                await s.see(s.app.getByRole("checkbox", { name: s.t("Select {{name}}", { name: "office" }) }));
                await s.page.screenshot({ path: "/out/hostkeys-closed.png" });
                await s.click(s.app.getByRole("button", { name: s.t("Host"), exact: true }));
            },
        },
        {
            name: "the hosts, 50 a page, the last page the rest",
            run: async (s) => {
                await s.section("Nodes", "Hosts");
                await s.click(s.app.getByRole("button", { name: s.t("Hosts"), exact: true }));
                await count(s, "Hosts", 50);
                await s.page.screenshot({ path: "/out/hosts.png" });
                await s.click(s.app.getByRole("button", { name: s.t("Go to the last page") }).first());
                await count(s, "Hosts", 20);
                await s.page.screenshot({ path: "/out/hosts-last.png", fullPage: true });
            },
        },
        {
            name: "Back from a host finds the hosts on the page left",
            run: async (s) => {
                await s.click(rows(s, "Hosts").first().getByRole("button").first());
                await s.click(s.app.getByRole("button", { name: s.t("Back") }));
                await count(s, "Hosts", 20);
            },
        },
        {
            name: "the assets, 100 a page once chosen, kept",
            run: async (s) => {
                await s.section("Nodes", "Assets");
                await count(s, "Assets", 50);
                await s.click(s.app.getByRole("button", { name: s.t("Items per page") }).first());
                await s.click(s.app.getByRole("menuitem", { name: /100/ }));
                await count(s, "Assets", 100);
                await s.page.screenshot({ path: "/out/assets.png" });
                await s.refresh();
                await count(s, "Assets", 100);
            },
        },
        {
            name: "Back from a host finds the assets filtered, on the page left",
            run: async (s) => {
                await s.click(s.app.getByRole("button", { name: s.t("Checks"), exact: true }));
                await s.click(s.app.getByRole("menuitem", { name: new RegExp(`^${s.t("Some turned on")}`) }));
                await s.page.keyboard.press("Escape");
                await s.click(s.app.getByRole("button", { name: s.t("Go to the next page") }).first());
                await count(s, "Assets", 20);
                await s.click(rows(s, "Assets").first().getByRole("button").first());
                await s.click(s.app.getByRole("button", { name: s.t("Back") }));
                await count(s, "Assets", 20);
                await s.see(s.app.getByText(s.t("Some turned on")).first());
                await s.page.screenshot({ path: "/out/assets-back.png" });
            },
        },
        {
            name: "the hosts of a check, 50 a page, the pages beside the filter",
            run: async (s) => {
                await s.section("Nodes", "Checks");
                await s.click(s.app.getByRole("button", { name: "ping", exact: true }).first());
                await count(s, "On its hosts", 50);
                await s.see(s.app.getByRole("heading", { name: s.t("On its hosts") }));
                await s.page.screenshot({ path: "/out/check-hosts.png" });
                await s.type(s.app.getByRole("textbox", { name: s.t("Filter hosts") }), "pc1");
                await count(s, "On its hosts", 21);
            },
        },
        {
            name: "the hosts of an inventory opened in its row, 50 a page, filtered",
            run: async (s) => {
                await s.section("Resources", "Inventories");
                await s.click(s.app.getByRole("button", { name: s.t("State"), exact: true }));
                await s.click(s.app.getByRole("menuitem", { name: new RegExp(`^${s.t("Read")}`) }));
                await s.see(s.app.getByText(s.t("Shown: {{shown}} of {{total}}", { shown: 1, total: 1 })));
                await s.page.keyboard.press("Escape");
                await s.click(s.app.getByRole("button", { name: s.t("Details") }).first());
                await count(s, "Hosts", 50);
                await s.page.screenshot({ path: "/out/inventory-hosts.png" });
                await s.type(s.app.getByRole("textbox", { name: s.t("Filter hosts") }), "pc11");
                await count(s, "Hosts", 10);
                await s.see(s.app.getByText(s.t("Shown: {{shown}} of {{total}}", { shown: 10, total: 120 })));
            },
        },
    ],
};
