import { requestImageQuestion, type AiTextMessage } from "@/services/api/image";
import { imageToDataUrl } from "@/services/image-storage";
import { resolveModelForCapability, type AiConfig } from "@/stores/use-config-store";
import type { ReferenceImage } from "@/types/image";

export type ProductBrief = { name: string; points: [string, string, string] };

const pageLimit = 12000;

export function publicProductUrl(value: string) {
    const raw = value.trim();
    if (!raw) return "";
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new Error("请输入以 http 或 https 开头的商品链接");
    }
    url.hash = "";
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("请输入以 http 或 https 开头的商品链接");
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const blocked = host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")
        || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
        || host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80");
    if (!host.includes(".") || blocked) throw new Error("这个地址不能用来读取商品页");
    return url.href;
}

export async function readProductPage(url: string, signal: AbortSignal) {
    const response = await fetch("/api/xhs-note/page", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
        signal,
    });
    const data = await response.json().catch(() => null) as { text?: string; error?: string } | null;
    if (!response.ok || !data?.text?.trim()) throw new Error(data?.error || "商品页没有读到可用文字");
    return data.text.slice(0, pageLimit);
}

export function productBrief(raw: string): ProductBrief {
    const match = raw.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match?.[0] || raw) as { name?: unknown; points?: unknown };
    const points = (Array.isArray(parsed.points) ? parsed.points : [])
        .map((item) => String(item || "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 3);
    while (points.length < 3) points.push("");
    const name = String(parsed.name || "").replace(/\s+/g, " ").trim();
    if (!name && !points.some(Boolean)) throw new Error("没有识别到商品名或卖点");
    return { name, points: points as [string, string, string] };
}

export async function extractProductBrief(config: AiConfig, input: { image?: ReferenceImage; pageText?: string }, signal: AbortSignal) {
    const model = resolveModelForCapability(config, config.textModel, "text");
    const requestConfig = { ...config, model };
    const content: AiTextMessage["content"] = [{
        type: "text",
        text: [
            "只根据提供的商品图和商品页文字，提取同一件商品。",
            "返回一个 JSON 对象，不要 Markdown：{\"name\":\"商品名\",\"points\":[\"卖点1\",\"卖点2\",\"卖点3\"]}",
            "商品名用页面或包装上能确认的名称。卖点最多 3 条，每条不超过 28 个字，只写看得见或页面写明的事实。",
            "看不清、页面没写的功效、奖项、销量、价格和对比都留空，不要补。",
            input.pageText ? `商品页文字：\n${input.pageText.slice(0, pageLimit)}` : "没有商品页文字，只看图片。",
        ].join("\n"),
    }];
    if (input.image) content.push({ type: "image_url", image_url: { url: await imageToDataUrl(input.image, { signal }) } });
    const answer = await requestImageQuestion(requestConfig, [
        { role: "system", content: "你只提取商品事实，不写文案，不发明信息。" },
        { role: "user", content },
    ], () => undefined, { signal });
    if (signal.aborted) throw new DOMException("已取消", "AbortError");
    return productBrief(answer);
}
