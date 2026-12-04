import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { InputError } from "../catalog.mjs";
import { DEFAULT_TENANT_ID, assertColumns, backupBeforeMigration, hasUserTables, transaction } from "../storage-safety.mjs";

export const AGENT_SCHEMA = {
    assets: ["id", "thread_id", "user_id", "title", "mime", "bytes", "tenant_id"],
    preferences: ["user_id", "thread_id", "tenant_id"],
    threads: ["id", "user_id", "revision", "updated_at", "document", "tenant_id", "title", "preview", "running", "spoken", "draft_json"],
    agent_turns: ["thread_id", "turn_id", "user_id", "tenant_id", "position", "status", "payload_json"],
    agent_items: ["thread_id", "turn_id", "item_id", "user_id", "tenant_id", "position", "payload_json"],
};
export const STORAGE_VERSION = 1;
const DATABASE_VERSION = 3;
const now = () => new Date().toISOString();
const previewOf = state => [...state.messages].reverse().find(message => message.content)?.content;
const summaryOf = state => ({ id: state.id, title: state.title, revision: state.revision, updatedAt: state.updatedAt, preview: previewOf(state)?.note || previewOf(state)?.message || previewOf(state)?.goal || "", running: state.runs.some(run => run.status === "running"), spoken: state.messages.some(message => message.role === "user" && message.content) });

export async function createAgentStore(dataDir) {
    await mkdir(dataDir, { recursive: true });
    const db = new DatabaseSync(join(dataDir, "hitflare-agent.sqlite"));
    try {
        const version = db.prepare("PRAGMA user_version").get().user_version;
        if (version === 1 || version === 2) {
            if (version === 1) assertColumns(db, { assets: AGENT_SCHEMA.assets.slice(0, 6), preferences: AGENT_SCHEMA.preferences.slice(0, 2), threads: AGENT_SCHEMA.threads.slice(0, 5) });
            else assertColumns(db, { assets: AGENT_SCHEMA.assets, preferences: AGENT_SCHEMA.preferences, threads: AGENT_SCHEMA.threads.slice(0, 6) });
            await backupBeforeMigration(db, dataDir, "hitflare-agent.sqlite", version, DATABASE_VERSION);
            transaction(db, () => {
                if (version === 1) db.exec(`ALTER TABLE threads ADD COLUMN tenant_id TEXT NOT NULL DEFAULT '${DEFAULT_TENANT_ID}'; ALTER TABLE assets ADD COLUMN tenant_id TEXT NOT NULL DEFAULT '${DEFAULT_TENANT_ID}'; ALTER TABLE preferences ADD COLUMN tenant_id TEXT NOT NULL DEFAULT '${DEFAULT_TENANT_ID}';`);
                db.exec(`ALTER TABLE threads ADD COLUMN title TEXT NOT NULL DEFAULT ''; ALTER TABLE threads ADD COLUMN preview TEXT NOT NULL DEFAULT ''; ALTER TABLE threads ADD COLUMN running INTEGER NOT NULL DEFAULT 0; ALTER TABLE threads ADD COLUMN spoken INTEGER NOT NULL DEFAULT 0; ALTER TABLE threads ADD COLUMN draft_json TEXT NOT NULL DEFAULT '{}'; CREATE TABLE agent_turns(thread_id TEXT NOT NULL,turn_id TEXT NOT NULL,user_id TEXT NOT NULL,tenant_id TEXT NOT NULL,position INTEGER NOT NULL,status TEXT NOT NULL,payload_json TEXT NOT NULL,PRIMARY KEY(thread_id,turn_id),FOREIGN KEY(thread_id) REFERENCES threads(id)); CREATE TABLE agent_items(thread_id TEXT NOT NULL,turn_id TEXT NOT NULL,item_id TEXT NOT NULL,user_id TEXT NOT NULL,tenant_id TEXT NOT NULL,position INTEGER NOT NULL,payload_json TEXT NOT NULL,PRIMARY KEY(thread_id,item_id),FOREIGN KEY(thread_id) REFERENCES threads(id)); CREATE INDEX agent_turns_order ON agent_turns(thread_id,position); CREATE INDEX agent_items_order ON agent_items(thread_id,turn_id,position); PRAGMA user_version=${DATABASE_VERSION};`);
                for (const row of db.prepare("SELECT * FROM threads").all()) persist(db, decodeLegacy(row), false);
            });
        } else if (version !== 0 && version !== DATABASE_VERSION) throw new Error("Agent storage version is unknown; back up and migrate explicitly before starting.");
        else if (version === 0 && hasUserTables(db)) throw new Error("Agent storage version is unknown; back up and migrate explicitly before starting.");
        else if (version === DATABASE_VERSION) assertColumns(db, AGENT_SCHEMA);
        db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL,document TEXT NOT NULL,tenant_id TEXT NOT NULL DEFAULT 'default',title TEXT NOT NULL DEFAULT '',preview TEXT NOT NULL DEFAULT '',running INTEGER NOT NULL DEFAULT 0,spoken INTEGER NOT NULL DEFAULT 0,draft_json TEXT NOT NULL DEFAULT '{}'); CREATE INDEX IF NOT EXISTS threads_owner ON threads(user_id,updated_at DESC); CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,thread_id TEXT NOT NULL REFERENCES threads(id),user_id TEXT NOT NULL,title TEXT NOT NULL,mime TEXT NOT NULL,bytes BLOB NOT NULL,tenant_id TEXT NOT NULL DEFAULT 'default'); CREATE INDEX IF NOT EXISTS assets_owner ON assets(user_id,thread_id); CREATE TABLE IF NOT EXISTS preferences(user_id TEXT PRIMARY KEY,thread_id TEXT NOT NULL REFERENCES threads(id),tenant_id TEXT NOT NULL DEFAULT 'default'); CREATE TABLE IF NOT EXISTS agent_turns(thread_id TEXT NOT NULL,turn_id TEXT NOT NULL,user_id TEXT NOT NULL,tenant_id TEXT NOT NULL,position INTEGER NOT NULL,status TEXT NOT NULL,payload_json TEXT NOT NULL,PRIMARY KEY(thread_id,turn_id),FOREIGN KEY(thread_id) REFERENCES threads(id)); CREATE TABLE IF NOT EXISTS agent_items(thread_id TEXT NOT NULL,turn_id TEXT NOT NULL,item_id TEXT NOT NULL,user_id TEXT NOT NULL,tenant_id TEXT NOT NULL,position INTEGER NOT NULL,payload_json TEXT NOT NULL,PRIMARY KEY(thread_id,item_id),FOREIGN KEY(thread_id) REFERENCES threads(id)); CREATE INDEX IF NOT EXISTS agent_turns_order ON agent_turns(thread_id,position); CREATE INDEX IF NOT EXISTS agent_items_order ON agent_items(thread_id,turn_id,position); PRAGMA user_version=${DATABASE_VERSION};`);
    } catch (error) { db.close(); throw error; }
    function get(userId, id, { before, limit } = {}) {
        const row = db.prepare("SELECT * FROM threads WHERE id=? AND user_id=? AND tenant_id=?").get(id, userId, DEFAULT_TENANT_ID);
        if (!row) throw new InputError("会话不存在或无权访问", 404);
        const turns = db.prepare("SELECT * FROM agent_turns WHERE thread_id=? AND user_id=? AND tenant_id=? AND (? IS NULL OR position<?) ORDER BY position DESC LIMIT ?").all(id, userId, DEFAULT_TENANT_ID, before ?? null, before ?? null, limit || 100000);
        const selected = [...turns].reverse();
        const items = selected.length ? db.prepare(`SELECT * FROM agent_items WHERE thread_id=? AND turn_id IN (${selected.map(() => "?").join(",")}) ORDER BY position`).all(id, ...selected.map(turn => turn.turn_id)) : [];
        return assemble(row, selected, items);
    }
    function touch(userId, id) {
        if (!db.prepare("SELECT 1 FROM threads WHERE id=? AND user_id=? AND tenant_id=?").get(id, userId, DEFAULT_TENANT_ID)) throw new InputError("会话不存在或无权访问", 404);
    }
    function patchMeta(userId, id, change) {
        db.exec("BEGIN IMMEDIATE");
        try {
            const row = db.prepare("SELECT id,user_id,revision,updated_at,title,preview,running,spoken,draft_json FROM threads WHERE id=? AND user_id=? AND tenant_id=?").get(id, userId, DEFAULT_TENANT_ID);
            if (!row) throw new InputError("会话不存在或无权访问", 404);
            let draft; try { draft = JSON.parse(row.draft_json); } catch { throw new Error("Agent history is damaged; refusing to overwrite it."); }
            const state = { id: row.id, userId: row.user_id, revision: row.revision, updatedAt: row.updated_at, title: row.title, preview: row.preview, running: Boolean(row.running), spoken: Boolean(row.spoken), draft };
            change(state);
            state.revision += 1;
            state.updatedAt = now();
            db.prepare("UPDATE threads SET revision=?,updated_at=?,title=?,draft_json=? WHERE id=?").run(state.revision, state.updatedAt, state.title, JSON.stringify(state.draft), id);
            db.exec("COMMIT");
            return state;
        } catch (error) { db.exec("ROLLBACK"); throw error; }
    }
    function update(userId, id, change) {
        db.exec("BEGIN IMMEDIATE");
        try {
            const before = new Map(db.prepare("SELECT turn_id,payload_json FROM agent_turns WHERE thread_id=?").all(id).map(row => [row.turn_id, row.payload_json]));
            const beforeItems = new Map(db.prepare("SELECT turn_id,group_concat(payload_json,'\\n') AS payload FROM agent_items WHERE thread_id=? GROUP BY turn_id").all(id).map(row => [row.turn_id, row.payload]));
            const state = get(userId, id);
            change(state);
            state.revision += 1; state.updatedAt = now();
            persist(db, state, true, before, beforeItems);
            db.exec("COMMIT");
            return state;
        } catch (error) { db.exec("ROLLBACK"); throw error; }
    }
    function asset(userId, threadId, id) {
        const row = db.prepare("SELECT * FROM assets WHERE id=? AND user_id=? AND thread_id=? AND tenant_id=?").get(id, userId, threadId, DEFAULT_TENANT_ID);
        if (!row) throw new InputError("参考素材不存在或不属于当前会话", 404);
        return { id: row.id, title: row.title, mime: row.mime, bytes: Buffer.from(row.bytes) };
    }
    function references(userId, threadId, ids) {
        if (new Set(ids).size !== ids.length) throw new InputError("参考素材不能重复");
        return ids.map(id => { const { bytes, ...ref } = asset(userId, threadId, id); return ref; });
    }
    try {
        for (const row of db.prepare("SELECT id,user_id FROM threads WHERE tenant_id=? AND running=1").all(DEFAULT_TENANT_ID)) update(row.user_id, row.id, draft => {
            for (const run of draft.runs) if (run.status === "running") Object.assign(run, { status: "interrupted", error: "服务重启，本轮已中断，请手动重试", finishedAt: now() });
        });
    } catch (error) { db.close(); throw error; }
    return {
        close: () => db.close(), get, update, patchMeta, touch, asset, references,
        selection: userId => db.prepare("SELECT thread_id AS threadId FROM preferences WHERE user_id=? AND tenant_id=?").get(userId, DEFAULT_TENANT_ID)?.threadId || "",
        select(userId, threadId) { get(userId, threadId); db.prepare("INSERT INTO preferences(user_id,thread_id,tenant_id) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET thread_id=excluded.thread_id,tenant_id=excluded.tenant_id").run(userId, threadId, DEFAULT_TENANT_ID); },
        listAssets: userId => db.prepare("SELECT id,thread_id AS threadId,title,mime FROM assets WHERE user_id=? AND tenant_id=? ORDER BY rowid DESC").all(userId, DEFAULT_TENANT_ID),
        list(userId, { limit = 50, cursor, query = "" } = {}) {
            const needle = String(query || "").trim().toLowerCase();
            let position = null;
            if (cursor) { try { position = JSON.parse(Buffer.from(cursor, "base64url").toString()); } catch { return { threads: [], nextCursor: null, reset: true }; } }
            const rows = db.prepare("SELECT id,title,revision,updated_at,preview,running FROM threads WHERE user_id=? AND tenant_id=? AND (spoken=1 OR running=1) AND (?='' OR lower(title) LIKE '%'||?||'%' OR lower(preview) LIKE '%'||?||'%') AND (? IS NULL OR updated_at<? OR (updated_at=? AND id<?)) ORDER BY updated_at DESC,id DESC LIMIT ?").all(userId, DEFAULT_TENANT_ID, needle, needle, needle, position?.updatedAt || null, position?.updatedAt || null, position?.updatedAt || null, position?.id || null, Math.min(50, Math.max(1, Number(limit) || 50)));
            const last = rows.at(-1);
            return { threads: rows.map(row => ({ id: row.id, title: row.title, revision: row.revision, updatedAt: row.updated_at, preview: row.preview, running: Boolean(row.running), spoken: true })), nextCursor: rows.length && last && rows.length === Math.min(50, Number(limit) || 50) ? Buffer.from(JSON.stringify({ updatedAt: last.updated_at, id: last.id })).toString("base64url") : null };
        },
        active: userId => db.prepare("SELECT id,title,revision,updated_at,preview,running FROM threads WHERE user_id=? AND tenant_id=? AND running=1").all(userId, DEFAULT_TENANT_ID).map(row => ({ id: row.id, title: row.title, revision: row.revision, updatedAt: row.updated_at, preview: row.preview, running: true, spoken: true })),
        messages(userId, id, { before, limit = 20 } = {}) {
            const state = get(userId, id, { before, limit });
            return { thread: state, assets: [], nextBefore: state.messages[0]?.turnPosition > 1 ? state.messages[0].turnPosition : null };
        },
        create(userId) {
            const state = { storageVersion: STORAGE_VERSION, id: randomUUID(), userId, title: "新建创作", revision: 1, updatedAt: now(), messages: [], runs: [], draft: { message: "", referenceIds: [], version: 1 } };
            persist(db, state, false);
            return state;
        },
        addAsset(userId, threadId, { title, mime, bytes }) {
            get(userId, threadId); const id = randomUUID();
            db.prepare("INSERT INTO assets(id,thread_id,user_id,title,mime,bytes,tenant_id) VALUES(?,?,?,?,?,?,?)").run(id, threadId, userId, title, mime, bytes, DEFAULT_TENANT_ID);
            return { id, title, mime };
        },
    };
}

function decodeLegacy(row) {
    let state; try { state = JSON.parse(row.document); } catch { throw new Error("Agent history is damaged; refusing to overwrite it."); }
    if (state.storageVersion !== STORAGE_VERSION || state.id !== row.id || !Array.isArray(state.messages) || !Array.isArray(state.runs) || !state.draft) throw new Error("Agent history is invalid; refusing to overwrite it.");
    return { ...state, userId: row.user_id, revision: row.revision, updatedAt: row.updated_at };
}
function assemble(row, turns, items) {
    let draft; try { draft = JSON.parse(row.draft_json); } catch { throw new Error("Agent history is damaged; refusing to overwrite it."); }
    const byTurn = new Map();
    for (const item of items) { const list = byTurn.get(item.turn_id) || []; list.push(JSON.parse(item.payload_json)); byTurn.set(item.turn_id, list); }
    const messages = turns.flatMap(turn => (byTurn.get(turn.turn_id) || []).map(item => ({ ...item, turnPosition: turn.position })));
    const runs = turns.map(turn => ({ ...JSON.parse(turn.payload_json), position: turn.position }));
    return { storageVersion: STORAGE_VERSION, id: row.id, userId: row.user_id, title: row.title, revision: row.revision, updatedAt: row.updated_at, messages, runs, draft };
}
function persist(db, state, replace, before = new Map(), beforeItems = new Map()) {
    const summary = summaryOf(state);
    db.prepare(`INSERT INTO threads(id,user_id,revision,updated_at,document,tenant_id,title,preview,running,spoken,draft_json) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,updated_at=excluded.updated_at,document='{}',title=excluded.title,preview=excluded.preview,running=excluded.running,spoken=excluded.spoken,draft_json=excluded.draft_json`).run(state.id, state.userId, state.revision, state.updatedAt, "{}", DEFAULT_TENANT_ID, state.title, summary.preview, summary.running ? 1 : 0, summary.spoken ? 1 : 0, JSON.stringify(state.draft));
    state.runs.forEach((run, index) => { if (!run.turnId && !run.id) run.id = `run-${index + 1}`; });
    const runIds = new Set(state.runs.flatMap(run => [run.turnId, run.id].filter(Boolean)));
    const known = new Set(db.prepare("SELECT turn_id FROM agent_turns WHERE thread_id=?").all(state.id).map(row => row.turn_id));
    if (replace) for (const id of known) if (!state.messages.some(message => message.turnId === id) && !runIds.has(id)) { db.prepare("DELETE FROM agent_items WHERE thread_id=? AND turn_id=?").run(state.id, id); db.prepare("DELETE FROM agent_turns WHERE thread_id=? AND turn_id=?").run(state.id, id); }
    const groups = new Map();
    state.messages.forEach((message, index) => { const key = message.turnId || `legacy-${index}`; const list = groups.get(key) || []; list.push(message); groups.set(key, list); });
    for (const run of state.runs) { const key = run.turnId || run.id; if (key && !groups.has(key)) groups.set(key, []); }
    let position = 0;
    for (const [turnId, messages] of groups) {
        position += 1;
        const run = state.runs.find(item => item.turnId === turnId || item.id === turnId) || { id: turnId, status: "completed" };
        const payload = JSON.stringify(run);
        const itemPayload = messages.map(message => JSON.stringify(message)).join("\\n");
        if (before.get(turnId) === payload && beforeItems.get(turnId) === itemPayload) continue;
        db.prepare("INSERT INTO agent_turns VALUES(?,?,?,?,?,?,?) ON CONFLICT(thread_id,turn_id) DO UPDATE SET position=excluded.position,status=excluded.status,payload_json=excluded.payload_json").run(state.id, turnId, state.userId, DEFAULT_TENANT_ID, position, run.status || "completed", payload);
        db.prepare("DELETE FROM agent_items WHERE thread_id=? AND turn_id=?").run(state.id, turnId);
        messages.forEach((message, index) => db.prepare("INSERT INTO agent_items VALUES(?,?,?,?,?,?,?)").run(state.id, turnId, message.itemId || `${turnId}:${index}`, state.userId, DEFAULT_TENANT_ID, index + 1, JSON.stringify(message)));
    }
}
