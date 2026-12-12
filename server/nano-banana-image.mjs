import {createReadStream} from "node:fs";
import {readFile} from "node:fs/promises";
import {isIP} from "node:net";
import {InputError} from "./catalog.mjs";
import {publicAddress} from "./provider-network.mjs";
import {nanoBananaSelection} from "../shared/nano-banana.mjs";

export function nanoBananaImageConfig(input) {
    const selection = nanoBananaSelection(input.size || "auto");
    if (!selection) throw new InputError("Banana 分辨率或比例无效", 400);
    if (input.quality || input.outputFormat || input.frameCount || input.frameDurationMs) throw new InputError("Banana 不支持这些图片参数", 400);
    const [scale, ratio] = selection;
    return {
        ...(scale !== "auto" ? {imageSize: scale.toUpperCase()} : {}),
        ...(ratio !== "auto" ? {aspectRatio: ratio} : {}),
        ...(input.background === "transparent" ? {background: "transparent"} : {}),
    };
}

export function nanoBananaVideoUri(value) {
    let url;
    try { url = new URL(value); } catch { throw new InputError("请输入公开视频地址", 400); }
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
    const isPublic = isIP(host) ? publicAddress(host) : host.includes(".") && !/\.(localhost|local|internal)$/.test(host);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !isPublic) throw new InputError("请输入公开视频地址", 400);
    return url;
}

export async function requestNanoBanana(fetchProvider, config, task, prompt, imageConfig, workspace, owner, signal) {
    const references = await Promise.all(task.references.map(async ref => {
        const media = workspace.media(owner, ref.storageKey);
        return {inlineData: {mimeType: media.mime, data: await readFile(media.path, {encoding: "base64", signal})}};
    }));
    const generationConfig = {responseModalities: ["TEXT", "IMAGE"], ...(Object.keys(imageConfig).length ? {imageConfig} : {})};
    const systemText = task.params.systemPrompt?.trim();
    const settings = {generationConfig, ...(systemText ? {systemInstruction: {parts: [{text: systemText}]}} : {})};
    const base = config.baseUrl.trim().replace(/\/+$/, "");
    const api = /\/v1(?:beta)?$/i.test(base) ? base : `${base}/v1beta`;
    const url = `${api}/models/${encodeURIComponent(config.model.trim().replace(/^models\//, ""))}:generateContent`;
    const headers = {"x-goog-api-key": config.apiKey, "Content-Type": "application/json"};
    const options = {method: "POST", redirect: "error", headers, signal};
    if (task.video?.storageKey) {
        const media = workspace.media(owner, task.video.storageKey);
        // Keep the existing media limit without buffering the encoded video in server memory.
        const prefix = `${JSON.stringify(settings).slice(0, -1)},"contents":[{"role":"user","parts":[{"inlineData":{"mimeType":${JSON.stringify(media.mime)},"data":"`;
        const suffix = `"}},${[...references, {text: prompt}].map(part => JSON.stringify(part)).join(",")}]}]}`;
        const body = (async function* () {
            yield prefix;
            yield* createReadStream(media.path, {encoding: "base64", signal});
            yield suffix;
        })();
        headers["Content-Length"] = String(Buffer.byteLength(prefix) + 4 * Math.ceil(media.bytes / 3) + Buffer.byteLength(suffix));
        return fetchProvider(url, {...options, body, duplex: "half"});
    }
    const video = task.video?.uri ? nanoBananaVideoUri(task.video.uri) : null;
    const mimeType = video && (/\.webm$/i.test(video.pathname) ? "video/webm" : /\.mov$/i.test(video.pathname) ? "video/quicktime" : "video/mp4");
    const parts = video ? [{fileData: {fileUri: task.video.uri, mimeType}}, ...references, {text: prompt}] : [{text: prompt}, ...references];
    return fetchProvider(url, {...options, body: JSON.stringify({...settings, contents: [{role: "user", parts}]})});
}

export function nanoBananaImageSources(payload) {
    if (payload.error || !Array.isArray(payload.candidates)) return [];
    return payload.candidates.flatMap(candidate => {
        const parts = candidate?.content?.parts;
        if (!Array.isArray(parts)) return [];
        return parts.flatMap(part => {
            const inline = part?.inlineData || part?.inline_data;
            const file = part?.fileData || part?.file_data;
            const mime = inline?.mimeType || inline?.mime_type || file?.mimeType || file?.mime_type;
            if (mime && (typeof mime !== "string" || !mime.startsWith("image/"))) return [];
            if (typeof inline?.data === "string" && inline.data) return [{b64: inline.data}];
            const url = file?.fileUri || file?.file_uri;
            return typeof url === "string" && url ? [{url}] : [];
        });
    });
}
