import { create } from "zustand";
import { CreativeApiError, creativeRequest, type CreativeAgentConfig, type CreativeDraft, type CreativePlan, type CreativeReference, type CreativeSnapshot, type CreativeSummary } from "@/services/api/creative-agent";
import { useUserStore } from "./use-user-store";
import { modelCapabilityOf, resolveModelSelection, decodeChannelModel, useConfigStore } from "./use-config-store";

type Draft = CreativeDraft & { dirty?: boolean; error?: string };
type PlanEdit = { plan: CreativePlan; version: number };
export type ImageRun = { threadId: string; itemId: string; taskId: string };
type State = {
    owner: string; panelOpen: boolean; view: "chat" | "history"; activeId: string;
    threads: CreativeSummary[]; threadCursor: string | null; snapshots: Record<string, CreativeSnapshot>; drafts: Record<string, Draft>;
    edits: Record<string, PlanEdit>; assets: Record<string, CreativeReference>; sending: Record<string, boolean>; retrying: Record<string, boolean>;
    imageRun: ImageRun | null; ready: boolean; error: string; openingId: string;
    open: () => void; close: () => void; toggle: () => void;
    watch: (owner: string) => () => void;
    reconnect: () => void;
    init: (owner: string) => Promise<void>; refresh: () => Promise<void>; searchThreads: (query: string) => Promise<void>; load: (id: string) => Promise<void>;
    select: (id: string) => Promise<void>; newThread: () => Promise<string>;
    accept: (snapshot: CreativeSnapshot) => void; updateDraft: (id: string, patch: Partial<Draft>) => void;
    saveDraft: (id: string) => Promise<void>; send: (id: string) => Promise<void>; retry: (id: string, turnId: string) => Promise<void>;
    mutate: (id: string, suffix: string, method: string, body: unknown) => Promise<void>;
    setImageRun: (run: ImageRun | null) => void;
};

let stopWatching: (() => void) | null = null;
let reconnect: (() => void) | null = null;
let epoch = 0;
let threadQuery = "";
let listEpoch = 0;
const threadPath = (cursor = "") => `threads?limit=50${threadQuery ? `&q=${encodeURIComponent(threadQuery)}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
const saves = new Map<string, Promise<void>>();
const pendingSend = new Map<string, { requestId: string; draftVersion: number; message: string; referenceIds: string[]; agent: CreativeAgentConfig }>();
const pendingRetry = new Map<string, { requestId: string; agent: CreativeAgentConfig }>();
const rejected = (error: unknown) => error instanceof CreativeApiError && (error.status < 500 || error.status === 503);
const olderRequests = new Set<string>();
const initial = { owner: "", panelOpen: false, view: "chat" as const, activeId: "", threads: [], threadCursor: null as string | null, snapshots: {}, drafts: {}, edits: {}, assets: {}, sending: {}, retrying: {}, imageRun: null, ready: false, error: "", openingId: "" };
const sameDraft = (left: Draft | undefined, right: CreativeDraft) => Boolean(left && left.message === right.message && JSON.stringify(left.referenceIds) === JSON.stringify(right.referenceIds));
function mergeThreads(primary: CreativeSummary[], loaded: CreativeSummary[], active: CreativeSummary[]) {
    const map = new Map<string, CreativeSummary>();
    for (const item of [...loaded, ...primary]) map.set(item.id, item);
    for (const item of active) map.set(item.id, item);
    return [...map.values()].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
}

function currentAgentConfig(): CreativeAgentConfig {
    const config = useConfigStore.getState().config;
    const selected = config.textModel;
    const requestConfig = resolveModelSelection(config, selected);
    if (modelCapabilityOf(config, selected) !== "text" || requestConfig.apiFormat !== "openai" || !requestConfig.baseUrl.trim() || !useConfigStore.getState().isAiConfigReady(config,selected) || !requestConfig.model.trim()) throw new Error("请先在配置与用户偏好中配置可用的 OpenAI 文本模型渠道");
    const channelId=decodeChannelModel(selected)?.channelId;
    if(!channelId) throw new Error("请选择已保存的模型渠道");
    return {channelId,model:requestConfig.model};
}

export const useCreativeAgentStore = create<State>((set, get) => ({
    ...initial,
    open: () => set({ panelOpen: true }),
    close: () => set({ panelOpen: false }),
    toggle: () => set(state => ({ panelOpen: !state.panelOpen })),
    reconnect: () => reconnect?.(),
    init: async owner => {
        if (get().owner === owner) return get().refresh();
        threadQuery = "";
        const currentEpoch = ++epoch;
        set({ ...initial, owner, panelOpen: get().panelOpen });
        try { await get().refresh(); } catch (error) { if (currentEpoch === epoch) set({ owner: "" }); throw error; }
    },
    watch: owner => {
        stopWatching?.();
        let source: EventSource | null = null;
        let disposed = false;
        let revision = 0;
        const disconnect = () => { revision++; source?.close(); source = null; };
        const sync = () => {
            disconnect();
            if (disposed || !get().panelOpen || document.visibilityState !== "visible" || useUserStore.getState().user?.id !== owner) return;
            const currentRevision = revision;
            const current = () => revision === currentRevision && !disposed && get().panelOpen && document.visibilityState === "visible" && useUserStore.getState().user?.id === owner;
            const report = (error: Error) => { if (current()) set({ error: error.message }); };
            void (async () => {
                await get().init(owner);
                if (!current()) return;
                const connection = new EventSource(`/api/agent/events?owner=${encodeURIComponent(owner)}`);
                source = connection;
                // Re-read after subscribing to recover replies completed while hidden or reconnecting.
                connection.addEventListener("ready", () => {
                    if (!current()) return;
                    void (async () => {
                        await get().refresh();
                        if (!current()) return;
                        if (get().activeId) await get().load(get().activeId);
                        if (current()) set({ error: "" });
                    })().catch(report);
                });
                connection.addEventListener("change", event => {
                    if (!current() || get().owner !== owner) return;
                    const data = JSON.parse((event as MessageEvent).data);
                    if (data.userId !== owner) return;
                    if (data.thread) set(state => ({ threads: mergeThreads([data.thread], state.threads, []) }));
                    else if (!data.meta) void get().refresh().catch(report);
                    if (data.meta) {
                        set(state => {
                            const current = state.snapshots[data.threadId];
                            if (!current || !data.thread) return {};
                            return { snapshots: { ...state.snapshots, [data.threadId]: { ...current, thread: { ...current.thread, title: data.thread.title, revision: data.thread.revision, updatedAt: data.thread.updatedAt } } } };
                        });
                    } else if (get().snapshots[data.threadId] || data.threadId === get().activeId) void get().load(data.threadId).catch(report);
                });
            })().catch(report);
        };
        const stop = () => {
            disposed = true; disconnect();
            document.removeEventListener("visibilitychange", sync);
            window.removeEventListener("pagehide", disconnect);
            window.removeEventListener("pageshow", sync);
            if (stopWatching === stop) { stopWatching = null; reconnect = null; }
        };
        stopWatching = stop; reconnect = sync;
        document.addEventListener("visibilitychange", sync);
        window.addEventListener("pagehide", disconnect);
        window.addEventListener("pageshow", sync);
        sync();
        return stop;
    },
    refresh: async () => {
        const owner = get().owner; const currentEpoch = epoch; const requestEpoch = ++listEpoch; if (!owner) return;
        const list = await creativeRequest<{ threads: CreativeSummary[]; nextCursor: string | null; active: CreativeSummary[]; selectedThreadId: string }>(owner, threadPath());
        const config = await creativeRequest<{ protocolVersion: number }>(owner, "config");
        if (get().owner !== owner || currentEpoch !== epoch || requestEpoch !== listEpoch) return;
        if (config.protocolVersion !== 1) throw new Error("创作 Agent 协议已更新，请刷新页面");
        set(state => ({ threads: threadQuery ? list.threads : mergeThreads(list.threads, state.threads, list.active), threadCursor: list.nextCursor, ready: true }));
        if (!get().activeId) {
            const id = list.threads.find(thread => thread.id === list.selectedThreadId)?.id || list.threads[0]?.id;
            if (id) { set({ activeId: id }); await get().load(id); }
        } else if (!get().snapshots[get().activeId]) await get().load(get().activeId);
        const newest = list.threads[0]?.id;
        if (newest && !get().snapshots[newest]) void get().load(newest);
    },
    searchThreads: async query => {
        threadQuery = query.trim();
        await get().refresh();
    },
    loadMoreThreads: async () => {
        const cursor = get().threadCursor; if (!cursor) return;
        const owner = get().owner; const requestEpoch = listEpoch;
        const page = await creativeRequest<{ threads: CreativeSummary[]; nextCursor: string | null; reset?: boolean }>(owner, threadPath(cursor));
        if (get().owner !== owner || requestEpoch !== listEpoch) return;
        if (page.reset) { set({ threadCursor: null }); await get().refresh(); return; }
        set(state => ({ threads: threadQuery ? [...state.threads, ...page.threads.filter(item => !state.threads.some(known => known.id === item.id))] : mergeThreads(state.threads, page.threads, []), threadCursor: page.nextCursor }));
    },
    accept: snapshot => {
        if (snapshot.thread.userId && snapshot.thread.userId !== get().owner) return;
        if (snapshot.protocolVersion !== 1) return;
        const id = snapshot.thread.id; const previous = get().snapshots[id];
        if (snapshot.metaOnly) {
            set(state => ({
                threads: state.threads.map(item => item.id === id ? { ...item, title: snapshot.thread.title, revision: snapshot.thread.revision, updatedAt: snapshot.thread.updatedAt } : item),
                snapshots: previous ? { ...state.snapshots, [id]: { ...previous, thread: { ...previous.thread, title: snapshot.thread.title, revision: snapshot.thread.revision, updatedAt: snapshot.thread.updatedAt, draft: snapshot.thread.draft || previous.thread.draft } } } : state.snapshots,
            }));
            return;
        }
        if (snapshot.thread.userId !== get().owner) return;
        if (previous && previous.thread.revision > snapshot.thread.revision) return;
        set(state => ({
            snapshots: { ...state.snapshots, [id]: snapshot },
            assets: { ...state.assets, ...Object.fromEntries(snapshot.assets.map(asset => [asset.id, asset])) },
            drafts: state.drafts[id]?.dirty || state.sending[id] ? state.drafts : { ...state.drafts, [id]: snapshot.thread.draft },
        }));
    },
    load: async id => {
        const owner = get().owner; const currentEpoch = epoch;
        const snapshot = await creativeRequest<CreativeSnapshot>(owner, `threads/${id}?limit=20`);
        if (get().owner === owner && currentEpoch === epoch) get().accept(snapshot);
    },
    loadOlder: async id => {
        const current = get().snapshots[id]; const before = current?.nextBefore; if (!before || olderRequests.has(id)) return false;
        olderRequests.add(id);
        const owner = get().owner;
        try {
            const page = await creativeRequest<CreativeSnapshot>(owner, `threads/${id}?limit=20&before=${before}`);
            if (get().owner !== owner) return false;
            set(state => {
                const existing = state.snapshots[id]?.thread.messages || [];
                const known = new Set(existing.map(item => item.itemId));
                const added = page.thread.messages.filter(item => !known.has(item.itemId));
                return { snapshots: { ...state.snapshots, [id]: { ...page, thread: { ...page.thread, messages: [...added, ...existing] } } } };
            });
            return true;
        } finally { olderRequests.delete(id); }
    },
    select: async id => {
        const known = Boolean(get().snapshots[id]);
        set({ activeId: id, view: "chat", error: "", openingId: known ? "" : id });
        try { await Promise.all([get().load(id), creativeRequest(get().owner, "selection", "PUT", { threadId: id })]); }
        finally { if (get().openingId === id) set({ openingId: "" }); }
    },
    newThread: async () => {
        const owner = get().owner; const currentEpoch = epoch;
        const current = get().snapshots[get().activeId]?.thread;
        if (current && !current.messages.some(message => message.role === "user" && message.content) && !current.runs.some(run => run.status === "running")) {
            set({ view: "chat", error: "" });
            return current.id;
        }
        const snapshot = await creativeRequest<CreativeSnapshot>(owner, "threads", "POST");
        if (get().owner !== owner || currentEpoch !== epoch) throw new Error("账号已切换");
        get().accept(snapshot);
        const created = snapshot.thread;
        set(state => ({ activeId: created.id, view: "chat", error: "", threads: [{ id: created.id, title: created.title, revision: created.revision, updatedAt: created.updatedAt, preview: "", running: false }, ...state.threads.filter(item => item.id !== created.id)] }));
        await creativeRequest(owner, "selection", "PUT", { threadId: created.id });
        await get().refresh();
        return created.id;
    },
    updateDraft: (id, patch) => {
        set(state => ({ drafts: { ...state.drafts, [id]: { ...state.drafts[id], ...patch, dirty: true } } }));
        if (!get().drafts[id].error) void get().saveDraft(id).catch(() => undefined);
    },
    saveDraft: id => {
        const owner = get().owner; const currentEpoch = epoch; const key = `${currentEpoch}:${id}`;
        const existing = saves.get(key); if (existing) return existing;
        const promise = (async () => {
            while (get().owner === owner && currentEpoch === epoch && get().drafts[id]?.dirty) {
                const draft = get().drafts[id];
                try {
                    const snapshot = await creativeRequest<CreativeSnapshot>(owner, `threads/${id}/draft`, "PUT", { message: draft.message, referenceIds: draft.referenceIds, version: draft.version });
                    if (get().owner !== owner || currentEpoch !== epoch) return;
                    set(state => { const latest = state.drafts[id]; return { drafts: { ...state.drafts, [id]: { ...latest, version: snapshot.thread.draft.version, dirty: !sameDraft(latest, draft), error: undefined } } }; });
                    get().accept(snapshot);
                } catch (error) {
                    if (get().owner === owner && currentEpoch === epoch) set(state => ({ drafts: { ...state.drafts, [id]: { ...state.drafts[id], error: error instanceof Error ? error.message : "草稿保存失败" } } }));
                    throw error;
                }
            }
        })().finally(() => saves.delete(key));
        saves.set(key, promise); return promise;
    },
    send: async id => {
        if (get().sending[id]) return;
        const owner = get().owner; const currentEpoch = epoch; const key = `${currentEpoch}:${id}`;
        set(state => ({ sending: { ...state.sending, [id]: true }, error: "" }));
        try {
            await get().saveDraft(id);
            if (get().owner !== owner || currentEpoch !== epoch) return;
            const draft = get().drafts[id]; const agent = currentAgentConfig();
            const old = pendingSend.get(key);
            const body = old && old.message === draft.message && JSON.stringify(old.referenceIds) === JSON.stringify(draft.referenceIds) && JSON.stringify(old.agent) === JSON.stringify(agent) ? old : { requestId: crypto.randomUUID(), draftVersion: draft.version, message: draft.message, referenceIds: draft.referenceIds, agent };
            pendingSend.set(key, body);
            const snapshot = await creativeRequest<CreativeSnapshot>(owner, `threads/${id}/turns`, "POST", body);
            if (get().owner !== owner || currentEpoch !== epoch) return;
            pendingSend.delete(key);
            set(state => ({ sending: { ...state.sending, [id]: false }, drafts: { ...state.drafts, [id]: snapshot.thread.draft } }));
            get().accept(snapshot); await get().refresh();
        } catch (error) { if (rejected(error)) pendingSend.delete(key); throw error; }
        finally { if (get().owner === owner && currentEpoch === epoch) set(state => ({ sending: { ...state.sending, [id]: false } })); }
    },
    retry: async (id, turnId) => {
        if (get().retrying[turnId]) return;
        const owner = get().owner; const currentEpoch = epoch; const key = `${currentEpoch}:${id}:${turnId}`;
        const agent = currentAgentConfig(); const previous = pendingRetry.get(key);
        const requestId = previous && JSON.stringify(previous.agent) === JSON.stringify(agent) ? previous.requestId : crypto.randomUUID(); pendingRetry.set(key, { requestId, agent });
        set(state => ({ retrying: { ...state.retrying, [turnId]: true } }));
        try { await get().mutate(id, `/turns/${turnId}/retry`, "POST", { requestId, agent }); pendingRetry.delete(key); }
        catch (error) { if (rejected(error)) pendingRetry.delete(key); throw error; }
        finally { if (get().owner === owner && currentEpoch === epoch) set(state => ({ retrying: { ...state.retrying, [turnId]: false } })); }
    },
    mutate: async (id, suffix, method, body) => {
        const owner = get().owner; const currentEpoch = epoch;
        const snapshot = await creativeRequest<CreativeSnapshot>(owner, `threads/${id}${suffix}`, method, body);
        if (get().owner === owner && currentEpoch === epoch) get().accept(snapshot);
    },
    setImageRun: imageRun => set({ imageRun }),
}));

const stopUserSubscription = useUserStore.subscribe((state, previous) => {
    if (state.user?.id === previous.user?.id) return;
    stopWatching?.(); epoch++; pendingSend.clear(); pendingRetry.clear();
    useCreativeAgentStore.setState({ ...initial });
});

if (import.meta.hot) import.meta.hot.dispose(() => { stopWatching?.(); epoch++; stopUserSubscription(); });
