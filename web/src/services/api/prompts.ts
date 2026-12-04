import { managementRequest } from "./management";
import { isCurrentUserAdmin, requireAdminAction } from "@/lib/permissions";
import { usePromptSourceStore } from "@/stores/use-prompt-source-store";
import { sessionIdentity } from "./workspace";
import type { RawPrompt } from "./prompt-source-runtime";

export type Prompt = RawPrompt & {
    sourceId: string;
    category: string;
    githubUrl: string;
    templateId?: string;
};

export const ALL_PROMPTS_OPTION = "all";

export type PromptListResponse = {
    items: Prompt[];
    tags: string[];
    categories: string[];
    sources: { id: string; name: string }[];
    total: number;
};

export type PromptSection = {
    name: string;
    total: number;
    items: Prompt[];
};

export type PromptSourceStatus = {
    sourceId: string;
    count: number;
    lastSuccessAt: string;
    lastError: string;
};

export type PromptSourceRefreshResult = PromptSourceStatus & {
    sourceName: string;
    success: boolean;
};

export type PromptSourceRefreshSummary = {
    results: PromptSourceRefreshResult[];
    total: number;
    successCount: number;
    failureCount: number;
};

type ServerPrompt = RawPrompt & {category:string;sourceId:string;cover_url:string;created_at:string;template_id?:string};
const asPrompt=(item:ServerPrompt):Prompt=>({...item,coverUrl:item.cover_url,createdAt:item.created_at,githubUrl:"",sourceId:item.sourceId,templateId:item.template_id});
type InspirationPage = { items: ServerPrompt[]; tags: string[]; categories: string[]; sources: { id: string; name: string }[]; total: number; sections?: PromptSection[]; version?: number; reset?: boolean; preparing?: boolean };
async function queryInspirations(query: URLSearchParams) {
    const identity = sessionIdentity();
    const page = await managementRequest<InspirationPage>(`inspirations?${query}`);
    if (sessionIdentity() !== identity) throw new Error("登录账号已改变");
    return { ...page, items: page.items.map(asPrompt), sections: page.sections?.map(section => ({ ...section, items: (section.items as unknown as ServerPrompt[]).map(asPrompt) })) };
}
export async function fetchPrompts({keyword="",tag=[],category=ALL_PROMPTS_OPTION,sourceId=ALL_PROMPTS_OPTION,page=1,pageSize=20,version=0}:{keyword?:string;tag?:string[];category?:string;sourceId?:string;page?:number;pageSize?:number;version?:number}={}):Promise<PromptListResponse & { version?: number; reset?: boolean; preparing?: boolean }> {
    const query = new URLSearchParams({ keyword, category, sourceId, page: String(page), pageSize: String(pageSize), tags: tag.join(",") });
    if (page > 1 && version) query.set("version", String(version));
    const result = await queryInspirations(query);
    return { items: result.items, tags: result.tags, categories: result.categories, sources: result.sources, total: result.total, version: result.version, reset: result.reset, preparing: result.preparing };
}
const PROMPT_SECTION_PREVIEW = 24;
export async function fetchPromptSections(keyword = ""): Promise<{ total: number; sections: PromptSection[]; preparing?: boolean }> {
    const result = await queryInspirations(new URLSearchParams({ keyword, overview: "1", page: "1", pageSize: "1" }));
    const sections = [...(result.sections || [])].sort((a, b) => sectionRank(a.name) - sectionRank(b.name));
    return { total: result.total, sections, preparing: result.preparing };
}
export async function fetchPromptDetail(sourceId: string, id: string) {
    const page = await managementRequest<{ item: ServerPrompt }>(`inspirations/${encodeURIComponent(sourceId)}/${encodeURIComponent(id)}`);
    return asPrompt(page.item);
}
export async function fetchSourcePrompts(sourceId:string, keyword=""):Promise<Prompt[]> {
    if(isCurrentUserAdmin()){
        const items=(await managementRequest<{items:ServerPrompt[]}>(`admin/inspiration-sources/${encodeURIComponent(sourceId)}/items`)).items.map(asPrompt);
        const needle=keyword.trim().toLowerCase();
        return needle ? items.filter(item => [item.title, item.prompt, item.preview, ...item.tags].join(" ").toLowerCase().includes(needle)) : items;
    }
    const items:Prompt[]=[];
    let page=1, version=0;
    for(;;){
        const result=await fetchPrompts({sourceId, keyword, page, pageSize:100, version: page>1 ? version : 0});
        if(result.reset){items.length=0; page=1; version=0; continue;}
        version=result.version || 0;
        items.push(...result.items);
        if(!result.items.length || items.length>=result.total || page>40) break;
        page+=1;
    }
    return items;
}
export async function fetchCoverCapacity() {
    return (await managementRequest<{covers:{paused:boolean;queued:number;failed:number}}>("admin/inspiration-sources")).covers;
}
export async function refreshSource(sourceId:string):Promise<PromptSourceRefreshResult> {
    requireAdminAction();const result=await managementRequest<PromptSourceRefreshResult>(`admin/inspiration-sources/${encodeURIComponent(sourceId)}/refresh`,"POST",{});
    if(!result.success)throw new Error(result.lastError);
    return result;
}
export async function refreshAllSources():Promise<PromptSourceRefreshSummary> {
    requireAdminAction();const result=await managementRequest<PromptSourceRefreshSummary>("admin/inspiration-sources/refresh-all","POST",{});await usePromptSourceStore.getState().load();return result;
}
export async function refreshDueSources():Promise<PromptSourceRefreshSummary> {
    requireAdminAction();const result=await managementRequest<PromptSourceRefreshSummary>("admin/inspiration-sources/refresh-all","POST",{due:true});if(result.results.length)await usePromptSourceStore.getState().load();return result;
}
export async function fetchPromptSourceStatuses():Promise<Record<string,PromptSourceStatus>> {
    requireAdminAction();return (await managementRequest<{statuses:Record<string,PromptSourceStatus>}>("admin/inspiration-sources")).statuses;
}


function sectionRank(name: string) {
    if (name === "DavidWu GPT Image 2") return 0;
    if (name === "HitFlare") return 2;
    return 1;
}
function filterPrompts(items: Prompt[], options: { keyword: string; category: string; sourceId: string; tags: string[] }) {
    return items.filter((item) => {
        if (isActiveOption(options.category) && item.category !== options.category) return false;
        if (isActiveOption(options.sourceId) && item.sourceId !== options.sourceId) return false;
        if (options.tags.length && !options.tags.some((tag) => item.tags.includes(tag))) return false;
        if (!options.keyword) return true;
        return [item.title, item.prompt, item.description, item.category, ...item.tags].join(" ").toLowerCase().includes(options.keyword);
    });
}

function collectTags(items: Prompt[]) {
    return Array.from(new Set(items.flatMap((item) => item.tags).filter(Boolean)));
}

function isActiveOption(value: string) {
    return value && value !== ALL_PROMPTS_OPTION && value !== "all";
}

export function formatPromptDate(value: string, locale?: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
