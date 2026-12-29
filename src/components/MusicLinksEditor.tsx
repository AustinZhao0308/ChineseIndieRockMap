import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Check, ChevronDown, Link2, Pencil, Plus, Trash2 } from "lucide-react";
import { detectCatalogPlatform, linkPlatforms, musicPlatforms, normalizeBandLink, normalizeCatalogLink, socialPlatforms, type CatalogLink, type Platform } from "../lib/releases";

const control = "h-10 w-full min-w-0 rounded-lg border border-white/12 bg-black/35 px-3 text-sm text-white outline-none placeholder:text-white/35 focus:border-orange-400/70 max-sm:text-base [color-scheme:dark]";
const iconButton = "grid h-9 w-9 shrink-0 place-items-center rounded-md text-white/55 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-orange-400 disabled:opacity-30";
const shortcut = "inline-flex min-h-8 items-center gap-1 rounded-md border border-white/10 bg-white/[0.035] px-2.5 text-xs text-white/75 transition-colors hover:border-orange-400/35 hover:text-orange-100 disabled:opacity-40 max-sm:min-h-9";
const quickCount = 5;
const legacyPlatforms: Platform[] = ["netease", "xiaohongshu"];
const releasePlatforms: Platform[] = ["netease", "xiaohongshu", "spotify", "apple", "bandcamp", "qq", "kuwo", "amazon", "deezer", "audiomack", "player", "other"];

function labelFor(platform: Platform) {
  return platform === "other" ? "自定义链接" : linkPlatforms[platform];
}

function PlatformOptions({ isBand, more = false }: { isBand: boolean; more?: boolean }) {
  const start = more ? quickCount : 0;
  const option = (platform: Platform) => <option key={platform} value={platform}>{labelFor(platform)}</option>;
  return <>
    <optgroup label="音乐平台">{musicPlatforms.slice(start).map(option)}</optgroup>
    <optgroup label="社交平台">{socialPlatforms.slice(start).map(option)}</optgroup>
    <optgroup label="其他">
      {!isBand && option("player")}
      {option("website")}
      {option("other")}
    </optgroup>
  </>;
}

export default function MusicLinksEditor({ links, onChange, isBand, legacyOnly = false }: { links: CatalogLink[]; onChange: (links: CatalogLink[]) => void; isBand: boolean; legacyOnly?: boolean }) {
  const [quickText, setQuickText] = useState("");
  const quickInput = useRef<HTMLInputElement>(null);
  const [quickError, setQuickError] = useState("");
  const [notice, setNotice] = useState("");
  const [rowError, setRowError] = useState<{ index: number; message: string }>();
  const [nameRow, setNameRow] = useState<number | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const focusIndex = useRef<number | null>(null);
  const urlInputs = useRef<(HTMLInputElement | null)[]>([]);
  const limitReached = links.length >= 30;
  const normalize = isBand ? normalizeBandLink : normalizeCatalogLink;

  // Only confirmed rows are part of the enclosing form's submission.
  useEffect(() => {
    quickInput.current?.setCustomValidity(quickText.trim() ? quickError || "请先添加这条链接，或清空输入框。" : "");
  }, [quickText, quickError]);

  useEffect(() => {
    if (focusIndex.current == null) return;
    urlInputs.current[focusIndex.current]?.focus();
    focusIndex.current = null;
  }, [links.length]);

  useEffect(() => { if (nameRow != null) nameInput.current?.focus(); }, [nameRow]);

  const update = (index: number, patch: Partial<CatalogLink>) => onChange(links.map((link, position) => position === index ? { ...link, ...patch } : link));

  function addPlatform(platform: Platform) {
    const existing = links.findIndex(link => link.platform === platform);
    if (existing >= 0 && platform !== "other") {
      urlInputs.current[existing]?.focus();
      return;
    }
    if (limitReached) return;
    setNotice("");
    focusIndex.current = links.length;
    onChange([...links, { platform, label: "", url: "" }]);
  }

  function addPastedLink(text: string) {
    setQuickError("");
    setNotice("");
    if (!text.trim() || limitReached) return;
    try {
      const platform = detectCatalogPlatform(text);
      if (legacyOnly && !legacyPlatforms.includes(platform)) throw new Error("厂牌账号可直接编辑网易云音乐和小红书链接，其他平台请提交勘误。");
      const url = normalize(text, platform);
      const duplicate = links.findIndex(link => link.url === url);
      if (duplicate >= 0) {
        setQuickText("");
        setNotice("这条链接已经添加。");
        urlInputs.current[duplicate]?.focus();
        return;
      }

      const existing = links.findIndex(link => link.platform === platform);
      if (existing >= 0 && (!links[existing].url.trim() || (isBand && (platform === "netease" || platform === "xiaohongshu")))) {
        if (links[existing].url.trim()) {
          setQuickText("");
          setQuickError(`已填写${labelFor(platform)}。请在对应行中替换链接。`);
          urlInputs.current[existing]?.focus();
          return;
        }
        update(existing, { url });
      } else {
        onChange([...links, { platform, label: "", url }]);
      }
      setQuickText("");
      setNotice(`已添加${labelFor(platform)}链接。`);
    } catch (error) {
      setQuickError((error as Error).message);
    }
  }

  function cleanRow(index: number, text: string, platform: Platform) {
    try {
      const url = normalize(text, platform);
      if (url !== links[index].url) update(index, { url });
      setRowError(undefined);
    } catch (error) {
      update(index, { url: text.trim() });
      setRowError({ index, message: (error as Error).message });
    }
  }

  function move(index: number, offset: number) {
    const next = [...links];
    const [item] = next.splice(index, 1);
    next.splice(index + offset, 0, item);
    setNameRow(null);
    setRowError(undefined);
    onChange(next);
  }

  function platformButton(platform: Platform) {
    const added = platform !== "other" && links.some(link => link.platform === platform);
    return <button key={platform} type="button" className={shortcut} disabled={limitReached && !added}
      onClick={() => addPlatform(platform)}>
      {isBand && added ? <Check size={12} className="text-orange-300" aria-hidden /> : <Plus size={12} aria-hidden />}
      {labelFor(platform)}
    </button>;
  }

  return <section aria-label="平台链接" className="@container min-w-0 space-y-3">
    {!isBand && <div className="flex items-baseline justify-between gap-3">
      <h3 className="text-sm font-semibold text-white/90">平台链接</h3>
      {!!links.length && <span className="text-xs text-white/50">{links.length} 条</span>}
    </div>}

    <div className="flex gap-2">
      <label className="relative min-w-0 flex-1">
        <Link2 size={15} aria-hidden className="pointer-events-none absolute left-3 top-3 text-orange-200/65" />
        <input ref={quickInput} aria-label="粘贴平台链接" className={`${control} pl-9`} placeholder={isBand ? "粘贴链接或文案" : "粘贴作品链接或分享文案"}
          autoCapitalize="none" spellCheck={false} enterKeyHint="done" maxLength={8000}
          value={quickText} disabled={limitReached && !quickText.trim()} onChange={event => { setQuickText(event.target.value); setQuickError(""); setNotice(""); }}
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); addPastedLink(quickText); } }}
          onPaste={event => {
            event.preventDefault();
            const text = event.clipboardData.getData("text/plain").trim();
            setQuickText(text);
            addPastedLink(text);
          }} />
      </label>
      <button type="button" disabled={limitReached || !quickText.trim()} onClick={() => addPastedLink(quickText)}
        className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg border border-orange-400/25 bg-orange-400/10 px-3 text-sm font-medium text-orange-200 hover:bg-orange-400/20 disabled:opacity-40">
        <Plus size={15} aria-hidden />添加
      </button>
    </div>
    {quickError && <p role="alert" className="text-xs leading-5 text-orange-300">{quickError}</p>}
    {notice && <p role="status" className="flex items-center gap-1.5 text-xs text-emerald-300"><Check size={14} aria-hidden />{notice}</p>}
    {legacyOnly ? <div className="flex flex-wrap gap-1.5">{legacyPlatforms.map(platformButton)}</div> : isBand ? <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-2 @sm:gap-x-3">
      <span className="pt-2 text-xs text-white/50">音乐</span>
      <div className="flex flex-wrap gap-1.5">{musicPlatforms.slice(0, quickCount).map(platformButton)}</div>
      <span className="pt-2 text-xs text-white/50">社交</span>
      <div className="flex flex-wrap gap-1.5">{socialPlatforms.slice(0, quickCount).map(platformButton)}</div>
      <span className="pt-2 text-xs text-white/50">其他</span>
      <div className="flex flex-wrap gap-1.5">
        {platformButton("website")}
        {platformButton("other")}
        <label className={`${shortcut} relative focus-within:border-orange-400/70 has-[select:disabled]:opacity-40`}>
          更多平台 <ChevronDown size={13} aria-hidden />
          <select aria-label="更多平台" className="absolute inset-0 size-full cursor-pointer text-base opacity-0 [color-scheme:dark]"
            disabled={limitReached} value="" onChange={event => addPlatform(event.target.value as Platform)}>
            <option disabled value="">选择平台</option>
            <PlatformOptions isBand more />
          </select>
        </label>
      </div>
    </div> : <div className="flex flex-wrap gap-1.5">{releasePlatforms.map(platformButton)}</div>}
    {limitReached && <p className="text-xs text-white/55">最多可填写 30 条链接。</p>}

    {!!links.length && <ul aria-label="待保存的平台链接" className="divide-y divide-white/10 overflow-hidden rounded-lg border border-white/10 bg-black/15">
      {links.map((link, index) => {
        const fixedLabel = isBand && (link.platform === "netease" || link.platform === "xiaohongshu");
        const canName = !fixedLabel;
        let verifiedUrl = "";
        try { verifiedUrl = normalize(link.url, link.platform); } catch { /* Wait for a valid URL. */ }
        const platformLabel = labelFor(link.platform);
        return <li key={index} className="p-2.5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @[32rem]:grid-cols-[8rem_minmax(0,1fr)_auto]">
            <select aria-label={`第 ${index + 1} 条链接的平台`} className={`${control} col-start-1 row-start-1`} value={link.platform}
              onChange={event => { setRowError(undefined); update(index, { platform: event.target.value as Platform, label: "" }); }}>
              {legacyOnly ? legacyPlatforms.map(key => <option key={key} value={key}>{labelFor(key)}</option>)
                : <PlatformOptions isBand={isBand} />}
            </select>
            <input ref={element => { urlInputs.current[index] = element; }}
              aria-label={`${platformLabel}网址`} aria-invalid={rowError?.index === index || undefined}
              className={`${control} col-span-2 row-start-2 @[32rem]:col-span-1 @[32rem]:col-start-2 @[32rem]:row-start-1`}
              required inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={2048} value={link.url}
              placeholder={link.platform === "player" ? "https://… 或 /player-sites/…" : "https://…"}
              onPaste={event => { event.preventDefault(); cleanRow(index, event.clipboardData.getData("text/plain"), link.platform); }}
              onBlur={event => { if (event.target.value.trim()) cleanRow(index, event.target.value, link.platform); }}
              onChange={event => { setRowError(undefined); update(index, { url: event.target.value }); }} />
            <div className="col-start-2 row-start-1 flex w-[6.75rem] items-center justify-end @[32rem]:col-start-3">
              {verifiedUrl && <a href={verifiedUrl} target="_blank" rel="noopener noreferrer" aria-label={`核对${platformLabel}链接`} title="打开链接核对" className={iconButton}><ArrowUpRight size={17} aria-hidden /></a>}
              {canName && link.platform !== "other" ? <button type="button" aria-pressed={nameRow === index} aria-label={`编辑${platformLabel}按钮名称`} title="自定义按钮名称" className={iconButton} onClick={() => setNameRow(nameRow === index ? null : index)}><Pencil size={14} aria-hidden /></button> : <span className="w-9" aria-hidden />}
              <button type="button" aria-label={`移除${platformLabel}链接`} title="移除链接" className={`${iconButton} hover:text-orange-300`}
                onClick={() => { setNameRow(null); setRowError(undefined); setNotice(""); onChange(links.filter((_, i) => i !== index)); }}><Trash2 size={15} aria-hidden /></button>
            </div>
          </div>
          {canName && (link.platform === "other" || nameRow === index || link.label) && (
            <label className="mt-2 flex items-center gap-2 text-xs text-white/65">
              <span className="shrink-0">按钮名称{link.platform === "other" ? "" : "（选填）"}</span>
              <input ref={nameRow === index ? nameInput : undefined} className={`${control} h-8`} required={link.platform === "other"} maxLength={45}
                value={link.label} placeholder={linkPlatforms[link.platform]} onChange={event => update(index, { label: event.target.value })} />
            </label>
          )}
          {rowError?.index === index && <p role="alert" className="mt-2 text-xs text-orange-300">{rowError.message}</p>}
          {!isBand && links.length > 1 && <div className="mt-1 flex justify-end gap-0.5">
            <button type="button" disabled={index === 0} className={`${iconButton} h-7 w-7`} aria-label={`上移${platformLabel}`} title="上移" onClick={() => move(index, -1)}><ArrowUp size={13} aria-hidden /></button>
            <button type="button" disabled={index === links.length - 1} className={`${iconButton} h-7 w-7`} aria-label={`下移${platformLabel}`} title="下移" onClick={() => move(index, 1)}><ArrowDown size={13} aria-hidden /></button>
          </div>}
        </li>;
      })}
    </ul>}
  </section>;
}
