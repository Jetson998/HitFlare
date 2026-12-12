import { openAIImageFields, requestEdit } from "@/services/api/image";
import { assertGenerationSession, bindGenerationOutput, cancelGeneration, createGeneration, dispatchServerImage, generationCallError, recordGenerationOperation, waitServerImage, type GenerationContext } from "@/services/api/generations";
import { sessionIdentity } from "@/services/api/workspace";
import { uploadImage } from "@/services/image-storage";
import { imageRunsOnServer, type AiConfig } from "@/stores/use-config-store";
import type { ReferenceImage } from "@/types/image";

export type SlotImage = {
    url: string;
    storageKey?: string;
    mimeType: string;
    width: number;
    height: number;
    bytes: number;
};

export async function generateSlotImage(config: AiConfig, prompt: string, references: ReferenceImage[], signal: AbortSignal, shouldCancel: () => boolean): Promise<SlotImage> {
    const model = config.imageModel || config.model;
    const requestConfig = { ...config, model, size: "3:4", count: "1" };
    if (imageRunsOnServer(requestConfig)) openAIImageFields(requestConfig);
    if (signal.aborted) throw new DOMException("已取消", "AbortError");
    const identity = sessionIdentity();
    const task = await createGeneration("image", requestConfig, prompt, references, 1);
    assertGenerationSession(identity);
    const context: GenerationContext = { taskId: task.taskId, slotIndex: 0, sessionId: identity, signal };
    try {
        if (signal.aborted) throw new DOMException("已取消", "AbortError");
        if (imageRunsOnServer(requestConfig)) {
            await dispatchServerImage(task.taskId, { slotIndex: 0, ...openAIImageFields(requestConfig) }, identity);
            const done = await waitServerImage(task.taskId, 0, identity, signal);
            assertGenerationSession(identity);
            if (signal.aborted) throw new DOMException("已取消", "AbortError");
            if (done.call.status !== "succeeded") throw new Error(generationCallError(done.call));
            const media = done.task.outputs.find((item) => item.callId === done.call.callId && item.media)?.media;
            if (!media) throw new Error("模型已生成，输出尚未全部保存");
            return { url: media.url, storageKey: media.storageKey || media.id, mimeType: media.mimeType, width: media.width, height: media.height, bytes: media.bytes };
        }
        const images = await requestEdit(requestConfig, prompt, references, { signal, generation: context });
        assertGenerationSession(identity);
        const image = images[0];
        if (!image) throw new Error("接口没有返回图片");
        if (signal.aborted) throw new DOMException("已取消", "AbortError");
        try {
            if (image.tracking?.ready && !image.tracking.ready()) throw new Error("生成调用记录尚未保存");
            const stored = await uploadImage(image.dataUrl, { signal });
            assertGenerationSession(identity);
            if (image.tracking) await bindGenerationOutput(context, image.tracking.callId, image.tracking.outputIndex, stored.storageKey!);
            return { url: stored.url, storageKey: stored.storageKey, mimeType: stored.mimeType, width: stored.width, height: stored.height, bytes: stored.bytes };
        } catch (error) {
            if (signal.aborted) throw error;
            try { await recordGenerationOperation(context, error, image.tracking?.ready && !image.tracking.ready() ? "history_save" : "media_save"); } catch { /* 结果仍返回给页面 */ }
            return { url: image.dataUrl, mimeType: "image/png", width: 0, height: 0, bytes: 0 };
        }
    } catch (error) {
        if (signal.aborted && shouldCancel()) {
            try { await cancelGeneration(task.taskId); } catch { /* 保留取消原因 */ }
        }
        throw error;
    }
}
