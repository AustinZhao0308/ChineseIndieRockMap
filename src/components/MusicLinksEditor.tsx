import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Check, Link2, Pencil, Plus, Trash2 } from "lucide-react";
import { detectCatalogPlatform, linkPlatforms, normalizeCatalogLink, type CatalogLink, type Platform } from "../lib/releases";

const control = "h-10 w-full min-w-0 rounded-lg border border-white/12 bg-black/35 px-3 text-sm text-white outline-none placeholder:text-white/35 focus:border-orange-400/70";
const iconButton = "grid h-9 w-9 shrink-0 place-items-center rounded-md text-white/55 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-orange-400 disabled:opacity-30";
const commonPlatforms: Platform[] = ["netease", "xiaohongshu", "spotify", "apple", "bandcamp"];
const releasePlatforms: Platform[] = ["qq", "kuwo", "amazon", "deezer", "audiomack", "player"];

function labelFor(platform: Platform) {
  return platform === "other" ? "自定义链接" : linkPlatforms[platform];
}

export default function MusicLinksEditor({ links, onChange, isBand }: { links: CatalogLink[]; onChange: (links: CatalogLink[]) => void; isBand: boolean }) {
  const [quickText, setQuickText] = useState("");
  const [quickError, setQuickError] = useState("");
  const [notice, setNotice] = useState("");
  const [rowError, setRowError] = useState<{ index: number; message: string }>();
  const [nameRow, setNameRow] = useState<number | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const focusIndex = useRef<number | null>(null);
  const urlInputs = useRef<(HTMLInputElement | null)[]>([]);
  const limitReached = links.length >= 30;
  const supported = Object.entries(linkPlatforms).filter(([platform]) => !isBand || platform !== "player");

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
      if (platform === "player" && isBand) throw new Error("互动播放器请添加在发行作品的链接里。");
      const url = normalizeCatalogLink(text, platform);
      const duplicate = links.findIndex(link => link.url === url);
      if (duplicate >= 0) {
        setNotice("这条链接已经添加。");
        urlInputs.current[duplicate]?.focus();
        return;
      }

      const existing = links.findIndex(link => link.platform === platform);
      if (existing >= 0 && (!links[existing].url.trim() || (isBand && (platform === "netease" || platform === "xiaohongshu")))) {
        if (links[existing].url.trim()) {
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
      update(index, { url: normalizeCatalogLink(text, platform) });
      setRowError(undefined);
    } catch (error) {
      if (!links[index].url.trim()) update(index, { url: text.trim() });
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

  return <section aria-label="平台链接" className="@container space-y-3">
    <div className="flex items-baseline justify-between gap-3">
      <h3 className="text-sm font-semibold text-white/90">平台链接</h3>
      {!!links.length && <span className="text-xs text-white/50">{links.length} 条</span>}
    </div>

    <div className="flex gap-2">
      <label className="relative min-w-0 flex-1">
        <Link2 size={15} aria-hidden className="pointer-events-none absolute left-3 top-3 text-orange-200/65" />
        <input aria-label="粘贴平台链接" className={`${control} pl-9`} placeholder={isBand ? "粘贴艺人主页链接或分享文案" : "粘贴作品链接或分享文案"}
          value={quickText} disabled={limitReached} onChange={event => { setQuickText(event.target.value); setQuickError(""); setNotice(""); }}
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
    <div className="flex flex-wrap gap-1.5">
      {[...commonPlatforms, ...(isBand ? [] : releasePlatforms), "other" as const].map(platform => (
        <button key={platform} type="button" disabled={limitReached && (platform === "other" || !links.some(link => link.platform === platform))}
          onClick={() => addPlatform(platform)}
          className="inline-flex min-h-8 items-center gap-1 rounded-md border border-white/10 bg-white/[0.035] px-2.5 text-xs text-white/75 transition-colors hover:border-orange-400/35 hover:text-orange-100 disabled:opacity-40">
          <Plus size={12} aria-hidden />{labelFor(platform)}
        </button>
      ))}
    </div>
    {limitReached && <p className="text-xs text-white/55">最多可填写 30 条链接。</p>}

    {!!links.length && <ul aria-label="待保存的平台链接" className="divide-y divide-white/10 overflow-hidden rounded-lg border border-white/10 bg-black/15">
      {links.map((link, index) => {
        const fixedLabel = isBand && (link.platform === "netease" || link.platform === "xiaohongshu");
        const canName = !fixedLabel;
        let verifiedUrl = "";
        try { verifiedUrl = normalizeCatalogLink(link.url, link.platform); } catch { /* Wait for a valid URL. */ }
        const platformLabel = labelFor(link.platform);
        return <li key={index} className="p-2.5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @[32rem]:grid-cols-[8rem_minmax(0,1fr)_auto]">
            <select aria-label={`第 ${index + 1} 条链接的平台`} className={`${control} col-start-1 row-start-1`} value={link.platform}
              onChange={event => { setRowError(undefined); update(index, { platform: event.target.value as Platform, label: "" }); }}>
              {supported.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
            <input ref={element => { urlInputs.current[index] = element; }}
              aria-label={`${platformLabel}网址`} aria-invalid={rowError?.index === index || undefined}
              className={`${control} col-span-2 row-start-2 @[32rem]:col-span-1 @[32rem]:col-start-2 @[32rem]:row-start-1`}
              required inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={2048} value={link.url}
              placeholder={link.platform === "player" ? "https://… 或 /player-sites/…" : "https://…"}
              onPaste={event => { event.preventDefault(); cleanRow(index, event.clipboardData.getData("text/plain"), link.platform); }}
              onBlur={event => { if (event.target.value.trim()) cleanRow(index, event.target.value, link.platform); }}
              onChange={event => { setRowError(undefined); update(index, { url: event.target.value }); }} />
            <div className="col-start-2 row-start-1 flex items-center @[32rem]:col-start-3">
              {verifiedUrl && <a href={verifiedUrl} target="_blank" rel="noopener noreferrer" aria-label={`核对${platformLabel}链接`} title="打开链接核对" className={iconButton}><ArrowUpRight size={17} aria-hidden /></a>}
              {canName && link.platform !== "other" && <button type="button" aria-pressed={nameRow === index} aria-label={`编辑${platformLabel}按钮名称`} title="自定义按钮名称" className={iconButton} onClick={() => setNameRow(nameRow === index ? null : index)}><Pencil size={14} aria-hidden /></button>}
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
