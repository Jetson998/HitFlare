import { randomUUID } from "node:crypto";
import { InputError } from "./catalog.mjs";
import { DEFAULT_TENANT_ID, transaction } from "./storage-safety.mjs";
import { createProviderTransport, validateProviderUrl } from "./provider-network.mjs";
import { bindInspirationCovers, scheduleInspirationCovers, closeInspirationCovers, coverPath } from "./inspiration-covers.mjs";

export const INSPIRATION_ITEMS_V4 = ["tenant_id","source_id","item_id","position","category","title","search_text","payload_json"];
export const INSPIRATION_ITEMS_V5 = [...INSPIRATION_ITEMS_V4, "preview","tags_json","description","template_id","item_created_at"];
export const MANAGEMENT_SCHEMA = {
    inspiration_sources: ["id","tenant_id","config_json","revision","items_json","last_success_at","last_error","upstream_status"],
    inspiration_schedule: ["tenant_id","interval_minutes","last_fetched_at"],
    management_audit: ["id","tenant_id","actor_user_id","target_id","action","result","request_id","error_code","created_at"],
    application_errors: ["id","tenant_id","owner_user_id","request_id","method","route","http_status","error_code","created_at"],
    inspiration_items: INSPIRATION_ITEMS_V5,
    inspiration_covers: ["tenant_id","source_id","item_id","source_url","status","error","path","bytes","etag","updated_at"],
};
export function initializeManagement(db, seedItems = []) {
    db.exec(`CREATE TABLE inspiration_sources(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,config_json TEXT NOT NULL,revision INTEGER NOT NULL,items_json TEXT NOT NULL,last_success_at TEXT NOT NULL,last_error TEXT NOT NULL,upstream_status INTEGER);
        CREATE TABLE inspiration_schedule(tenant_id TEXT PRIMARY KEY,interval_minutes INTEGER NOT NULL,last_fetched_at TEXT NOT NULL);
        CREATE TABLE management_audit(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,actor_user_id TEXT NOT NULL,target_id TEXT,action TEXT NOT NULL,result TEXT NOT NULL,request_id TEXT,error_code TEXT,created_at TEXT NOT NULL);
        CREATE TABLE application_errors(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,owner_user_id TEXT,request_id TEXT NOT NULL,method TEXT NOT NULL,route TEXT NOT NULL,http_status INTEGER NOT NULL,error_code TEXT NOT NULL,created_at TEXT NOT NULL);
        CREATE INDEX management_audit_created ON management_audit(created_at DESC);
        CREATE INDEX application_errors_created ON application_errors(created_at DESC);
        CREATE TABLE inspiration_items(tenant_id TEXT NOT NULL,source_id TEXT NOT NULL,item_id TEXT NOT NULL,position INTEGER NOT NULL,category TEXT NOT NULL,title TEXT NOT NULL,search_text TEXT NOT NULL,payload_json TEXT NOT NULL,PRIMARY KEY(tenant_id,source_id,item_id));
        CREATE INDEX inspiration_items_category ON inspiration_items(tenant_id,category,position);
        CREATE TABLE inspiration_covers(tenant_id TEXT NOT NULL,source_id TEXT NOT NULL,item_id TEXT NOT NULL,source_url TEXT NOT NULL,status TEXT NOT NULL,error TEXT NOT NULL,path TEXT NOT NULL,bytes INTEGER NOT NULL,etag TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(tenant_id,source_id,item_id));`);
    const names = [
        ["hitflare","HitFlare",""],
        ["banana-prompt-quicker","Banana Prompt Quicker","https://glidea.github.io/banana-prompt-quicker/"],
        ["davidwu-gpt-image2-prompts","DavidWu GPT Image 2","https://github.com/davidwuw0811-boop/awesome-gpt-image2-prompts"],
        ["freestylefly-gpt-image-2","Freestylefly GPT Image 2","https://github.com/freestylefly/awesome-gpt-image-2"],
        ["awesome-gpt-image","Awesome GPT Image","https://github.com/ZeroLu/awesome-gpt-image"],
        ["awesome-gpt4o-image-prompts","Awesome GPT-4o","https://github.com/ImgEdify/Awesome-GPT4o-Image-Prompts"],
        ["youmind-gpt-image-2","YouMind GPT Image 2","https://github.com/YouMind-OpenLab/awesome-gpt-image-2"],
        ["youmind-nano-banana-pro","YouMind Nano Banana Pro","https://github.com/YouMind-OpenLab/awesome-nano-banana-pro-prompts"],
    ];
    for (const [id,name,homepage] of names) {
        const items = id === "hitflare" ? seedItems.map(item => ({id:item.id,title:item.title,description:item.description || "",prompt:item.prompt,tags:item.tags || [],category:item.category || "HitFlare",cover_url:item.cover_url || "",source:item.source || "HitFlare",template_id:item.template_id,created_at:item.created_at || ""})) : [];
        db.prepare("INSERT INTO inspiration_sources VALUES(?,?,?,?,?,?,?,?)").run(id,DEFAULT_TENANT_ID,JSON.stringify({id,name,homepage,url:id === "hitflare" ? "" : `https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/${id}.json`,enabled:true,builtIn:true}),1,JSON.stringify(items),"","",null);
    }
    db.prepare("INSERT INTO inspiration_schedule VALUES(?,?,?)").run(DEFAULT_TENANT_ID,30,"");
}

export function createManagementStore(db, fixtureFetch, dataDir) {
    bindInspirationCovers(db, dataDir);
    const transport = fixtureFetch ? {fetch:fixtureFetch,close:async()=>{}} : createProviderTransport();
    const running = new Map();
    const controllers = new Set();
    let closed = false;
    const rows = () => db.prepare("SELECT * FROM inspiration_sources WHERE tenant_id=? ORDER BY rowid").all(DEFAULT_TENANT_ID);
    const source = id => {
        const row = db.prepare("SELECT * FROM inspiration_sources WHERE id=? AND tenant_id=?").get(id,DEFAULT_TENANT_ID);
        if (!row) throw new InputError("灵感来源不存在",404);
        return row;
    };
    const status = row => ({sourceId:row.id,count:JSON.parse(row.items_json).length,lastSuccessAt:row.last_success_at,lastError:row.last_error,upstreamHttpStatus:row.upstream_status});
    function audit({actorUserId,requestId},action,targetId,result="succeeded",errorCode=null) {
        db.prepare("INSERT INTO management_audit VALUES(?,?,?,?,?,?,?,?,?)").run(randomUUID(),DEFAULT_TENANT_ID,actorUserId || "system",targetId || null,action,result,requestId || null,errorCode,new Date().toISOString());
    }
    const schedule = () => {
        const row = db.prepare("SELECT * FROM inspiration_schedule WHERE tenant_id=?").get(DEFAULT_TENANT_ID);
        return {intervalMinutes:row.interval_minutes,lastFetchedAt:row.last_fetched_at};
    };
    function saveSource(input,context) {
        const id=input.id || randomUUID(),old = rows().find(row=>row.id===id);
        const previous = old && JSON.parse(old.config_json);
        if (previous?.builtIn && ["name","url","homepage"].some(key=>input[key]!==previous[key])) throw new InputError("内置来源仅可发布或撤回",400);
        if (!previous?.builtIn && (!validateProviderUrl(input.url) || (input.homepage && !validateProviderUrl(input.homepage)))) throw new InputError("来源须使用无凭据、无查询参数的公开 HTTP 地址",400);
        const config = {...input,id,builtIn:previous?.builtIn || false};
        const changed = previous && ["url","name","homepage"].some(key=>previous[key]!==config[key]);
        transaction(db,()=>{
            db.prepare(`INSERT INTO inspiration_sources VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET config_json=excluded.config_json,revision=excluded.revision,items_json=excluded.items_json,last_success_at=excluded.last_success_at,last_error='',upstream_status=NULL`).run(config.id,DEFAULT_TENANT_ID,JSON.stringify(config),(old?.revision || 0)+1,changed?"[]":old?.items_json || "[]",changed?"":old?.last_success_at || "","",null);
            audit(context,old?"source_update":"source_create",config.id);
        });
        return config;
    }
    function removeSource(id,context) {
        if (JSON.parse(source(id).config_json).builtIn) throw new InputError("内置来源请使用撤回发布",400);
        transaction(db,()=>{db.prepare("DELETE FROM inspiration_sources WHERE id=? AND tenant_id=?").run(id,DEFAULT_TENANT_ID);audit(context,"source_delete",id);});
    }
    async function refresh(id,context,guard,manual=true) {
        const row = source(id), config = JSON.parse(row.config_json), key = `${id}:${row.revision}`;
        if (!config.url) throw new InputError("本地内置灵感随代码维护，无需抓取",400);
        if(closed)throw new InputError("服务正在停止",503);
        if (running.has(key)) return running.get(key);
        const operation = (async()=>{
            const controller = new AbortController(); controllers.add(controller);
            let items,upstreamHttpStatus=null,lastError="",errorCode=null;
            try {
                if (!validateProviderUrl(config.url)) throw new Error();
                const response = await transport.fetch(config.url,{method:"GET",headers:{Accept:"application/json"},signal:controller.signal,redirect:"error"});
                upstreamHttpStatus = response.status;
                if (!response.ok) {errorCode="SOURCE_HTTP_ERROR";throw new Error();}
                items = normalizePrompts(await response.json(),config);
                if (config.builtIn && !items.length) throw new Error();
            } catch {
                errorCode ||= "SOURCE_FETCH_FAILED";
                items=undefined;
                lastError = upstreamHttpStatus ? `来源读取失败（HTTP ${upstreamHttpStatus}）` : "来源读取失败，请检查公开地址和 JSON 格式";
            } finally {controllers.delete(controller);}
            guard?.();
            if(closed)throw new InputError("服务正在停止",503);
            const current = rows().find(value=>value.id===id);
            if (!current || current.revision!==row.revision) throw new InputError("来源已修改，丢弃本次刷新结果",409);
            const lastSuccessAt = items ? new Date().toISOString() : current.last_success_at;
            transaction(db,()=>{
                db.prepare("UPDATE inspiration_sources SET items_json=?,last_success_at=?,last_error=?,upstream_status=? WHERE id=? AND revision=?").run(items?JSON.stringify(items):current.items_json,lastSuccessAt,lastError,upstreamHttpStatus,id,row.revision);
                if (items) replaceInspirationItems(db, { ...current, items_json: JSON.stringify(items), config_json: row.config_json });
                audit(context,"source_refresh",id,items?"succeeded":"failed",errorCode);
            });
            if (items) scheduleInspirationCovers({ sourceId: id, manual });
            return {...status(source(id)),sourceName:config.name,success:Boolean(items)};
        })().finally(()=>running.delete(key));
        running.set(key,operation);
        return operation;
    }
    async function refreshAll(context,guard,due=false) {
        const config = schedule();
        if (due && (!config.intervalMinutes || (config.lastFetchedAt && Date.now()-Date.parse(config.lastFetchedAt)<config.intervalMinutes*60_000))) return summarize([]);
        const results = await Promise.all(rows().filter(row=>{const config=JSON.parse(row.config_json);return config.enabled && config.url;}).map(row=>refresh(row.id,context,guard,!due)));
        guard?.();
        db.prepare("UPDATE inspiration_schedule SET last_fetched_at=? WHERE tenant_id=?").run(new Date().toISOString(),DEFAULT_TENANT_ID);
        return summarize(results);
    }
    scheduleInspirationCovers();
    return {
        audit, saveSource, removeSource, refresh, refreshAll, schedule,
        sources:()=>rows().map(row=>JSON.parse(row.config_json)),
        publishedSources:()=>rows().map(row=>JSON.parse(row.config_json)).filter(config=>config.enabled).map(({id,name})=>({id,name})),
        statuses:()=>Object.fromEntries(rows().map(row=>[row.id,status(row)])),
        published:()=>rows().filter(row=>JSON.parse(row.config_json).enabled).flatMap(row=>JSON.parse(row.items_json).map((item,index)=>({...item,sourceId:row.id,category:JSON.parse(row.config_json).name,position:index+1}))),
        query(input = {}) {
            const enabled = rows().filter(row => JSON.parse(row.config_json).enabled);
            const sourceVersion = db.prepare("SELECT COALESCE(SUM(revision),0) AS version FROM inspiration_sources WHERE tenant_id=?").get(DEFAULT_TENANT_ID).version;
            const readyCount = db.prepare("SELECT COUNT(*) AS count FROM inspiration_covers WHERE tenant_id=? AND status='ready'").get(DEFAULT_TENANT_ID).count;
            const version = sourceVersion * 1000000 + readyCount;
            const sources = enabled.map(row => ({ id: row.id, name: JSON.parse(row.config_json).name }));
            if (Number(input.version) && Number(input.version) !== version) return { items: [], total: 0, tags: [], categories: [], sources, sections: undefined, version, reset: true, preparing: false };
            const keyword = String(input.keyword || "").trim().toLowerCase(), tags = String(input.tags || "").split(",").filter(Boolean);
            const enabledSql = enabled.length ? `i.source_id IN (${enabled.map(() => "?").join(",")})` : "0";
            const where = `i.tenant_id=? AND ${enabledSql} AND (?='' OR i.category=?) AND (?='' OR i.source_id=?) AND (?='' OR i.search_text LIKE '%'||?||'%')`;
            const category = !input.category || input.category === "all" ? "" : input.category;
            const sourceId = !input.sourceId || input.sourceId === "all" ? "" : input.sourceId;
            const values = [DEFAULT_TENANT_ID, ...enabled.map(row => row.id), category, category, sourceId, sourceId, keyword, keyword];
            const page = Math.max(1, Number(input.page) || 1), size = Math.min(100, Math.max(1, Number(input.pageSize) || 20));
            const tagClause = tags.map(() => "i.search_text LIKE ?" ).join(" OR ");
            const filter = `${where}${tagClause ? ` AND (${tagClause})` : ""}`;
            const filterValues = [...values, ...tags.map(tag => `%${tag.toLowerCase()}%`)];
            const ready = "JOIN inspiration_covers c ON c.tenant_id=i.tenant_id AND c.source_id=i.source_id AND c.item_id=i.item_id AND c.status='ready'";
            const present = row => { const item = { id: row.item_id, sourceId: row.source_id, title: row.title, category: row.category, description: row.description || "", preview: row.preview || "", tags: JSON.parse(row.tags_json || "[]"), created_at: row.item_created_at || "", source: row.category }; if (row.template_id) item.template_id = row.template_id; if (row.path) item.coverUrl = `/api/inspirations/covers/${encodeURIComponent(row.source_id)}/${encodeURIComponent(row.item_id)}`; else if (row.source_url) item.coverUrl = row.source_url; item.cover_url = item.coverUrl || ""; return item; };
            db.exec("BEGIN");
            try {
                const total = db.prepare(`SELECT COUNT(*) AS count FROM inspiration_items i ${ready} WHERE ${filter}`).get(...filterValues).count;
                const items = db.prepare(`SELECT i.source_id, i.item_id, i.title, i.category, i.preview, i.tags_json, i.description, i.template_id, i.item_created_at, c.path, c.source_url FROM inspiration_items i ${ready} WHERE ${filter} ORDER BY i.position LIMIT ? OFFSET ?`).all(...filterValues, size, (page - 1) * size).map(present);
                const categories = db.prepare(`SELECT DISTINCT i.category FROM inspiration_items i ${ready} WHERE i.tenant_id=? AND ${enabledSql}`).all(DEFAULT_TENANT_ID, ...enabled.map(row => row.id)).map(row => row.category);
                const sections = input.overview ? categories.flatMap(name => { const count = db.prepare(`SELECT COUNT(*) AS count FROM inspiration_items i ${ready} WHERE ${filter} AND i.category=?`).get(...filterValues, name).count; if (!count) return []; const list = db.prepare(`SELECT i.source_id, i.item_id, i.title, i.category, i.preview, i.tags_json, i.description, i.template_id, i.item_created_at, c.path, c.source_url FROM inspiration_items i ${ready} WHERE ${filter} AND i.category=? ORDER BY i.position LIMIT 8`).all(...filterValues, name).map(present); return [{ name, total: count, items: list }]; }) : undefined;
                const tagRows = db.prepare(`SELECT i.tags_json FROM inspiration_items i ${ready} WHERE ${where} AND (?='' OR i.category=?) ORDER BY i.position LIMIT 200`).all(...values, "", "");
                const preparing = db.prepare("SELECT COUNT(*) AS count FROM inspiration_covers c JOIN inspiration_sources s ON s.id=c.source_id AND s.tenant_id=c.tenant_id WHERE c.tenant_id=? AND c.status='pending' AND json_extract(s.config_json,'$.enabled')=1").get(DEFAULT_TENANT_ID).count > 0;
                db.exec("COMMIT");
                return { items, total, tags: [...new Set(tagRows.flatMap(row => JSON.parse(row.tags_json || "[]")))], categories, sources, sections, version, preparing };
            } catch (error) { db.exec("ROLLBACK"); throw error; }
        },
        item(sourceId, id) {
            const row = source(sourceId);
            if (!JSON.parse(row.config_json).enabled) throw new InputError("灵感不存在", 404);
            const found = db.prepare("SELECT payload_json FROM inspiration_items WHERE tenant_id=? AND source_id=? AND item_id=?").get(DEFAULT_TENANT_ID, sourceId, id);
            if (!found) throw new InputError("灵感不存在", 404);
            const cover = db.prepare("SELECT path, source_url, status FROM inspiration_covers WHERE tenant_id=? AND source_id=? AND item_id=?").get(DEFAULT_TENANT_ID, sourceId, id);
            const item = JSON.parse(found.payload_json);
            if (cover?.status === "ready" && cover.path) item.coverUrl = `/api/inspirations/covers/${encodeURIComponent(sourceId)}/${encodeURIComponent(id)}`;
            else if (cover?.status === "ready" && cover.source_url) item.coverUrl = cover.source_url;
            else item.coverUrl = "";
            item.cover_url = item.coverUrl;
            return item;
        },
        coverFile: coverPath,
        sourceItems:id=>JSON.parse(source(id).items_json),
        saveSchedule(intervalMinutes,context) {transaction(db,()=>{db.prepare("UPDATE inspiration_schedule SET interval_minutes=? WHERE tenant_id=?").run(intervalMinutes,DEFAULT_TENANT_ID);audit(context,"source_schedule",null);});return schedule();},
        audits:()=>db.prepare("SELECT * FROM management_audit WHERE tenant_id=? ORDER BY created_at DESC,id").all(DEFAULT_TENANT_ID).map(row=>({id:row.id,actorUserId:row.actor_user_id,targetId:row.target_id,action:row.action,result:row.result,requestId:row.request_id,errorCode:row.error_code,createdAt:row.created_at})),
        recordError({ownerUserId,requestId,method,route,httpStatus,errorCode}) {db.prepare("INSERT INTO application_errors VALUES(?,?,?,?,?,?,?,?,?)").run(randomUUID(),DEFAULT_TENANT_ID,ownerUserId || null,requestId,method,route,httpStatus,errorCode,new Date().toISOString());},
        errors:()=>db.prepare("SELECT * FROM application_errors WHERE tenant_id=? ORDER BY created_at DESC,id").all(DEFAULT_TENANT_ID).map(row=>({id:row.id,ownerUserId:row.owner_user_id,requestId:row.request_id,method:row.method,route:row.route,appHttpStatus:row.http_status,appErrorCode:row.error_code,createdAt:row.created_at})),
        async close() {closed=true;for(const controller of controllers)controller.abort();await Promise.allSettled([...running.values()]);await closeInspirationCovers();await transport.close();},
    };
}
export function replaceInspirationItems(db, sourceRow) {
    const config = JSON.parse(sourceRow.config_json);
    const covers = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='inspiration_covers'").get();
    const previous = covers ? new Map(db.prepare("SELECT item_id, source_url, status, path, bytes, etag FROM inspiration_covers WHERE tenant_id=? AND source_id=?").all(sourceRow.tenant_id, sourceRow.id).map(row => [row.item_id, row])) : new Map();
    db.prepare("DELETE FROM inspiration_items WHERE tenant_id=? AND source_id=?").run(sourceRow.tenant_id, sourceRow.id);
    if (covers) db.prepare("DELETE FROM inspiration_covers WHERE tenant_id=? AND source_id=?").run(sourceRow.tenant_id, sourceRow.id);
    JSON.parse(sourceRow.items_json).forEach((item, index) => {
        const url = item.coverUrl || item.cover_url || "";
        const description = String(item.description || "");
        const summary = [description || String(item.prompt || "")].join("").slice(0, 120);
        const payload = JSON.stringify({ ...item, sourceId: sourceRow.id, category: item.category || config.name, position: index + 1 });
        const search = [item.title, item.prompt, item.description, item.category || config.name, ...(item.tags || [])].join(" ").toLowerCase();
        if (db.prepare("SELECT 1 FROM pragma_table_info('inspiration_items') WHERE name='preview'").get()) db.prepare("INSERT INTO inspiration_items(tenant_id,source_id,item_id,position,category,title,search_text,payload_json,preview,tags_json,description,template_id,item_created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run(sourceRow.tenant_id, sourceRow.id, item.id, index + 1, item.category || config.name, item.title || "", search, payload, summary, JSON.stringify(item.tags || []), description, item.template_id || item.templateId || "", item.created_at || item.createdAt || "");
        else db.prepare("INSERT INTO inspiration_items(tenant_id,source_id,item_id,position,category,title,search_text,payload_json) VALUES(?,?,?,?,?,?,?,?)").run(sourceRow.tenant_id, sourceRow.id, item.id, index + 1, item.category || config.name, item.title || "", search, payload);
        if (!covers || !url) return;
        const old = previous.get(item.id);
        const keep = old && old.source_url === url && old.status === "ready" && (url.startsWith("/") || old.path);
        db.prepare("INSERT INTO inspiration_covers VALUES(?,?,?,?,?,?,?,?,?,?)").run(sourceRow.tenant_id, sourceRow.id, item.id, url, keep ? "ready" : url.startsWith("/") ? "ready" : "pending", "", keep ? old.path || "" : "", keep ? old.bytes || 0 : 0, keep ? old.etag || "" : "", new Date().toISOString());
    });
}
function summarize(results) {return {results,total:results.reduce((n,row)=>n+row.count,0),successCount:results.filter(row=>row.success).length,failureCount:results.filter(row=>!row.success).length};}
function normalizePrompts(values,source) {
    if (!Array.isArray(values)) throw new Error("Invalid JSON source");
    const seen = new Set();
    const text = value => typeof value==="string" || typeof value==="number" ? String(value) : "";
    const strings = value => Array.isArray(value)?value.map(text).map(v=>v.trim()).filter(Boolean):[];
    const imageUrl = value => {
        if (!value) return "";
        try {const url=new URL(text(value),source.url),check=new URL(url);check.search="";return validateProviderUrl(check.href)?url.href:"";}catch{return "";}
    };
    return values.flatMap((raw,index)=>{
        const item=raw && typeof raw==="object" ? raw : {},title=text(item.title).trim(),prompt=text(item.prompt).trim(),id=text(item.id).trim() || `${source.id}-${String(index+1).padStart(4,"0")}`;
        if (!title || !prompt || seen.has(id)) return [];seen.add(id);
        const referenceImageUrls=strings(item.referenceImageUrls).map(imageUrl).filter(Boolean);
        return [{id,title,prompt,description:text(item.description),coverUrl:imageUrl(item.coverUrl) || referenceImageUrls[0] || "",referenceImageUrls,tags:strings(item.tags),preview:text(item.preview),createdAt:text(item.createdAt),updatedAt:text(item.updatedAt),author:text(item.author),sourceId:source.id,category:source.name,imageMode:text(item.imageMode),imageModel:text(item.imageModel),imageSize:text(item.imageSize),...(Number.isFinite(Number(item.imageCount)) && Number(item.imageCount)>0?{imageCount:Number(item.imageCount)}:{})}];
    });
}

export function ensureInspirationListColumns(db) {
    const names = new Set(db.prepare("PRAGMA table_info(inspiration_items)").all().map(row => row.name));
    for (const [name, type] of [["preview","TEXT NOT NULL DEFAULT ''"],["tags_json","TEXT NOT NULL DEFAULT '[]'"],["description","TEXT NOT NULL DEFAULT ''"],["template_id","TEXT NOT NULL DEFAULT ''"],["item_created_at","TEXT NOT NULL DEFAULT ''"]]) if (!names.has(name)) db.exec(`ALTER TABLE inspiration_items ADD COLUMN ${name} ${type}`);
}
export function backfillInspirationSummaries(db) {
    const update = db.prepare("UPDATE inspiration_items SET preview=?, tags_json=?, description=?, template_id=?, item_created_at=? WHERE tenant_id=? AND source_id=? AND item_id=?");
    const rows = db.prepare("SELECT tenant_id, source_id, item_id, payload_json FROM inspiration_items").all();
    for (const row of rows) {
        const item = JSON.parse(row.payload_json);
        const description = String(item.description || "");
        update.run((description || String(item.prompt || "")).slice(0, 120), JSON.stringify(Array.isArray(item.tags) ? item.tags : []), description, item.template_id || item.templateId || "", item.created_at || item.createdAt || "", row.tenant_id, row.source_id, row.item_id);
    }
    return rows.length;
}
