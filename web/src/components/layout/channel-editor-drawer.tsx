import { App, Button, Drawer, Input, Segmented, Select, Space, Tooltip } from "antd";
import { ListPlus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { fetchChannelModels } from "@/services/api/image";
import { requireAdminAction, useIsAdmin } from "@/lib/permissions";
import { defaultBaseUrlForApiFormat, guessCapability, normalizeChannelModels, type ApiCallFormat, type ChannelModel, type ModelCapability, type ModelChannel } from "@/stores/use-config-store";
import { ModelScriptEditor } from "./model-script-editor";
import { ModelSelectModal } from "./model-select-modal";

type ScriptTarget = { name: string; capability: ModelCapability; value: string };

export function ChannelEditorDrawer({ open, channel, onSave, onClose }: { open: boolean; channel: ModelChannel | null; onSave: (channel: ModelChannel) => Promise<void>; onClose: () => void }) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const isAdmin = useIsAdmin();
    const [draft, setDraft] = useState<ModelChannel | null>(channel);
    const [selectOpen, setSelectOpen] = useState(false);
    const [scriptTarget, setScriptTarget] = useState<ScriptTarget | null>(null);
    const [autoFetching, setAutoFetching] = useState(false);
    const autoFetchSignatureRef = useRef("");
    const apiFormatOptions: Array<{ label: string; value: ApiCallFormat }> = [
        { label: "OpenAI", value: "openai" },
        { label: "Gemini", value: "gemini" },
    ];
    const capabilityOptions: Array<{ label: string; value: ModelCapability }> = ["image", "video", "text", "audio"].map((value) => ({ label: t(`config.channelEditor.capabilities.${value}`), value: value as ModelCapability }));

    useEffect(() => {
        if (open && channel) {
            setDraft(channel);
            autoFetchSignatureRef.current = "";
        } else if(!open) setDraft(null);
    }, [open, channel]);

    const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 767px)").matches);
    useEffect(() => {
        const query = window.matchMedia("(max-width: 767px)");
        const update = () => setNarrow(query.matches);
        update();
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, []);
    if (!draft) return null;

    const patch = (value: Partial<ModelChannel>) => setDraft((current) => (current ? { ...current, ...value } : current));
    const setModels = (models: ChannelModel[]) => patch({ models });

    const changeApiFormat = (apiFormat: ApiCallFormat) => {
        const baseUrl = !draft.baseUrl.trim() || draft.baseUrl.trim() === defaultBaseUrlForApiFormat(draft.apiFormat) ? defaultBaseUrlForApiFormat(apiFormat) : draft.baseUrl;
        patch({ apiFormat, baseUrl });
    };

    const applySelection = (names: string[]) => {
        const map = new Map(draft.models.map((model) => [model.name, model]));
        setModels(names.map((name) => map.get(name) || { name, capability: guessCapability(name) }));
    };

    const setCapability = (name: string, capability: ModelCapability) => setModels(draft.models.map((model) => (model.name === name ? { ...model, capability } : model)));
    const setScript = (name: string, script: string) => {
        try {
            requireAdminAction();
            setModels(draft.models.map((model) => (model.name === name ? { ...model, script: script || undefined } : model)));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("auth.adminOnlyAction"));
        }
    };
    const removeModel = (name: string) => setModels(draft.models.filter((model) => model.name !== name));

    const autoFetchModels = async () => {
        if (!draft?.baseUrl.trim() || !draft.apiKey.trim()) return;
        const signature = `${draft.apiFormat}:${draft.baseUrl.trim()}:${draft.apiKey.trim()}`;
        if (autoFetchSignatureRef.current === signature) return;
        autoFetchSignatureRef.current = signature;
        setAutoFetching(true);
        try {
            const models = await fetchChannelModels(draft);
            const recommended = models.filter((name) => isRecommendedModel(name));
            if (recommended.length) {
                setDraft((current) => {
                    if (!current || `${current.apiFormat}:${current.baseUrl.trim()}:${current.apiKey.trim()}` !== signature) return current;
                    return { ...current, models: mergeRecommendedModels(current.models, recommended) };
                });
                message.success(t("config.channelEditor.autoFetched", { count: recommended.length }));
            } else {
                message.info(t("config.channelEditor.autoFetchedEmpty"));
            }
        } catch (error) {
            autoFetchSignatureRef.current = "";
            message.error(error instanceof Error ? error.message : t("config.modelSelect.fetchFailed"));
        } finally {
            setAutoFetching(false);
        }
    };

    const save=async()=>{
        try {await onSave({...draft,name:draft.name.trim() || t("config.channels.unnamed"),models:normalizeChannelModels(draft.models)});onClose();setDraft(null);}
        catch(error) {message.error(error instanceof Error ? error.message : "渠道保存失败");}
    };

    const actions = <Space><Button onClick={onClose}>{t("common.cancel")}</Button><Button type="primary" loading={autoFetching} onClick={save}>{t("common.save")}</Button></Space>;
    return (
        <Drawer
            open={open}
            width={narrow ? "100vw" : 640}
            title={t("config.channelEditor.title")}
            onClose={onClose}
            styles={{ body: { paddingTop: 16 } }}
            extra={narrow ? null : actions}
            footer={narrow ? <div className="flex justify-end">{actions}</div> : null}
        >
            <div className="grid gap-4 md:grid-cols-2">
                <label className="block">
                    <span className="mb-1 block text-[13px] leading-5 font-medium">{t("config.channelEditor.name")}</span>
                    <Input value={draft.name} onChange={(event) => patch({ name: event.target.value })} />
                </label>
                <label className="block">
                    <span className="mb-1 block text-[13px] leading-5 font-medium">{t("config.channelEditor.protocol")}</span>
                    <Select className="w-full" value={draft.apiFormat} options={apiFormatOptions} onChange={changeApiFormat} />
                </label>
                <label className="block md:col-span-2">
                    <span className="mb-1 block text-[13px] leading-5 font-medium">{t("config.channelEditor.baseUrl")}</span>
                    <Input value={draft.baseUrl} onChange={(event) => patch({ baseUrl: event.target.value })} onBlur={() => void autoFetchModels()} placeholder="https://api.example.com" />
                </label>
                <label className="block md:col-span-2">
                    <span className="mb-1 block text-[13px] leading-5 font-medium">API Key</span>
                    <Input.Password value={draft.apiKey} onChange={(event) => patch({ apiKey: event.target.value,clearApiKey:false })} onBlur={() => void autoFetchModels()} placeholder={draft.hasApiKey ? "已加密保存，留空保持原 Key" : "sk-..."} />
                </label>
                {draft.hasApiKey ? <Button danger type="text" onClick={()=>patch({apiKey:"",clearApiKey:true,hasApiKey:false})}>清除已保存 Key</Button> : null}
            </div>

            <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                    <div className="text-sm font-semibold">{t("config.channelEditor.models")}</div>
                    <div className="mt-0.5 text-xs text-stone-500">{t("config.channelEditor.modelDescription", { count: draft.models.length })}</div>
                </div>
                <Button type="primary" loading={autoFetching} icon={<ListPlus className="size-4" />} onClick={() => setSelectOpen(true)}>
                    {t("config.channelEditor.selectModels")}
                </Button>
            </div>

            <div className="space-y-2 rounded-lg border border-stone-200 p-2 dark:border-stone-800">
                {draft.models.length ? (
                    draft.models.map((model) => (
                        <div key={model.name} className="flex flex-wrap items-center gap-3 rounded-md px-2 py-1.5 hover:bg-stone-50 dark:hover:bg-stone-900/40">
                            <span className="min-w-0 flex-1 basis-40 truncate text-[13px]" title={model.name}>
                                {model.name}
                            </span>
                            <div className="flex max-w-full flex-wrap items-center gap-2">
                                <Segmented size="small" value={model.capability} options={capabilityOptions} onChange={(value) => setCapability(model.name, value as ModelCapability)} />
                                <Tooltip title={!isAdmin ? t("config.channelEditor.scriptAdminOnly") : ""}>
                                    <Button size="small" disabled={!isAdmin} type={model.script ? "primary" : "default"} ghost={Boolean(model.script)} onClick={() => setScriptTarget({ name: model.name, capability: model.capability, value: model.script || "" })}>
                                        {t(model.script ? "config.channelEditor.scriptReady" : "config.channelEditor.script")}
                                    </Button>
                                </Tooltip>
                                <Button size="small" danger type="text" aria-label={t("common.delete")} title={t("common.delete")} icon={<Trash2 className="size-3.5" />} onClick={() => removeModel(model.name)} />
                            </div>
                        </div>
                    ))
                ) : (
                    <div className="px-2 py-8 text-center text-sm text-stone-500">{t("config.channelEditor.empty")}</div>
                )}
            </div>

            <ModelSelectModal open={selectOpen} channel={draft} selectedNames={draft.models.map((model) => model.name)} onConfirm={applySelection} onClose={() => setSelectOpen(false)} />

            <ModelScriptEditor
                open={Boolean(scriptTarget)}
                capability={scriptTarget?.capability || "text"}
                modelName={scriptTarget?.name || ""}
                value={scriptTarget?.value || ""}
                onSave={(script) => scriptTarget && setScript(scriptTarget.name, script)}
                onClose={() => setScriptTarget(null)}
            />
        </Drawer>
    );
}

function isRecommendedModel(name: string) {
    const normalized = name.trim().toLowerCase().replace(/^models\//, "");
    return normalized.startsWith("gpt-image-2") || normalized === "gpt-5.6-sol" || normalized === "gemini-nano-banana-3";
}

function mergeRecommendedModels(existing: ChannelModel[], recommended: string[]) {
    const existingNames = new Set(existing.map((model) => model.name));
    return normalizeChannelModels([...existing, ...recommended.filter((name) => !existingNames.has(name))]);
}
