// The archive of old rows in the System tab (architecture/maintenance.md,
// "The archive"): its size and files, how long each table stays in the
// database, a file downloaded as it is, one deleted once confirmed.
// Data: 'browser.sh setup archive'.

import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";

const section = (s) => s.app.getByRole("grid", { name: s.t("Archive") });
const row = (s, path) => section(s).getByRole("row").filter({ has: s.app.getByRole("button", { name: s.t("Download {{name}}", { name: path }) }) });

export default {
    title: "The archive",
    start: "#/system",
    steps: [
        {
            name: "its size, its three files by month and content, the days of each table",
            run: async (s) => {
                await s.see(section(s));
                // "N KB in 3 files": the plural is i18next's, not s.t()'s.
                const archived = s.app.locator(".pf-v6-c-description-list__group").filter({ hasText: s.t("Archived") });
                await s.see(archived.getByText(/\b3\b/));
                const kept = `${s.t("Runs")}: ${s.t("{{days}} days", { days: 365 })}`;
                await s.see(s.app.getByText(kept, { exact: false }));
                await s.see(row(s, "audit-2020-02.jsonl.gz").getByText(s.t("Audit records")));
                await s.see(row(s, "audit-2020-01.jsonl.gz").getByText("2020-01"));
                await s.see(row(s, "runs-2020-01.jsonl.gz").getByText(s.t("Runs"), { exact: true }));
                await s.page.screenshot({ path: "/out/archive.png", fullPage: true });
            },
        },
        {
            name: "a file downloaded holds the rows of its month",
            run: async (s) => {
                const download = s.page.waitForEvent("download");
                await s.click(s.app.getByRole("button", { name: s.t("Download {{name}}", { name: "audit-2020-01.jsonl.gz" }) }));
                const file = await download;
                if (file.suggestedFilename() !== "audit-2020-01.jsonl.gz") throw new Error(`downloaded as ${file.suggestedFilename()}`);
                await file.saveAs("/out/audit-2020-01.jsonl.gz");
                const rows = gunzipSync(readFileSync("/out/audit-2020-01.jsonl.gz")).toString().trim().split("\n").map(JSON.parse);
                if (rows.length !== 2 || rows.some(r => r.user !== "vecchio")) throw new Error(`rows: ${JSON.stringify(rows)}`);
            },
        },
        {
            name: "a file deleted once confirmed, the others left",
            run: async (s) => {
                await s.click(s.app.getByRole("button", { name: s.t("Delete {{name}}", { name: "runs-2020-01.jsonl.gz" }) }));
                const dialog = s.app.getByRole("dialog");
                await s.see(dialog.getByText(s.t("The rows it holds are no longer anywhere else: they are lost with it.")));
                await s.page.screenshot({ path: "/out/delete.png" });
                await s.click(dialog.getByRole("button", { name: s.t("Delete"), exact: true }));
                await row(s, "runs-2020-01.jsonl.gz").waitFor({ state: "detached", timeout: 30_000 });
                await s.see(row(s, "audit-2020-01.jsonl.gz"));
                await s.see(row(s, "audit-2020-02.jsonl.gz"));
            },
        },
    ],
};
