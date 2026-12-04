import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import { ensureInspirationListColumns, backfillInspirationSummaries } from "./management-store.mjs";
import { backfillReverseListText } from "./reverse-prompt/storage.mjs";

const sourceDir = new URL("../data/", import.meta.url).pathname;
const outputDir = new URL("../outputs/loading-migration-rehearsal/", import.meta.url).pathname;
const names = ["hitflare.sqlite","hitflare-workspace.sqlite","hitflare-generations.sqlite","hitflare-agent.sqlite","hitflare-reverse-prompt.sqlite","hitflare-canvases.sqlite"];

async function copyDatabase(name) {
    const source = new DatabaseSync(join(sourceDir, name), { readOnly: true });
    const destination = join(outputDir, name);
    try { await backup(source, destination); }
    finally { source.close(); }
    return destination;
}

function inventory(path) {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
        const version = db.prepare("PRAGMA user_version").get().user_version;
        const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name);
        const counts = Object.fromEntries(tables.map(table => [table, db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count]));
        return { version, counts };
    } finally { db.close(); }
}

await mkdir(outputDir, { recursive: true });
const before = {};
for (const name of names) before[name] = inventory(await copyDatabase(name));
const copyPath = join(outputDir, "hitflare-workspace.sqlite");
const copy = new DatabaseSync(copyPath);
let migrated = 0;
try {
    copy.exec("BEGIN");
    copy.exec("CREATE TABLE IF NOT EXISTS inspiration_covers(tenant_id TEXT NOT NULL,source_id TEXT NOT NULL,item_id TEXT NOT NULL,source_url TEXT NOT NULL,status TEXT NOT NULL,error TEXT NOT NULL,path TEXT NOT NULL,bytes INTEGER NOT NULL,etag TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(tenant_id,source_id,item_id))");
    ensureInspirationListColumns(copy);
    migrated = backfillInspirationSummaries(copy);
    copy.exec("PRAGMA user_version=5");
    copy.exec("COMMIT");
    const rows = copy.prepare("SELECT item_id, payload_json, preview, tags_json, description, template_id, item_created_at FROM inspiration_items").all();
    let mismatches = 0;
    for (const row of rows) {
        const item = JSON.parse(row.payload_json);
        const description = String(item.description || "");
        const preview = (description || String(item.prompt || "")).slice(0, 120);
        const tags = JSON.stringify(Array.isArray(item.tags) ? item.tags : []);
        if (row.preview !== preview || row.preview.length > 120 || row.tags_json !== tags || row.description !== description || row.template_id !== (item.template_id || item.templateId || "") || row.item_created_at !== (item.created_at || item.createdAt || "") || typeof item.prompt !== "string") mismatches += 1;
    }
    const listSql = copy.prepare("SELECT source_id, item_id, title, category, preview, tags_json, description, template_id, item_created_at FROM inspiration_items ORDER BY position LIMIT 20").all();
    if (listSql.some(row => Object.hasOwn(row, "payload_json") || Object.hasOwn(row, "prompt"))) throw new Error("列表查询带出了正文");
    const report = { programVersion: (await readFile(new URL("../VERSION", import.meta.url))).toString().trim(), sourceUntouched: true, before, migrated, mismatches, afterVersion: copy.prepare("PRAGMA user_version").get().user_version, itemCount: rows.length, promptStillStored: rows.every(row => JSON.parse(row.payload_json).prompt) };
    if (mismatches || report.afterVersion !== 5 || report.itemCount !== before["hitflare-workspace.sqlite"].counts.inspiration_items) throw new Error(`演练校验失败 ${JSON.stringify(report)}`);
    const reversePath = join(outputDir, "hitflare-reverse-prompt.sqlite");
    const reverse = new DatabaseSync(reversePath);
    let reverseCount = 0;
    try {
        reverse.exec("BEGIN");
        reverseCount = backfillReverseListText(reverse);
        reverse.exec("PRAGMA user_version=3");
        reverse.exec("COMMIT");
        const listed = reverse.prepare("SELECT id, list_text FROM reverse_prompt_tasks ORDER BY created_at DESC LIMIT 20").all();
        if (listed.some(row => row.list_text.length > 80 || Object.hasOwn(row, "prompt_json"))) throw new Error("反推列表查询带出了正文");
        const prompts = reverse.prepare("SELECT prompt_json FROM reverse_prompt_tasks WHERE prompt_json IS NOT NULL LIMIT 5").all();
        report.reverse = { count: reverseCount, afterVersion: reverse.prepare("PRAGMA user_version").get().user_version, promptStillStored: prompts.every(row => JSON.parse(row.prompt_json)), listReadsPrompt: false };
        if (report.reverse.afterVersion !== 3 || report.reverse.count !== before["hitflare-reverse-prompt.sqlite"].counts.reverse_prompt_tasks) throw new Error(`反推演练失败 ${JSON.stringify(report.reverse)}`);
    } finally { reverse.close(); }
    await writeFile(join(outputDir, "report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
} catch (error) {
    try { copy.exec("ROLLBACK"); } catch {}
    throw error;
} finally { copy.close(); }
