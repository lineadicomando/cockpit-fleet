// The backups of the controller in the System tab (architecture/maintenance.md,
// "Backups"): when they are made and where, the last in the health, one
// downloaded and found to hold the database where a restore puts it, one made
// now; the database compacted. The event of one that fails: scenario system-integrity.
// Data: 'browser.sh setup backup'.

import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";

const table = (s) => s.app.getByRole("grid", { name: s.t("Backups") });
const downloads = (s) => table(s).getByRole("button", { name: new RegExp(`^${s.t("Download {{name}}", { name: "" })}`) });

export default {
    title: "Backups of the controller",
    start: "#/system",
    steps: [
        {
            name: "when and where they are made, the two there, the last in the health",
            run: async (s) => {
                await s.see(table(s));
                await s.see(s.app.getByText(s.t("Every day at {{hour}}:00, the last {{keep}} kept in {{dir}}", { hour: 3, keep: 7, dir: "/var/backups/cockpit-fleet" })));
                if (await downloads(s).count() !== 2) throw new Error(`${await downloads(s).count()} backups listed`);
                await s.see(s.app.getByText(s.t("Made"), { exact: true }).first());
                await s.page.screenshot({ path: "/out/backups.png", fullPage: true });
            },
        },
        {
            name: "one downloaded holds the database where a restore puts it",
            run: async (s) => {
                const download = s.page.waitForEvent("download");
                await s.click(downloads(s).first());
                const file = await download;
                if (!/^cockpit-fleet-\d{8}-\d{6}\.tar\.gz$/.test(file.suggestedFilename())) throw new Error(`downloaded as ${file.suggestedFilename()}`);
                await file.saveAs("/out/backup.tar.gz");
                const tar = gunzipSync(readFileSync("/out/backup.tar.gz")).toString("latin1");
                for (const name of ["var/lib/cockpit-fleet/fleet.db", "etc/cockpit-fleet/config.toml"]) {
                    if (!tar.includes(name)) throw new Error(`${name} is not in it`);
                }
                if (tar.includes("etc/cockpit-fleet/secrets")) throw new Error("the secrets are in it");
            },
        },
        {
            name: "one made now joins the list",
            run: async (s) => {
                await s.click(s.app.getByRole("button", { name: s.t("Back up now") }));
                for (let i = 0; i < 30 && await downloads(s).count() < 3; i++) await s.page.waitForTimeout(1000);
                if (await downloads(s).count() !== 3) throw new Error(`${await downloads(s).count()} backups listed`);
            },
        },
        {
            name: "the database compacted once confirmed",
            run: async (s) => {
                await s.click(s.app.getByRole("button", { name: s.t("Compact"), exact: true }));
                const dialog = s.app.getByRole("dialog");
                await s.see(dialog.getByText(s.t("Compact the database?")));
                await s.page.screenshot({ path: "/out/compact.png" });
                await s.click(dialog.getByRole("button", { name: s.t("Compact"), exact: true }));
                await s.see(s.app.getByText(s.t("Compacted: {{before}} to {{after}} in {{seconds}}", { before: "§", after: "", seconds: "" }).split("§")[0].trim(), { exact: false }));
            },
        },
    ],
};
