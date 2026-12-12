import localforage from "localforage";

import type { ReferenceImage } from "@/types/image";
import { defaultEnabled, type NoteSlotId } from "./model";

export type SlotResult = {
    status: "idle" | "running" | "success" | "failed";
    error?: string;
    url?: string;
    storageKey?: string;
    mimeType?: string;
    width?: number;
    height?: number;
    bytes?: number;
};

export type NoteDraft = {
    name: string;
    points: [string, string, string];
    products: ReferenceImage[];
    person: ReferenceImage | null;
    enabled: Record<NoteSlotId, boolean>;
    results: Partial<Record<NoteSlotId, SlotResult>>;
};

const store = localforage.createInstance({ name: "infinite-canvas", storeName: "xhs_product_note" });

export function emptyDraft(): NoteDraft {
    return { name: "", points: ["", "", ""], products: [], person: null, enabled: { ...defaultEnabled }, results: {} };
}

export async function loadNoteDraft() {
    const draft = await store.getItem<NoteDraft>("draft");
    if (!draft?.enabled || !draft.points) return null;
    const results = { ...draft.results };
    for (const id of Object.keys(results) as NoteSlotId[]) {
        if (results[id]?.status === "running") results[id] = { status: "failed", error: "已离开页面，请重试该槽" };
    }
    const points = [draft.points[0] || "", draft.points[1] || "", draft.points[2] || ""] as [string, string, string];
    return { ...emptyDraft(), ...draft, points, enabled: { ...defaultEnabled, ...draft.enabled }, results };
}

export function saveNoteDraft(draft: NoteDraft) {
    return store.setItem("draft", draft);
}
