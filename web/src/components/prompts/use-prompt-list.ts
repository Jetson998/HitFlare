import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";

import { useUserStore } from "@/stores/use-user-store";
import { ALL_PROMPTS_OPTION, fetchPrompts } from "@/services/api/prompts";

export const PROMPT_PAGE_SIZE = 20;

export function usePromptList({ keyword, tags, category = ALL_PROMPTS_OPTION, sourceId = ALL_PROMPTS_OPTION, enabled = true }: { keyword: string; tags: string[]; category?: string; sourceId?: string; enabled?: boolean }) {
    const identity=useUserStore(state=>state.user?.sessionId);
    const client = useQueryClient();
    useEffect(() => {
        const refresh = () => { void client.invalidateQueries({ queryKey: ["prompts"] }); };
        window.addEventListener("hitflare:inspirations-updated", refresh);
        return () => window.removeEventListener("hitflare:inspirations-updated", refresh);
    }, [client]);
    const [debouncedKeyword, setDebouncedKeyword] = useState(keyword);
    useEffect(() => {
        const timer = setTimeout(() => setDebouncedKeyword(keyword), 300);
        return () => clearTimeout(timer);
    }, [keyword]);
    const query = useInfiniteQuery({
        queryKey: ["prompts",identity, debouncedKeyword, tags, category, sourceId],
        queryFn: ({ pageParam }) => fetchPrompts({ keyword: debouncedKeyword, tag: tags, category, sourceId, page: pageParam.page, pageSize: PROMPT_PAGE_SIZE, version: pageParam.version }),
        initialPageParam: { page: 1, version: 0 },
        getNextPageParam: (lastPage, pages) => {
            if (lastPage.reset) return undefined;
            const loaded = pages.reduce((total, page) => total + page.items.length, 0);
            return loaded < lastPage.total ? { page: pages.length + 1, version: lastPage.version || 0 } : undefined;
        },
        refetchInterval: (current) => current.state.data?.pages.some((page) => page.preparing) ? 3000 : false,
        enabled:enabled && Boolean(identity),
    });
    useEffect(() => {
        if (query.data?.pages.some((page) => page.reset)) void client.resetQueries({ queryKey: ["prompts", identity, debouncedKeyword, tags, category, sourceId] });
    }, [category, client, debouncedKeyword, identity, query.data, sourceId, tags]);
    const firstPage = query.data?.pages[0];
    return {
        query,
        items: useMemo(() => query.data?.pages.flatMap((page) => page.items) || [], [query.data?.pages]),
        tags: useMemo(() => [ALL_PROMPTS_OPTION, ...(firstPage?.tags || [])], [firstPage?.tags]),
        categories: useMemo(() => [ALL_PROMPTS_OPTION, ...(firstPage?.categories || [])], [firstPage?.categories]),
        sources: firstPage?.sources || [],
        total: firstPage?.total || 0,
        preparing: Boolean(firstPage?.preparing),
    };
}
