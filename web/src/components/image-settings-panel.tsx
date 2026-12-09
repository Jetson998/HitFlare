import { type ReactNode, useState } from "react";
import { ConfigProvider, Switch } from "antd";
import { ArrowLeftRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import i18n from "@/i18n";
import { type CanvasTheme } from "@/lib/canvas-theme";
import { computeMediaSize, inferMediaRatio, inferMediaScale, mediaRatioOptions, mediaScaleOptions, readMediaDimensions } from "@/lib/media-size";
import { isNanoBanana3, NANO_BANANA_RATIOS, NANO_BANANA_SCALES } from "@/lib/nano-banana";
import { closedTransparentNotice, effectiveOutputFormat, isExtendedImageQualityModel, isImage26Model, restoredPngNotice, snapFrameDuration, type ImageOutputFormat } from "@/lib/image-output";
import { type AiConfig } from "@/stores/use-config-store";

const qualityOptions = [
    { value: "auto", labelKey: "auto" },
    { value: "high", labelKey: "high" },
    { value: "medium", labelKey: "medium" },
    { value: "low", labelKey: "low" },
];
const extendedQualityOptions = [
    qualityOptions[0],
    { value: "max", labelKey: "max" },
    { value: "xhigh", labelKey: "xhigh" },
    ...qualityOptions.slice(1),
];
export const imageQualityOptionsForModel = (model: string) => isExtendedImageQualityModel(model) ? extendedQualityOptions : qualityOptions;
const DIMENSION_STEP = 16;

export const imageQualityOptions = qualityOptions.map((item) => ({ value: item.value, get label() { return i18n.t(`settingsPanels.common.${item.labelKey}`); } }));
export const imageAspectOptions = mediaRatioOptions.map((item) => ({ value: item.value, label: item.value === "auto" ? i18n.t("settingsPanels.common.auto") : item.value }));
export const imageScaleOptions = mediaScaleOptions.map((value) => ({ value, label: value === "auto" ? i18n.t("settingsPanels.common.auto") : value }));

type ImageSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: "quality" | "size" | "count" | "background" | "outputFormat" | "frameCount" | "frameDurationMs", value: string) => void;
    onNotice?: (messages: string[]) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
    maxCount?: number;
    quickCount?: number;
    qualityModel?: string;
    showOutputFormat?: boolean;
    tone?: "theme" | "plain";
};

export function ImageSettingsPanel({ config, onConfigChange, onNotice, theme, showTitle = true, className = "w-[320px] space-y-4 rounded-2xl px-1 py-0.5", maxCount = 15, quickCount = 10, qualityModel, showOutputFormat = false, tone = "theme" }: ImageSettingsPanelProps) {
    const { t } = useTranslation();
    const [snapDimensionToStep, setSnapDimensionToStep] = useState(true);
    const availableQualityOptions = qualityModel ? imageQualityOptionsForModel(qualityModel) : qualityOptions;
    const quality = qualityModel && !availableQualityOptions.some((item) => item.value === config.quality) ? "auto" : config.quality || "auto";
    const count = Math.max(1, Math.min(maxCount, Math.floor(Math.abs(Number(config.count)) || 1)));
    const activeSize = config.size || "auto";
    const transparentBackground = config.background === "transparent";
    const formatModel = qualityModel || config.imageModel || config.model;
    const nanoBanana = isNanoBanana3(formatModel);
    const scaleOptions = nanoBanana ? NANO_BANANA_SCALES : mediaScaleOptions;
    const ratioOptions = nanoBanana ? NANO_BANANA_RATIOS : mediaRatioOptions;
    const gifEnabled = isImage26Model(formatModel);
    const outputFormat = showOutputFormat ? effectiveOutputFormat(formatModel, config.outputFormat) : "png";
    const notify = (messages: string[]) => { if (messages.length) onNotice?.(messages); };
    const selectFormat = (format: ImageOutputFormat) => {
        if (format === "gif" && !gifEnabled) return;
        const notices: string[] = [];
        if (format !== "png" && transparentBackground) {
            onConfigChange("background", "");
            notices.push(closedTransparentNotice(format));
        }
        onConfigChange("outputFormat", format === "png" ? "" : format);
        notify(notices);
    };
    const toggleTransparent = (checked: boolean) => {
        if (!checked) { onConfigChange("background", ""); return; }
        if (showOutputFormat && outputFormat !== "png") {
            onConfigChange("outputFormat", "");
            onConfigChange("background", "transparent");
            notify([restoredPngNotice(outputFormat)]);
            return;
        }
        onConfigChange("background", "transparent");
    };
    const nanoParts = activeSize.split(" ");
    const nanoScale = NANO_BANANA_SCALES.includes(nanoParts[0]) ? nanoParts[0] : "auto";
    const nanoRatioValue = activeSize.includes(" ") ? nanoParts[1] : activeSize;
    const nanoRatio = NANO_BANANA_RATIOS.some((item) => item.value === nanoRatioValue) ? nanoRatioValue : "auto";
    const selectedScale = nanoBanana ? nanoScale : inferMediaScale(activeSize);
    const selectedRatio = nanoBanana ? nanoRatio : inferMediaRatio(activeSize);
    const dimensions = nanoBanana ? { width: 0, height: 0 } : readMediaDimensions(activeSize, selectedScale, selectedRatio);
    const plain = tone === "plain";
    const muted = plain ? "#6B7280" : theme.node.muted;
    const applySize = (scale: string, ratio: string) => onConfigChange("size", nanoBanana ? (ratio === "auto" ? "auto" : scale === "auto" ? ratio : `${scale} ${ratio}`) : computeMediaSize(scale, ratio));
    const selectScale = (scale: string) => applySize(scale, selectedRatio === "auto" ? "1:1" : selectedRatio);
    const selectRatio = (ratio: string) => applySize(selectedScale, ratio);
    const updateDimension = (key: "width" | "height", value: number | null) => {
        const next = Math.max(1, Math.floor(value || dimensions[key] || 1024));
        const width = key === "width" ? next : dimensions.width;
        const height = key === "height" ? next : dimensions.height;
        onConfigChange("size", `${alignDimension(width, snapDimensionToStep)}x${alignDimension(height, snapDimensionToStep)}`);
    };

    const panel = (
            <div
                className={className}
                style={{ color: plain ? undefined : theme.node.text }}
                onMouseDown={(event) => {
                    event.stopPropagation();
                    if (event.target instanceof HTMLInputElement) return;
                    if (document.activeElement instanceof HTMLInputElement && event.currentTarget.contains(document.activeElement)) document.activeElement.blur();
                }}
            >
                {showTitle ? <div className={plain ? "text-[15px] font-medium leading-6" : "text-lg font-semibold"}>{t("settingsPanels.image.title")}</div> : null}
                <div className="space-y-2">
                    <SettingTitle color={muted}>{t("settingsPanels.image.quality")}</SettingTitle>
                    <div className={plain ? "grid grid-cols-4 gap-1.5" : `grid gap-2.5 ${availableQualityOptions.length > 4 ? "grid-cols-3" : "grid-cols-4"}`}>
                        {availableQualityOptions.map((item) => (
                            <OptionPill key={item.value} selected={quality === item.value} theme={theme} tone={tone} onClick={() => onConfigChange("quality", item.value)}>
                                {t(`settingsPanels.common.${item.labelKey}`)}
                            </OptionPill>
                        ))}
                    </div>
                </div>
                <div className="space-y-2">
                    <SettingTitle color={muted}>{t("settingsPanels.image.resolution")}</SettingTitle>
                    <div className={plain ? "grid grid-cols-4 gap-1.5" : "grid grid-cols-4 gap-2.5"}>
                        {scaleOptions.map((value) => (
                            <OptionPill key={value} selected={selectedScale === value} theme={theme} tone={tone} onClick={() => selectScale(value)}>
                                {value === "auto" ? t("settingsPanels.common.auto") : value}
                            </OptionPill>
                        ))}
                    </div>
                </div>
                {nanoBanana ? null : <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                        <SettingTitle color={muted}>{t("settingsPanels.image.size")}</SettingTitle>
                        <div className="flex items-center gap-2">
                            <span className="text-[13px] font-medium leading-5" style={{ color: muted }}>
                                {t("settingsPanels.image.align16")}
                            </span>
                            <span title={t("settingsPanels.image.align16Hint")} onMouseDown={(event) => event.stopPropagation()}>
                                <Switch size="small" checked={snapDimensionToStep} onChange={setSnapDimensionToStep} />
                            </span>
                        </div>
                    </div>
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                        <DimensionInput prefix="W" value={dimensions.width} disabled={selectedRatio === "auto"} theme={theme} tone={tone} alignToStep={snapDimensionToStep} onChange={(value) => updateDimension("width", value)} />
                        <ArrowLeftRight className={plain ? "size-3.5 text-[#98A2B3]" : "size-4 opacity-45"} />
                        <DimensionInput prefix="H" value={dimensions.height} disabled={selectedRatio === "auto"} theme={theme} tone={tone} alignToStep={snapDimensionToStep} onChange={(value) => updateDimension("height", value)} />
                    </div>
                </div>}
                <div className="space-y-2">
                    <SettingTitle color={muted}>{t("settingsPanels.image.aspectRatio")}</SettingTitle>
                    <div className={plain ? "grid grid-cols-4 gap-1.5" : "grid grid-cols-4 gap-2.5"}>
                        {ratioOptions.map((item) => {
                            const selected = selectedRatio === item.value;
                            const label = item.value === "auto" ? t("settingsPanels.common.auto") : item.value;
                            return plain ? (
                                <button key={item.value} type="button" className={`grid h-8 w-full cursor-pointer grid-cols-[14px_minmax(0,1fr)] items-center gap-1 rounded-full px-2 text-[13px] leading-5 transition ${selected ? "bg-[#111827] font-medium !text-white dark:bg-white dark:!text-[#111827]" : "bg-[#F3F4F6] text-[#111827] hover:bg-[#E5E7EB] dark:bg-stone-800 dark:text-stone-100"}`} style={selected ? { color: "#fff", WebkitTextFillColor: "#fff" } : undefined} onMouseDown={(event) => event.stopPropagation()} onClick={() => selectRatio(item.value)}>
                                    <AspectIcon width={item.width} height={item.height} color={selected ? "#fff" : "#111827"} compact />
                                    <span className="truncate text-center">{label}</span>
                                </button>
                            ) : (
                                <button key={item.value} type="button" className="flex h-[72px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border bg-transparent text-[13px] leading-5 transition hover:opacity-80" style={{ borderColor: selected ? theme.node.text : theme.node.stroke, background: "transparent", color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()} onClick={() => selectRatio(item.value)}>
                                    <AspectIcon width={item.width} height={item.height} color={theme.node.text} />
                                    <span>{label}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {showOutputFormat && !nanoBanana ? <div className="space-y-2">
                    <SettingTitle color={muted}>{t("settingsPanels.image.outputFormat")}</SettingTitle>
                    <div className={plain ? "grid grid-cols-4 gap-1.5" : "grid grid-cols-4 gap-2.5"}>
                        {(["png", "jpeg", "webp", "gif"] as const).map((format) => {
                            const disabled = format === "gif" && !gifEnabled;
                            const selected = outputFormat === format;
                            return <OptionPill key={format} selected={selected} disabled={disabled} title={disabled ? t("settingsPanels.image.gifUnsupported") : undefined} theme={theme} tone={tone} onClick={() => selectFormat(format)}>{format === "jpeg" ? "JPEG" : format === "webp" ? "WebP" : format.toUpperCase()}</OptionPill>;
                        })}
                    </div>
                </div> : null}
                {showOutputFormat && outputFormat === "gif" ? <div className="space-y-2">
                    <SettingTitle color={muted}>{t("settingsPanels.image.frameCount")}</SettingTitle>
                    <FrameField value={config.frameCount} placeholder="9" min={2} max={16} hint={t("settingsPanels.image.frameCountHint")} theme={theme} tone={tone} onCommit={(value) => onConfigChange("frameCount", value)} />
                    <SettingTitle color={muted}>{t("settingsPanels.image.frameDuration")}</SettingTitle>
                    <FrameField value={config.frameDurationMs} placeholder="200" min={20} max={2000} step={10} hint={t("settingsPanels.image.frameDurationHint")} theme={theme} tone={tone} onCommit={(value) => onConfigChange("frameDurationMs", value)} />
                </div> : null}
                <div className={plain ? "flex items-center justify-between gap-3 rounded-2xl border border-[#E6E8EE] px-3 py-2.5 dark:border-stone-700" : "flex items-center justify-between gap-3"}>
                    <div className="space-y-0.5">
                        <SettingTitle color={plain ? "#111827" : muted}>{t("settingsPanels.image.transparent")}</SettingTitle>
                        <div className="text-[12px] leading-5" style={{ color: muted }}>
                            {t("settingsPanels.image.transparentHint")}
                        </div>
                    </div>
                    <span onMouseDown={(event) => event.stopPropagation()}>
                        <Switch size="small" checked={transparentBackground} onChange={toggleTransparent} />
                    </span>
                </div>
                <div className="space-y-2">
                    <SettingTitle color={muted}>{t("settingsPanels.image.count")}</SettingTitle>
                    <div className={plain ? "grid grid-cols-4 gap-1.5" : "grid grid-cols-4 gap-2.5"}>
                        {Array.from({ length: quickCount }, (_, index) => index + 1).map((value) => (
                            <OptionPill key={value} selected={count === value} theme={theme} tone={tone} onClick={() => onConfigChange("count", String(value))}>
                                {t("settingsPanels.image.images", { count: value })}
                            </OptionPill>
                        ))}
                        <CountInput value={count} max={maxCount} theme={theme} tone={tone} onChange={(value) => onConfigChange("count", String(value || 1))} />
                    </div>
                </div>
            </div>
    );
    return plain ? <ConfigProvider theme={{ token: { colorPrimary: "#0A84FF" } }}>{panel}</ConfigProvider> : <ImageSettingsTheme theme={theme}>{panel}</ImageSettingsTheme>;
}

export function ImageSettingsTheme({ theme, children }: { theme: CanvasTheme; children: ReactNode }) {
    return (
        <ConfigProvider
            theme={{
                token: { colorBgContainer: theme.toolbar.panel, colorBgElevated: theme.toolbar.panel, colorBorder: theme.node.stroke, colorPrimary: theme.node.activeStroke, colorText: theme.node.text, colorTextLightSolid: theme.node.panel },
                components: {
                    Button: { defaultBg: theme.toolbar.panel, defaultBorderColor: theme.node.stroke, defaultColor: theme.node.text },
                    Slider: { railBg: theme.node.stroke, railHoverBg: theme.node.stroke, trackBg: theme.node.activeStroke, handleColor: theme.node.text, handleActiveColor: theme.node.text },
                },
            }}
        >
            {children}
        </ConfigProvider>
    );
}

export function imageQualityLabel(value: string) {
    return (["auto", "high", "medium", "low", "xhigh", "max"].includes(value) ? i18n.t(`settingsPanels.common.${value}`) : value);
}

export function imageSizeLabel(size: string) {
    const scale = inferMediaScale(size);
    const ratio = inferMediaRatio(size);
    if (ratio === "auto" || size === "auto") return i18n.t("settingsPanels.common.auto");
    if (scale === "auto") return ratio;
    return `${scale} · ${ratio}`;
}

function OptionPill({ selected, disabled = false, title, theme, tone = "theme", onClick, children }: { selected: boolean; disabled?: boolean; title?: string; theme: CanvasTheme; tone?: "theme" | "plain"; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            aria-disabled={disabled || undefined}
            title={title}
            className={tone === "plain" ? `flex h-8 w-full items-center justify-center rounded-full px-1 text-[13px] leading-5 transition ${disabled ? "cursor-not-allowed bg-[#F3F4F6] text-[#98A2B3] dark:bg-stone-800 dark:text-stone-500" : selected ? "cursor-pointer bg-[#111827] font-medium !text-white dark:bg-white dark:!text-[#111827]" : "cursor-pointer bg-[#F3F4F6] text-[#111827] hover:bg-[#E5E7EB] dark:bg-stone-800 dark:text-stone-100"}` : `h-9 rounded-full border px-2 text-[13px] leading-5 transition ${disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer hover:opacity-80"}`}
            style={tone === "plain" ? (selected && !disabled ? { color: "#fff", WebkitTextFillColor: "#fff" } : undefined) : { background: "transparent", borderColor: selected && !disabled ? theme.node.text : theme.node.stroke, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={() => { if (!disabled) onClick(); }}
        >
            {children}
        </button>
    );
}

function FrameField({ value, placeholder, min, max, step = 1, hint, theme, tone = "theme", onCommit }: { value: string; placeholder: string; min: number; max: number; step?: number; hint: string; theme: CanvasTheme; tone?: "theme" | "plain"; onCommit: (value: string) => void }) {
    const commit = (input: HTMLInputElement) => {
        const text = input.value.trim();
        if (!text) { onCommit(""); return; }
        const number = Math.floor(Number(text));
        if (!Number.isFinite(number)) return;
        const next = String(step === 10 ? snapFrameDuration(number) : Math.min(max, Math.max(min, number)));
        input.value = next;
        onCommit(next);
    };
    return <label className="block space-y-1">
        <span className={tone === "plain" ? "flex h-9 overflow-hidden rounded-full border border-[#E6E8EE] bg-white text-[13px] leading-5 text-[#111827] dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100" : "flex h-9 overflow-hidden rounded-xl text-[13px] leading-5"} style={tone === "plain" ? undefined : { background: theme.node.fill, color: theme.node.text }}>
            <input type="number" min={min} max={max} step={step} placeholder={placeholder} defaultValue={value} key={value || "empty"} className="min-w-0 flex-1 bg-transparent px-3 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" onBlur={(event) => commit(event.currentTarget)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} onMouseDown={(event) => event.stopPropagation()} />
        </span>
        <span className="block text-[12px] leading-5" style={{ color: tone === "plain" ? "#6B7280" : theme.node.muted }}>{hint}</span>
    </label>;
}

function DimensionInput({ prefix, value, disabled, theme, tone = "theme", alignToStep, onChange }: { prefix: string; value: number; disabled: boolean; theme: CanvasTheme; tone?: "theme" | "plain"; alignToStep: boolean; onChange: (value: number | null) => void }) {
    const commit = (input: HTMLInputElement) => {
        const next = alignDimension(Math.max(1, Math.floor(Number(input.value) || value || 1024)), alignToStep);
        input.value = String(next);
        onChange(next);
    };

    return (
        <label className={tone === "plain" ? "flex h-9 overflow-hidden rounded-full border border-[#E6E8EE] bg-white text-[13px] leading-5 text-[#111827] dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100" : "flex h-9 overflow-hidden rounded-xl text-[13px] leading-5"} style={tone === "plain" ? { opacity: disabled ? 0.55 : 1 } : { background: theme.node.fill, color: theme.node.text, opacity: disabled ? 0.55 : 1 }}>
            <span className="grid w-9 place-items-center" style={{ color: tone === "plain" ? "#6B7280" : theme.node.muted }}>
                {prefix}
            </span>
            <input
                type="number"
                min={1}
                disabled={disabled}
                className="min-w-0 flex-1 bg-transparent px-2 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                defaultValue={value || ""}
                key={`${prefix}-${value}`}
                onBlur={(event) => commit(event.currentTarget)}
                onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                }}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function CountInput({ value, max, theme, tone = "theme", onChange }: { value: number; max: number; theme: CanvasTheme; tone?: "theme" | "plain"; onChange: (value: number | null) => void }) {
    return (
        <label className={tone === "plain" ? "flex h-8 w-full overflow-hidden rounded-full border border-[#E6E8EE] bg-white text-[13px] leading-5 text-[#111827] dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100" : "col-span-2 flex h-9 overflow-hidden rounded-full border text-[13px] leading-5"} style={tone === "plain" ? undefined : { borderColor: theme.node.stroke, color: theme.node.text }}>
            <input
                type="number"
                min={1}
                max={max}
                className="min-w-0 flex-1 bg-transparent px-3 text-center outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                style={tone === "plain" ? { color: "inherit", WebkitTextFillColor: "currentcolor" } : { color: theme.node.text, WebkitTextFillColor: theme.node.text }}
                value={value || ""}
                onChange={(event) => onChange(Number(event.target.value) || null)}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function AspectIcon({ width, height, color, compact = false }: { width: number; height: number; color: string; compact?: boolean }) {
    const ratio = width && height ? width / height : 1;
    const max = compact ? 12 : 22;
    const boxWidth = ratio >= 1 ? max : Math.max(compact ? 5 : 8, max * ratio);
    const boxHeight = ratio >= 1 ? Math.max(compact ? 5 : 8, max / ratio) : max;
    return (
        <span className={compact ? "grid size-3.5 shrink-0 place-items-center" : "grid h-6 w-8 place-items-center"}>
            <span className={width && height ? "rounded-[2px]" : "rounded-[2px] border-dashed"} style={{ width: boxWidth, height: boxHeight, borderWidth: 1.5, borderStyle: width && height ? "solid" : "dashed", borderColor: color }} />
        </span>
    );
}

function SettingTitle({ children, color }: { children: string; color: string }) {
    return (
        <div className="text-[13px] font-medium leading-5" style={{ color }}>
            {children}
        </div>
    );
}

function alignDimension(value: number, enabled: boolean) {
    return enabled ? Math.ceil(value / DIMENSION_STEP) * DIMENSION_STEP : value;
}
