import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const copyPath = new URL("../outputs/loading-migration-rehearsal/hitflare-workspace.sqlite", import.meta.url).pathname;
const db = new DatabaseSync(copyPath, { readOnly: true });
const samples = 5;
const time = (label, run) => {
    const values = [];
    for (let index = 0; index < samples; index += 1) {
        const started = performance.now();
        const result = run();
        values.push({ ms: performance.now() - started, bytes: Buffer.byteLength(JSON.stringify(result)) });
    }
    const sorted = values.map(item => item.ms).sort((a, b) => a - b);
    return { label, samples: values, medianMs: sorted[Math.floor(sorted.length / 2)], slowestMs: sorted.at(-1), bytes: values[0].bytes };
};
try {
    const oldQuery = time("payload-parse", () => db.prepare("SELECT payload_json FROM inspiration_items ORDER BY position LIMIT 20").all().map(row => { const item = JSON.parse(row.payload_json); return { id: item.id, title: item.title, preview: String(item.description || item.prompt || "").slice(0, 120) }; }));
    const newQuery = time("summary-columns", () => db.prepare("SELECT source_id, item_id, title, category, preview, tags_json, description, template_id, item_created_at FROM inspiration_items ORDER BY position LIMIT 20").all());
    const report = { note: "本地 SQL 5 次采样，不是 10 Mbps、100 ms 浏览器验收", programVersion: (await readFile(new URL("../VERSION", import.meta.url))).toString().trim(), oldQuery, newQuery };
    await writeFile(join(copyPath, "..", "baseline-sample.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
} finally { db.close(); }
