import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { InputError } from "./catalog.mjs";
import { publicAddress, validatePublicUrl } from "./provider-network.mjs";

const limit = 1_500_000;
function hostBlocked(hostname) {
    const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
    if (!isIP(host)) return false;
    return !publicAddress(host);
}

export function productPageUrl(value) {
    let url;
    try { url = new URL(String(value || "").trim()); } catch { throw new InputError("请输入以 http 或 https 开头的商品链接", 400); }
    url.hash = "";
    if (!validatePublicUrl(url.href, { allowSearch: true }) || hostBlocked(url.hostname)) throw new InputError("这个地址不能用来读取商品页", 400);
    return url.href;
}

async function publicLookup(hostname, options, callback) {
    try {
        const addresses = await lookup(hostname, { all: true, verbatim: true });
        if (!addresses.length || addresses.some((item) => !publicAddress(item.address))) throw new Error("商品页地址无效");
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
    } catch (error) {
        callback(error);
    }
}

export function visiblePageText(html) {
    return String(html || "")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;|&#160;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&quot;/g, "\"")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 12000);
}

function usefulProductText(text) {
    const value = text.replace(/\s+/g, "");
    return value.length >= 80 && /[\u4e00-\u9fffA-Za-z]{4,}/.test(value);
}

async function readHtml(current, fetchImpl, signal) {
    const response = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        signal,
        headers: { "accept": "text/html,application/xhtml+xml", "user-agent": "Mozilla/5.0 HitFlareProductNote/1.0" },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
        const next = response.headers.get("location");
        if (!next) throw new InputError("商品页跳转无效", 422);
        return { redirect: productPageUrl(new URL(next, current).href) };
    }
    if (!response.ok) throw new InputError("商品页暂时读不到", 422);
    const type = response.headers.get("content-type") || "";
    if (!/text\/html|application\/xhtml\+xml|text\/plain/i.test(type)) throw new InputError("这个链接不是可读取的商品页", 415);
    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > limit) throw new InputError("商品页内容过长", 413);
    const reader = response.body?.getReader();
    if (!reader) throw new InputError("商品页暂时读不到", 422);
    const chunks = [];
    let total = 0;
    while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        total += chunk.value.byteLength;
        if (total > limit) {
            await reader.cancel();
            throw new InputError("商品页内容过长", 413);
        }
        chunks.push(chunk.value);
    }
    return { html: new TextDecoder("utf-8").decode(Buffer.concat(chunks)) };
}

async function readPlain(rawUrl, fetchImpl = undiciFetch) {
    let current = productPageUrl(rawUrl);
    const dispatcher = new Agent({ connect: { lookup: publicLookup } });
    const signal = AbortSignal.timeout(12000);
    try {
        for (let redirect = 0; redirect < 4; redirect += 1) {
            const page = await readHtml(current, (url, options) => fetchImpl(url, { ...options, dispatcher }), signal);
            if (page.redirect) {
                current = page.redirect;
                continue;
            }
            return { url: current, text: visiblePageText(page.html) };
        }
        throw new InputError("商品页跳转过多", 422);
    } finally {
        await dispatcher.close();
    }
}

async function readRenderedPage(rawUrl) {
    const url = productPageUrl(rawUrl);
    const response = await fetch("http://127.0.0.1:9222/json/version").catch(() => null);
    if (!response?.ok) throw new InputError("请先用本机 Chrome 打开这个网站并保持登录", 422);
    const version = await response.json();
    const browser = await openSocket(version.webSocketDebuggerUrl);
    const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
    try {
        const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
        await browser.send("Page.enable", {}, sessionId);
        await browser.send("Page.navigate", { url }, sessionId);
        await browser.wait("Page.loadEventFired", sessionId, 12000);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const html = await browser.send("Runtime.evaluate", { expression: "document.documentElement.outerHTML", returnByValue: true }, sessionId);
        return visiblePageText(html.result?.value || "");
    } finally {
        await browser.send("Target.closeTarget", { targetId }).catch(() => {});
    }
}

export async function readProductPage(rawUrl, fetchImpl = undiciFetch) {
    let plain = "";
    try {
        const page = await readPlain(rawUrl, fetchImpl);
        plain = page.text;
        if (usefulProductText(plain)) return plain;
    } catch (error) {
        if (error instanceof InputError && [400, 413, 415].includes(error.status)) throw error;
    }
    const rendered = await readRenderedPage(rawUrl);
    if (!usefulProductText(rendered)) throw new InputError("商品页没有读到可用文字", 422);
    return rendered;
}

export async function xhsNotePageRoute(req, res, url, json) {
    if (url.pathname !== "/api/xhs-note/page") return false;
    if (req.method !== "POST") { json(res, 405, { error: "只支持读取商品页" }); return true; }
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
        total += chunk.byteLength;
        if (total > 4096) throw new InputError("请求过长", 413);
        chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    json(res, 200, { text: await readProductPage(body.url) });
    return true;
}
