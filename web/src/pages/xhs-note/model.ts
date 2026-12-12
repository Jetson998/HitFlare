export const noteSlots = [
    { id: "cover", title: "封面", fileBase: "01-封面", hint: "商品在中下部，上方留标题区", usesPerson: false },
    { id: "front", title: "包装", fileBase: "02-包装", hint: "瓶身或包装正面", usesPerson: false },
    { id: "texture", title: "质地", fileBase: "03-质地", hint: "开盖后的材质特写", usesPerson: false },
    { id: "use", title: "使用", fileBase: "04-使用", hint: "手持或使用；有人物参考才出现人物", usesPerson: true },
    { id: "scene", title: "场景", fileBase: "05-场景", hint: "日常桌面，不要纯白底", usesPerson: false },
    { id: "point", title: "卖点", fileBase: "06-卖点", hint: "只用第一条卖点组织留白，文字不进图", usesPerson: false },
] as const;

export type NoteSlotId = (typeof noteSlots)[number]["id"];

export const defaultEnabled: Record<NoteSlotId, boolean> = {
    cover: true,
    front: true,
    texture: true,
    use: true,
    scene: true,
    point: false,
};

export function imageExtension(mime?: string) {
    if (mime?.includes("jpeg") || mime?.includes("jpg")) return "jpg";
    if (mime?.includes("webp")) return "webp";
    if (mime?.includes("gif")) return "gif";
    return "png";
}

export function safeFileName(name: string) {
    const cleaned = name.replace(/[\\/:*?"<>|\n\r]+/g, " ").trim();
    return cleaned || "商品笔记";
}

export function noteMarkdown(name: string, points: string[]) {
    const clean = points.map((item) => item.trim()).filter(Boolean).slice(0, 3);
    const title = clean[0] ? `${name}｜${clean[0]}` : name;
    const body = clean.length ? clean.join("\n\n") : "还没有卖点。请补上后再改这段正文，不要写入未提供的功效。";
    return `# ${title}\n\n${body}\n\n标题和正文只在这份文案里，没有写进图片。\n\n## 话题\n\n`;
}

function productLock(productCount: number) {
    const extra = productCount > 1 ? `Image 2${productCount > 2 ? ` 到 Image ${productCount}` : ""} 只是同一商品的补充角度，不能变成第二件商品。` : "";
    return `Image 1 是唯一商品，必须保持外观、比例、材质、包装文字和品牌标识不变。${extra}不要发明未提供的功效、奖项或对比，不要把新文字写进画面。`;
}

export function slotPrompt(id: NoteSlotId, input: { name: string; productCount: number; hasPerson: boolean; point: string }) {
    const scene = {
        cover: "小红书商品笔记封面，竖幅。商品放在画面中下部，清楚可认。上方留出干净的标题安全区。生活感构图，不要纯白棚拍主图，不要排行榜，不要对比其他商品。",
        front: "同一商品的包装或瓶身正面，居中，背景简单干净。可以没有手。不要改包装上原有的文字。",
        texture: "同一商品开盖后的质地特写，能看出膏体、液态或材质，仍然是这一件商品。不要换包装。",
        use: input.hasPerson
            ? "同一商品被手持或正在使用，商品仍是主体。最后一张图只作为人物参考，保持其身份、面部和体态，不要换成别人。"
            : "同一商品被手持或正在使用，商品仍是主体。不要发明特定人脸。",
        scene: "同一商品放在日常桌面或室内场景里，商品认得出。不要纯白底，不要加入别的商品。",
        point: `用这个卖点组织构图和留白：「${input.point}」。卖点只影响画面重点，不要把这句话或任何新文字写进画面。商品仍须认得出。`,
    }[id];
    return `${scene}${productLock(input.productCount)}商品名：${input.name}。`;
}
