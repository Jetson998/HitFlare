import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { InputError } from "./catalog.mjs";
import { DEFAULT_TENANT_ID } from "./storage-safety.mjs";
import { validateProviderUrl } from "./provider-network.mjs";
import { previewImage } from "./media-preview.mjs";
import { DERIVED_BUDGET, setDerivedProtector, trimDerived } from "./derived-cache.mjs";

const queue = [];
const seen = new Set();
const controllers = new Set();
let active = 0;
let encoding = 0;
let encodeTail = Promise.resolve();
let db;
let dataDir;
let stopped = false;
const status = { queued: 0, failed: 0, paused: false, used: 0 };

export function coverStatus() { return { ...status, active, encoding, budget: DERIVED_BUDGET, queued: queue.length }; }
export function bindInspirationCovers(database, directory) {
    db = database;
    dataDir = directory;
    stopped = false;
    setDerivedProtector(protectedCoverPaths);
}
export async function closeInspirationCovers() {
    stopped = true;
    for (const controller of controllers) controller.abort();
    queue.length = 0;
    seen.clear();
    status.queued = 0;
}

export function coverPath(sourceId, itemId) {
    if (!db || !dataDir) throw new InputError("封面不存在", 404);
    const source = db.prepare("SELECT config_json FROM inspiration_sources WHERE id=? AND tenant_id=?").get(sourceId, DEFAULT_TENANT_ID);
    if (!source || !JSON.parse(source.config_json).enabled) throw new InputError("灵感不存在", 404);
    const cover = db.prepare("SELECT path, status FROM inspiration_covers WHERE tenant_id=? AND source_id=? AND item_id=?").get(DEFAULT_TENANT_ID, sourceId, itemId);
    if (!cover || cover.status !== "ready" || !cover.path || cover.path.includes("/") || cover.path.includes("..")) throw new InputError("封面不存在", 404);
    return { path: join(dataDir, "derived", "covers", cover.path), mime: cover.path.endsWith(".webp") ? "image/webp" : "image/jpeg" };
}

export function scheduleInspirationCovers({ sourceId = "", manual = false } = {}) {
    if (!db || stopped) return;
    if (status.paused) void trimDerived(dataDir, protectedCoverPaths()).then(used => { status.used = used; if (used < DERIVED_BUDGET) { status.paused = false; pump(); } });
    const rows = db.prepare(`SELECT i.source_id, i.item_id, i.category, i.position, i.payload_json, c.status, c.source_url, c.path, c.etag
        FROM inspiration_items i
        JOIN inspiration_sources s ON s.id=i.source_id AND s.tenant_id=i.tenant_id
        LEFT JOIN inspiration_covers c ON c.tenant_id=i.tenant_id AND c.source_id=i.source_id AND c.item_id=i.item_id
        WHERE i.tenant_id=? AND (?='' OR i.source_id=?) AND json_extract(s.config_json,'$.enabled')=1`).all(DEFAULT_TENANT_ID, sourceId, sourceId);
    const jobs = [];
    for (const row of rows) {
        const payload = JSON.parse(row.payload_json);
        const url = payload.coverUrl || payload.cover_url || "";
        if (!url) continue;
        if (url.startsWith("/")) { saveCover(row, { status: "ready", sourceUrl: url, path: "", error: "", bytes: 0, etag: "" }); continue; }
        const same = row.source_url === url && row.status === "ready" && row.path;
        if (same && !manual) continue;
        if (!same) saveCover(row, { status: "pending", sourceUrl: url, path: row.path || "", error: "", bytes: 0, etag: row.etag || "" });
        jobs.push({ sourceId: row.source_id, itemId: row.item_id, category: row.category, position: row.position, coverUrl: url, etag: same ? row.etag || "" : "", manual: Boolean(manual && same) });
    }
    enqueue(orderJobs(jobs));
}

function orderJobs(jobs) {
    const groups = new Map();
    for (const job of jobs) {
        const list = groups.get(job.category) || [];
        list.push(job);
        groups.set(job.category, list);
    }
    const heads = [...groups.values()].map(list => list.slice(0, 8));
    const rest = [...groups.values()].flatMap(list => list.slice(8));
    const first = [];
    const width = Math.max(0, ...heads.map(list => list.length));
    for (let index = 0; index < width; index += 1) for (const list of heads) if (list[index]) first.push(list[index]);
    return [...first, ...rest];
}

function enqueue(jobs) {
    for (const job of jobs) {
        const key = `${job.sourceId}:${job.itemId}:${job.coverUrl}`;
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push(job);
    }
    status.queued = queue.length;
    pump();
}

function pump() {
    while (active < 2 && queue.length && !stopped && !status.paused) {
        const job = queue.shift();
        status.queued = queue.length;
        active += 1;
        void run(job).finally(() => { active -= 1; seen.delete(`${job.sourceId}:${job.itemId}:${job.coverUrl}`); pump(); });
    }
}

async function run(job) {
    const controller = new AbortController();
    controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const downloaded = await downloadCover(job.coverUrl, job.manual ? job.etag : "", controller.signal);
        if (stopped) return;
        if (downloaded.notModified) return;
        encoding += 1;
        let preview;
        try { preview = await encodeCover(downloaded.bytes, downloaded.mime); }
        finally { encoding -= 1; }
        if (!preview?.bytes) throw new Error("封面无法解码");
        const directory = join(dataDir, "derived", "covers");
        await mkdir(directory, { recursive: true });
        const protectedPaths = protectedCoverPaths();
        const used = await trimDerived(dataDir, protectedPaths);
        status.used = used;
        if (used + preview.bytes.length > DERIVED_BUDGET) { status.paused = true; throw new Error("封面缓存容量不足"); }
        const name = `${createHash("sha256").update(job.coverUrl).digest("hex")}.${preview.mime === "image/webp" ? "webp" : "jpg"}`;
        try { await writeFile(join(directory, name), preview.bytes); }
        catch { throw new Error("封面缓存容量不足"); }
        saveCover(job, { status: "ready", sourceUrl: job.coverUrl, path: name, error: "", bytes: preview.bytes.length, etag: downloaded.etag || "" });
        status.used = used + preview.bytes.length;
    } catch (error) {
        if (stopped) return;
        const message = error?.name === "AbortError" ? "封面下载超时" : error?.message || "封面读取失败";
        if (message === "封面缓存容量不足") status.paused = true;
        keepOrFail(job, message);
        status.failed += 1;
    } finally {
        clearTimeout(timer);
        controllers.delete(controller);
    }
}

function keepOrFail(job, message) {
    const current = db.prepare("SELECT status, source_url FROM inspiration_covers WHERE tenant_id=? AND source_id=? AND item_id=?").get(DEFAULT_TENANT_ID, job.sourceId, job.itemId);
    if (current?.status === "ready" && current.source_url === job.coverUrl) {
        db.prepare("UPDATE inspiration_covers SET error=?, updated_at=? WHERE tenant_id=? AND source_id=? AND item_id=?").run(message, new Date().toISOString(), DEFAULT_TENANT_ID, job.sourceId, job.itemId);
        return;
    }
    saveCover(job, { status: "failed", sourceUrl: job.coverUrl, path: "", error: message, bytes: 0, etag: "" });
}

function saveCover(row, cover) {
    db.prepare(`INSERT INTO inspiration_covers VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(tenant_id, source_id, item_id) DO UPDATE SET source_url=excluded.source_url, status=excluded.status, error=excluded.error, path=excluded.path, bytes=excluded.bytes, etag=excluded.etag, updated_at=excluded.updated_at`)
        .run(DEFAULT_TENANT_ID, row.sourceId || row.source_id, row.itemId || row.item_id, cover.sourceUrl, cover.status, cover.error, cover.path, cover.bytes, cover.etag, new Date().toISOString());
}

function protectedCoverPaths() {
    if (!db || !dataDir) return new Set();
    return new Set(db.prepare("SELECT path FROM inspiration_covers WHERE tenant_id=? AND status='ready' AND path!=''").all(DEFAULT_TENANT_ID).map(row => join(dataDir, "derived", "covers", row.path)));
}

function encodeCover(bytes, mime) {
    const run = encodeTail.then(() => previewImage(bytes, mime || "image/jpeg", 640));
    encodeTail = run.then(() => {}, () => {});
    return run;
}

async function downloadCover(url, etag, signal) {
    let current = url;
    const visited = new Set();
    for (let redirect = 0; ; redirect += 1) {
        if (visited.has(current)) throw new Error("封面重定向循环");
        visited.add(current);
        if (!validateProviderUrl(current)) throw new Error("封面地址无效");
        const response = await fetch(current, { signal, redirect: "manual", headers: etag && redirect === 0 ? { "If-None-Match": etag } : {} });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
            if (redirect >= 3) throw new Error("封面重定向过多");
            current = new URL(response.headers.get("location") || "", current).href;
            continue;
        }
        if (response.status === 304) return { notModified: true };
        const declared = Number(response.headers.get("content-length") || 0);
        if (declared > 20 * 1024 * 1024) throw new Error("封面超过 20 MiB");
        if (!response.ok || !response.body) throw new Error("封面读取失败");
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            total += chunk.value.byteLength;
            if (total > 20 * 1024 * 1024) { await reader.cancel(); throw new Error("封面超过 20 MiB"); }
            chunks.push(chunk.value);
        }
        return { bytes: Buffer.concat(chunks), etag: response.headers.get("etag") || "", mime: response.headers.get("content-type") || "" };
    }
}
