import { Download, Plus, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Link } from "react-router-dom";
import { App } from "antd";
import { saveAs } from "file-saver";
import { nanoid } from "nanoid";

import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { ImageLightbox } from "@/components/image-lightbox";
import { addImageToAssets } from "@/services/asset-library";
import { uploadImage } from "@/services/image-storage";
import { createZip } from "@/lib/zip";
import { modelOptionName, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import type { ReferenceImage } from "@/types/image";
import { generateSlotImage } from "./generate";
import { extractProductBrief, publicProductUrl, readProductPage } from "./extract";
import { imageExtension, noteMarkdown, noteSlots, safeFileName, slotPrompt, type NoteSlotId } from "./model";
import { emptyDraft, loadNoteDraft, saveNoteDraft, type NoteDraft, type SlotResult } from "./storage";

const fieldClass = "h-10 w-full rounded-xl border border-[#E6E8EE] bg-white px-3 text-[13px] leading-5 text-[#111827] outline-none placeholder:text-[#9CA3AF] focus:border-[#111827] disabled:opacity-40 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100";
const quietButton = "inline-flex h-8 items-center rounded-full px-3 text-[13px] leading-5 text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-40 dark:text-stone-200 dark:hover:bg-white/10";
const inkButton = "inline-flex h-9 items-center rounded-full bg-[#111827] px-4 text-[13px] leading-5 text-white disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF] dark:bg-stone-100 dark:text-stone-950 dark:disabled:bg-stone-800 dark:disabled:text-stone-500";

function previewSrc(image: ReferenceImage) {
    return image.dataUrl || (image.storageKey ? `/api/workspace/media/${image.storageKey}/content` : "");
}

function cancelled(error: unknown, signal: AbortSignal) {
    return signal.aborted || (error instanceof DOMException && error.name === "AbortError");
}

export default function XhsNotePage() {
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const [draft, setDraft] = useState<NoteDraft>(emptyDraft);
    const [hydrated, setHydrated] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [picker, setPicker] = useState<"products" | "person" | null>(null);
    const [runningId, setRunningId] = useState<NoteSlotId | null>(null);
    const [preview, setPreview] = useState<NoteSlotId | null>(null);
    const [dragOver, setDragOver] = useState(false);
    const [productUrl, setProductUrl] = useState("");
    const [extracting, setExtracting] = useState(false);
    const fileRef = useRef<HTMLInputElement>(null);
    const personRef = useRef<HTMLInputElement>(null);
    const abortRef = useRef<AbortController | null>(null);
    const userStop = useRef(false);
    const mounted = useRef(true);
    const draftRef = useRef(draft);
    const configRef = useRef(config);
    draftRef.current = draft;
    configRef.current = config;
    const model = config.imageModel || config.model;
    const point = draft.points.map((item) => item.trim()).find(Boolean) || "";
    const ready = Boolean(draft.name.trim() && draft.products.length);
    const pending = noteSlots.filter((slot) => draft.enabled[slot.id] && (slot.id !== "point" || point) && draft.results[slot.id]?.status !== "success");

    useEffect(() => {
        mounted.current = true;
        void loadNoteDraft().then((saved) => {
            if (!mounted.current) return;
            if (saved) setDraft(saved);
            setHydrated(true);
        });
        return () => {
            mounted.current = false;
            abortRef.current?.abort();
        };
    }, []);

    useEffect(() => {
        if (!hydrated) return;
        const timer = window.setTimeout(() => void saveNoteDraft(draft), 400);
        return () => window.clearTimeout(timer);
    }, [draft, hydrated]);

    const patch = (next: Partial<NoteDraft>) => setDraft((current) => ({ ...current, ...next }));

    async function extractBrief() {
        const current = draftRef.current;
        const image = current.products[0];
        const link = productUrl.trim();
        if (!image && !link) {
            message.warning("先放商品图或商品链接");
            return;
        }
        if (!isAiConfigReady(configRef.current, configRef.current.textModel)) {
            message.warning("请先配置可用的文本模型");
            openConfigDialog();
            return;
        }
        const controller = new AbortController();
        setExtracting(true);
        try {
            const pageText = link ? await readProductPage(publicProductUrl(link), controller.signal) : "";
            const brief = await extractProductBrief(configRef.current, { image, pageText }, controller.signal);
            if (!mounted.current || draftRef.current.products[0]?.id !== image?.id || productUrl.trim() !== link) return;
            patch({
                name: brief.name || draftRef.current.name,
                points: brief.points.some(Boolean) ? brief.points : draftRef.current.points,
            });
            message.success("已填入，可直接修改");
        } catch (error) {
            if (mounted.current) message.error(error instanceof Error ? error.message : "没有识别到商品信息");
        } finally {
            if (mounted.current) setExtracting(false);
        }
    }

    const setResult = (id: NoteSlotId, result: SlotResult) => setDraft((current) => ({ ...current, results: { ...current.results, [id]: result } }));

    async function storedReference(image: ReferenceImage, name: string) {
        if (image.storageKey) return image;
        const stored = await uploadImage(image.dataUrl || image.url || "");
        return { ...image, name, type: stored.mimeType || image.type, dataUrl: stored.url, url: stored.url, storageKey: stored.storageKey };
    }

    async function addFiles(files: File[]) {
        const images = files.filter((file) => file.type.startsWith("image/"));
        const room = 3 - draftRef.current.products.length;
        if (!images.length || room <= 0) {
            if (room <= 0) message.warning("最多 3 张商品图");
            return;
        }
        if (images.length > room) message.warning("最多 3 张商品图");
        setUploading(true);
        try {
            const added: ReferenceImage[] = [];
            for (const file of images.slice(0, room)) added.push(await referenceFromUpload(file));
            setDraft((current) => ({ ...current, products: [...current.products, ...added].slice(0, 3) }));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "商品图上传失败");
        } finally {
            setUploading(false);
        }
    }

    async function referenceFromUpload(file: File) {
        const stored = await uploadImage(file);
        return { id: nanoid(), name: file.name, type: stored.mimeType || file.type, dataUrl: stored.url, url: stored.url, storageKey: stored.storageKey };
    }

    async function referenceFromAsset(payload: InsertAssetPayload) {
        if (payload.kind !== "image") return null;
        const url = payload.dataUrl || (payload.storageKey ? `/api/workspace/media/${payload.storageKey}/content` : "");
        if (!url) return null;
        if (payload.storageKey) return { id: nanoid(), name: payload.title || "商品图", type: "image/png", dataUrl: url, url, storageKey: payload.storageKey };
        const stored = await uploadImage(url);
        return { id: nanoid(), name: payload.title || "商品图", type: stored.mimeType || "image/png", dataUrl: stored.url, url: stored.url, storageKey: stored.storageKey };
    }

    async function insertAsset(payload: InsertAssetPayload) {
        const target = picker;
        setPicker(null);
        if (payload.kind !== "image") return;
        setUploading(true);
        try {
            const image = await referenceFromAsset(payload);
            if (!image) return;
            if (target === "person") patch({ person: image });
            else setDraft((current) => current.products.length >= 3 ? current : { ...current, products: [...current.products, image] });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "商品图读取失败");
        } finally {
            setUploading(false);
        }
    }

    function onDrop(event: DragEvent) {
        event.preventDefault();
        setDragOver(false);
        void addFiles(Array.from(event.dataTransfer.files));
    }

    async function runIds(ids: NoteSlotId[]) {
        if (abortRef.current) {
            message.info("已有槽位正在生成");
            return;
        }
        const currentConfig = configRef.current;
        const currentModel = currentConfig.imageModel || currentConfig.model;
        if (!isAiConfigReady(currentConfig, currentModel)) {
            message.warning("请先完成生成配置");
            openConfigDialog(true);
            return;
        }
        const current = draftRef.current;
        if (!current.name.trim() || !current.products.length) {
            message.warning("先填写商品名并放入商品图");
            return;
        }
        userStop.current = false;
        const controller = new AbortController();
        abortRef.current = controller;
        let failed = "";
        try {
            for (const id of ids) {
                if (controller.signal.aborted || !mounted.current) break;
                setRunningId(id);
                const error = await runOne(id, controller.signal);
                if (error) failed = ids.length > 1 ? "有槽位失败，可单独重试" : error;
            }
        } finally {
            if (mounted.current) setRunningId(null);
            abortRef.current = null;
        }
        if (mounted.current && failed && !userStop.current) message.error(failed);
    }

    async function runOne(id: NoteSlotId, signal: AbortSignal): Promise<string> {
        const slot = noteSlots.find((item) => item.id === id);
        const current = draftRef.current;
        const sellingPoint = current.points.map((item) => item.trim()).find(Boolean) || "";
        if (!slot || !current.enabled[id] || (id === "point" && !sellingPoint)) return "";
        setResult(id, { status: "running" });
        try {
            const products = await Promise.all(current.products.map((image, index) => storedReference(image, image.name || `商品图 ${index + 1}`)));
            const person = current.person && slot.usesPerson ? await storedReference(current.person, current.person.name || "人物参考") : null;
            const references = person ? [...products, person] : products;
            const prompt = slotPrompt(id, { name: current.name.trim(), productCount: products.length, hasPerson: Boolean(person), point: sellingPoint });
            const image = await generateSlotImage(configRef.current, prompt, references, signal, () => userStop.current);
            if (!mounted.current) return "";
            setResult(id, { status: "success", ...image });
            try {
                await addImageToAssets(image, { title: `${current.name.trim()} ${slot.title}`, origin: "generated", source: "商品笔记", metadata: { prompt, size: "3:4", count: "1", assetKey: `xhs-note:${id}:${image.storageKey || image.url}` } });
            } catch {
                if (mounted.current) message.warning("图片已生成，自动保存到内容库失败");
            }
            return "";
        } catch (error) {
            if (!mounted.current) return "";
            const text = cancelled(error, signal) ? "已取消" : error instanceof Error ? error.message : "生成失败";
            setResult(id, { status: "failed", error: text });
            return cancelled(error, signal) ? "" : text;
        }
    }

    async function exportPack() {
        const done = noteSlots.flatMap((slot) => {
            const result = draft.results[slot.id];
            return result?.status === "success" && result.url ? [{ slot, result }] : [];
        });
        if (!done.length) return;
        try {
            const folder = safeFileName(draft.name);
            const files = await Promise.all(done.map(async ({ slot, result }) => {
                const response = await fetch(result.url!, { credentials: "same-origin" });
                if (!response.ok) throw new Error(`${slot.title}读取失败`);
                const blob = await response.blob();
                return { name: `${folder}/${slot.fileBase}.${imageExtension(result.mimeType || blob.type)}`, data: blob };
            }));
            files.push({ name: `${folder}/笔记文案.md`, data: new Blob([noteMarkdown(draft.name.trim() || folder, draft.points)], { type: "text/markdown;charset=utf-8" }) });
            saveAs(await createZip(files), `${folder}.zip`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导出失败");
        }
    }

    const successCount = noteSlots.filter((slot) => draft.results[slot.id]?.status === "success").length;
    const previewResult = preview ? draft.results[preview] : undefined;

    return (
        <div data-testid="xhs-note-page" className="flex h-full min-h-0 flex-col bg-white text-[#111827] dark:bg-stone-950 dark:text-stone-100">
            <header className="flex shrink-0 items-center justify-between gap-3 px-6 pb-3 pt-4">
                <div className="min-w-0">
                    <h1 className="text-base font-medium leading-6">商品笔记</h1>
                    <p className="mt-0.5 text-[13px] leading-5 text-[#6B7280]">小红书电商。同一件商品，交出一组 3:4 图和一份文案。</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    <button type="button" className={quietButton} disabled={!successCount || Boolean(runningId)} onClick={() => void exportPack()}><Download className="mr-1 size-4" />导出</button>
                    <button type="button" className={inkButton} disabled={!runningId && (!ready || !pending.length || uploading)} onClick={() => runningId ? (userStop.current = true, abortRef.current?.abort()) : void runIds(pending.map((slot) => slot.id))}>
                        <Sparkles className="mr-1 size-4" />{runningId ? "停止" : "生成未完成"}
                    </button>
                </div>
            </header>
            <main className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto min-[1100px]:grid-cols-[minmax(280px,360px)_minmax(0,1fr)] min-[1100px]:overflow-hidden">
                <section className="min-h-0 space-y-4 overflow-y-auto border-b border-[#F3F4F6] px-6 py-5 min-[1100px]:border-b-0 min-[1100px]:border-r dark:border-stone-800">
                    <div>
                        <div className="mb-2 text-sm font-medium leading-5">商品图</div>
                        <div className={`rounded-2xl border px-3 py-3 ${dragOver ? "border-[#111827] bg-[#F3F4F6] dark:border-stone-100 dark:bg-stone-900" : "border-[#E6E8EE] dark:border-stone-700"}`} onDragEnter={(event) => { event.preventDefault(); setDragOver(true); }} onDragOver={(event) => { event.preventDefault(); }} onDragLeave={() => setDragOver(false)} onDrop={onDrop}>
                            <div className="grid grid-cols-4 gap-2">
                                {draft.products.map((image) => (
                                    <div key={image.id} className="group relative aspect-square overflow-hidden rounded-xl bg-[#F3F4F6] dark:bg-stone-900">
                                        <img src={previewSrc(image)} alt={image.name} className="size-full object-cover" />
                                        <button type="button" aria-label="移除商品图" disabled={Boolean(runningId)} className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-white/80 text-[#111827] opacity-0 shadow-sm transition-opacity hover:bg-white focus-visible:opacity-100 group-hover:opacity-100 disabled:pointer-events-none [@media(pointer:coarse)]:opacity-100" onClick={() => patch({ products: draft.products.filter((item) => item.id !== image.id) })}><X className="size-3" strokeWidth={2.25} /></button>
                                    </div>
                                ))}
                                {draft.products.length < 3 ? <button type="button" aria-label="上传商品图" disabled={uploading || Boolean(runningId)} className="grid aspect-square place-items-center rounded-xl bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB] disabled:opacity-40 dark:bg-stone-800 dark:text-stone-200" onClick={() => fileRef.current?.click()}><Plus className="size-5" /></button> : null}
                            </div>
                            <div className="mt-2 flex gap-2">
                                <button type="button" className={quietButton} disabled={uploading || Boolean(runningId) || draft.products.length >= 3} onClick={() => setPicker("products")}>从内容库选择</button>
                            </div>
                            <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(event) => { void addFiles(Array.from(event.target.files || [])); event.target.value = ""; }} />
                        </div>
                        <p className="mt-2 text-xs leading-5 text-[#6B7280]">第一张是唯一主体。换商品图不会自动重做已完成的槽。</p>
                    </div>
                    <div>
                        <div className="mb-2 flex items-center justify-between gap-2">
                            <label className="text-sm font-medium leading-5" htmlFor="xhs-product-url">商品链接</label>
                            <button type="button" className={quietButton} disabled={extracting || Boolean(runningId) || uploading || (!productUrl.trim() && !draft.products.length)} onClick={() => void extractBrief()}>{extracting ? "识别中" : "识别并填入"}</button>
                        </div>
                        <input id="xhs-product-url" aria-label="商品链接" className={fieldClass} value={productUrl} disabled={extracting || Boolean(runningId)} placeholder="可选，粘贴商品页链接" onChange={(event) => setProductUrl(event.target.value)} />
                        <p className="mt-2 text-xs leading-5 text-[#6B7280]">有图就看图，有链接再补页面文字。结果填进下面，可直接改。</p>
                    </div>
                    <label className="block text-sm font-medium leading-5">商品名
                        <input aria-label="商品名" className={`${fieldClass} mt-2`} value={draft.name} disabled={Boolean(runningId) || extracting} placeholder="例如：玻色因修护面霜" onChange={(event) => patch({ name: event.target.value })} />
                    </label>
                    <div>
                        <div className="mb-2 text-sm font-medium leading-5">卖点</div>
                        <div className="space-y-2">
                            {draft.points.map((item, index) => <input key={index} aria-label={`卖点 ${index + 1}`} className={fieldClass} value={item} disabled={Boolean(runningId) || extracting} placeholder={index === 0 ? "第一条会用于卖点槽和标题" : "可选"} onChange={(event) => patch({ points: draft.points.map((pointItem, pointIndex) => pointIndex === index ? event.target.value : pointItem) as NoteDraft["points"] })} />)}
                        </div>
                    </div>
                    <div>
                        <div className="mb-2 text-sm font-medium leading-5">人物或风格参考</div>
                        <div className="flex items-center gap-3">
                            {draft.person ? <div className="group relative size-16 overflow-hidden rounded-xl bg-[#F3F4F6]">
                                <img src={previewSrc(draft.person)} alt={draft.person.name} className="size-full object-cover" />
                                <button type="button" aria-label="移除人物参考" disabled={Boolean(runningId)} className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-white/80 text-[#111827]" onClick={() => patch({ person: null })}><X className="size-3" strokeWidth={2.25} /></button>
                            </div> : <button type="button" aria-label="上传人物参考" disabled={uploading || Boolean(runningId)} className="grid size-16 place-items-center rounded-xl bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB] disabled:opacity-40 dark:bg-stone-800 dark:text-stone-200" onClick={() => personRef.current?.click()}><Plus className="size-5" /></button>}
                            <button type="button" className={quietButton} disabled={uploading || Boolean(runningId)} onClick={() => setPicker("person")}>从内容库选择</button>
                        </div>
                        <input ref={personRef} type="file" accept="image/*" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void referenceFromUpload(file).then((image) => patch({ person: image })).catch((error) => message.error(error instanceof Error ? error.message : "参考图上传失败")); }} />
                        <p className="mt-2 text-xs leading-5 text-[#6B7280]">只用于使用槽。没有这张图时，不发明特定人脸。</p>
                    </div>
                    <p className="text-xs leading-5 text-[#6B7280]">模型 {modelOptionName(model) || "未选择"} · 清晰度 {config.quality || "自动"} · 本页固定 3:4，每槽 1 张。模型和清晰度到 <Link className="underline" to="/image">图片创作</Link> 改，这里不改保存的比例和张数。</p>
                </section>
                <section className="min-h-0 overflow-y-auto px-6 py-5">
                    <div className="grid grid-cols-1 gap-3 min-[720px]:grid-cols-2">
                        {noteSlots.map((slot) => {
                            const result = draft.results[slot.id];
                            const blocked = slot.id === "point" && !point;
                            const enabled = draft.enabled[slot.id] && !blocked;
                            const action = result?.status === "failed" ? "重试" : result?.status === "success" ? "重新生成" : "生成";
                            return (
                                <article key={slot.id} className={`rounded-2xl border border-[#E6E8EE] p-3 dark:border-stone-800 ${enabled ? "" : "opacity-60"}`}>
                                    <div className="flex items-start justify-between gap-2">
                                        <label className="flex min-w-0 items-center gap-2 text-sm font-medium leading-5">
                                            <input type="checkbox" className="size-4" checked={draft.enabled[slot.id]} disabled={Boolean(runningId) || blocked} onChange={(event) => patch({ enabled: { ...draft.enabled, [slot.id]: event.target.checked } })} />
                                            <span>{slot.title}</span>
                                        </label>
                                        <span className="shrink-0 text-xs leading-5 text-[#6B7280]">{slot.fileBase}</span>
                                    </div>
                                    <p className="mt-1 text-xs leading-5 text-[#6B7280]">{blocked ? "先写一条卖点" : slot.hint}</p>
                                    <button type="button" className="mt-2 flex aspect-[3/4] max-h-64 w-full items-center justify-center overflow-hidden rounded-xl bg-[#FBFBFC] disabled:cursor-default dark:bg-stone-950" disabled={!result?.url} onClick={() => result?.url && setPreview(slot.id)}>
                                        {result?.url ? <img src={result.url} alt={slot.title} className="size-full object-contain" /> : <span className="text-xs text-[#9CA3AF]">{result?.status === "running" || runningId === slot.id ? "生成中" : "未生成"}</span>}
                                    </button>
                                    <div className="mt-2 flex items-center justify-between gap-2">
                                        <span className="min-w-0 truncate text-xs leading-5 text-[#6B7280]">{result?.status === "failed" ? result.error : result?.status === "success" ? "已完成" : runningId === slot.id ? "生成中" : "未生成"}</span>
                                        <button type="button" className={quietButton} disabled={!enabled || !ready || Boolean(runningId) || uploading} onClick={() => void runIds([slot.id])}>{action}</button>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                </section>
            </main>
            <AssetPickerModal open={picker !== null} imageOnly onInsert={(payload) => void insertAsset(payload)} onClose={() => setPicker(null)} />
            {preview && previewResult?.url ? <ImageLightbox variant="light" images={[{ id: preview, src: previewResult.url, alt: preview, filename: `${noteSlots.find((slot) => slot.id === preview)?.fileBase || preview}.${imageExtension(previewResult.mimeType)}` }]} index={0} onIndex={() => undefined} onClose={() => setPreview(null)} /> : null}
        </div>
    );
}
