import { z } from "zod";
import { InputError } from "../catalog.mjs";

export const PROTOCOL_VERSION = 1;
const id = z.uuid();
export const referenceSchema = z.strictObject({ id, title: z.string().trim().min(1) });
export const planSchema = z.strictObject({ type: z.literal("creative_plan"), goal: z.string().trim().min(1), prompt: z.string().trim().min(1), note: z.string().trim().min(1).optional(), references: z.array(referenceSchema), mode: z.enum(["create", "optimize_prompt"]).optional(), originalPrompt: z.string().trim().min(1).optional() });
export const replySchema = z.discriminatedUnion("type", [z.strictObject({ type: z.literal("message"), message: z.string().trim().min(1) }), planSchema]);
export const agentConfigSchema = z.strictObject({ channelId: z.string().trim().min(1), model: z.string().trim().min(1) });
export const sendSchema = z.strictObject({ requestId: id, draftVersion: z.number().int().positive(), message: z.string().trim().min(1), referenceIds: z.array(id), agent: agentConfigSchema });
export const draftSchema = z.strictObject({ version: z.number().int().positive(), message: z.string(), referenceIds: z.array(id) });
export const editSchema = z.strictObject({ version: z.number().int().positive(), plan: planSchema.omit({ mode: true, originalPrompt: true, note: true }) });
export const versionSchema = z.strictObject({ version: z.number().int().positive() });
export const generateSchema = versionSchema.extend({ image: agentConfigSchema, quality: z.enum(["low", "medium", "high", "standard", "hd", "xhigh", "max"]).optional(), size: z.string().regex(/^(\d+x\d+|auto|(?:1|2|4|8)k(?: (?:1:1|1:4|1:8|2:3|3:2|3:4|4:1|4:3|4:5|5:4|8:1|9:16|16:9|21:9))?|(?:1:1|1:4|1:8|2:3|3:2|3:4|4:1|4:3|4:5|5:4|8:1|9:16|16:9|21:9))$/i).optional(), background: z.literal("transparent").optional(), outputFormat: z.enum(["png", "jpeg", "webp", "gif"]).optional(), frameCount: z.string().regex(/^\d+$/).optional(), frameDurationMs: z.string().regex(/^\d+$/).optional() });
export const retrySchema = z.strictObject({ requestId: id, agent: agentConfigSchema });
export const selectionSchema = z.strictObject({ threadId: id });
export const importSchema = z.strictObject({ sourceThreadId: id, assetId: id });
export const mediaAssetSchema = z.strictObject({ storageKey: id, title: z.string().trim().min(1).optional() });
export const threadSchema = z.strictObject({ revision: z.number().int().positive(), title: z.string().trim().min(1) });

export function parse(schema, data) {
    const result = schema.safeParse(data);
    if (!result.success) throw new InputError("请求内容无效或包含不支持的字段");
    return result.data;
}
export function checkVersion(actual, expected) {
    if (actual !== expected) throw new InputError("内容已在其他页面更新，请刷新后再保存；当前编辑内容仍保留", 409);
}
