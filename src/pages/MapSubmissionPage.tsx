import {useSession} from "../hooks/useSession";
import { LinkedCover, SubmittedCover } from "../components/ReviewCover";
import MusicLinksEditor from "../components/MusicLinksEditor";
import { linkPlatforms, type BandPageData, type CatalogLink } from "../lib/releases";
import { normalizeShareLink } from "../lib/shareLinks";
import GenrePicker from "../genres/GenrePicker";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { RecordEditSection, inputClass } from "../components/RecordEditSection";
import { Upload, ChevronRight, Inbox, Image as ImageIcon, RefreshCw, Search, X } from "lucide-react";
import { useResource } from "../hooks/useResource";
import { compressImageForUpload } from "../lib/imageCompression";
import {
  changedMapKeys, contactMethods, fieldsFor, isSubmissionKind, mapEntrySnapshot, parseMapContact,
  sameSubmissionLinks, submissionLabels, submissionLinks, validateSubmission,
  type Region, type SubmissionField, type SubmissionFields, type SubmissionKind,
} from "../lib/mapSubmissions";

const endpoints = { band: "bands", venue: "venues", room: "rehearsal_rooms", spot: "spots" };
const control = inputClass + " map-entry-control mt-1.5 block min-h-11 min-w-0 max-w-full max-sm:text-base! placeholder:text-white/35! [color-scheme:dark]";
const action = "rounded-md bg-[#ff4e00] px-4 py-2 font-semibold text-white disabled:opacity-50";
const panel = "rounded-xl border border-white/10 bg-[#17110f] p-5 sm:p-7";
const layout = "mx-auto max-w-3xl px-4 pb-16 pt-24 text-white";

async function jsonRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timeout = window.setTimeout(cancel, options?.method === "POST" ? 60000 : 20000);
  options?.signal?.addEventListener("abort", cancel, { once: true });
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const data = await response.json().catch(() => null);
    if (!response.ok || data == null) throw new Error(data?.error || "请求失败，请稍后重试。");
    return data as T;
  } catch (error) {
    if (controller.signal.aborted || error instanceof TypeError) {
      throw new Error(options?.method === "POST" ? "连接中断，提交状态未确认，请先核对记录。" : "连接中断，请稍后重试。");
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
    options?.signal?.removeEventListener("abort", cancel);
  }
}

export function useRegions() {
  const { value, loading, retry } = useResource<{ 地区: Region[] }>("/provincecity.json");
  const regions = Array.isArray(value?.地区) ? value.地区 : [];
  const regionError = !loading && !regions.length ? "无法加载省市列表。" : "";
  return { regions, regionError, retryRegions: retry };
}

function LinkField({ field, value, onChange, keepImage, original }: {
  field: SubmissionField & { link: NonNullable<SubmissionField["link"]> };
  value: string; onChange: (value: string) => void; keepImage: boolean; original?: string;
}) {
  const [error, setError] = useState("");
  useEffect(() => { if (value === original || !value) setError(""); }, [value, original]);
  let url = "";
  if (value.trim()) {
    try { url = normalizeShareLink(value, field.link); } catch { /* Show an error on blur. */ }
  }
  function acceptLink(raw: string) {
    try {
      onChange(normalizeShareLink(raw, field.link));
      setError("");
    } catch (err) {
      onChange(raw);
      setError((err as Error).message);
    }
  }
  return <div className="min-w-0 sm:col-span-2">
    <label className="block">{field.label} <span className="text-sm text-white/55">（选填）</span>
      <input className={control} value={value} type="text" inputMode="url" autoCapitalize="none" spellCheck={false}
        maxLength={field.max} placeholder={field.key === "image_url" && keepImage ? "留空保留原图" : "https://…"}
        onChange={e => { onChange(e.target.value); setError(""); }}
        onBlur={e => { if (e.currentTarget.value !== original) acceptLink(e.currentTarget.value); }}
        onPaste={e => { e.preventDefault(); acceptLink(e.clipboardData.getData("text/plain")); }} />
    </label>
    {error && <p role="alert" className="mt-1 text-sm text-orange-300">{error}</p>}
    {url && <a href={url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-sm text-orange-300 underline">打开链接核对 ↗</a>}
  </div>;
}

function ContactFields({ value, onChange, original }: { value: string; onChange: (value: string) => void; original?: string }) {
  const contact = parseMapContact(value);
  return <fieldset className="min-w-0 space-y-2 sm:col-span-2">

    <p className="text-sm text-white/55">审核通过后会在地图上显示，请填写可公开的账号或号码。</p>
    <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <label>联系方式类型
        <select className={control} value={contact.method} onChange={e => {
          const next = e.target.value;
          onChange(next ? next + ":" + contact.value : "");
        }}>
          <option value="">不公开</option>
          {Object.entries(contactMethods).map(([method, item]) => <option key={method} value={method}>{item.label}</option>)}
        </select>
      </label>
      {contact.method && <label>{contactMethods[contact.method].label}
        <input className={control} value={contact.value} required={value !== original} maxLength={290}
          type={value !== original && contact.method === "email" ? "email" : contact.method === "phone" ? "tel" : "text"}
          placeholder={contactMethods[contact.method].placeholder}
          onChange={e => onChange(contact.method + ":" + e.target.value)} />
      </label>}
    </div>
  </fieldset>;
}

function Cover({ file, onFile, original, url, link }: {
  file: File | null; onFile: (file: File | null) => void; original?: string; url: string; link: React.ReactNode;
}) {
  const [useUrl, setUseUrl] = useState(Boolean(url));
  const [preview, setPreview] = useState("");
  const [failed, setFailed] = useState("");
  useEffect(() => {
    if (!file) { setPreview(""); return; }
    const src = URL.createObjectURL(file);
    setPreview(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  const src = file ? preview : original;
  return <div className="space-y-3">
    <div className="flex items-center gap-4">
      <div className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-lg border border-dashed border-white/15 bg-black/30 text-white/45">
        {src && failed !== src ? <img src={src} referrerPolicy="no-referrer" onError={() => setFailed(src)} className="size-24 object-cover" alt={file ? "新图预览" : "当前封面"} /> : src ? "无法预览" : <ImageIcon />}
      </div>
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap gap-2">
          {!url && <label className="relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-orange-400/25 bg-orange-400/10 px-3 text-orange-200 focus-within:outline">
            <Upload size={15}/>{file || original ? "更换图片" : "上传图片"}
            <input className="absolute inset-0 size-full cursor-pointer opacity-0" type="file" accept="image/jpeg,image/png,image/webp"
              onChange={e => { const next = e.target.files?.[0]; e.target.value = ""; if (next) { setUseUrl(false); onFile(next); } }} />
          </label>}
          {file ? <button type="button" onClick={() => onFile(null)}>撤销上传</button> :
            <button type="button" className="min-h-11 rounded-lg border border-white/15 px-3" onClick={() => { if (url) onFile(null); setUseUrl(!useUrl); }}>{useUrl ? "取消网址" : "用网址"}</button>}
        </div>
        <p className="break-all text-xs leading-5 text-white/55">{file ? file.name : original ? "当前封面 · 不更换则保留原图" : "JPG、PNG 或 WebP，最大 12 MB"}</p>
      </div>
    </div>
    {useUrl && !file && link}
    <p className="text-xs text-white/55">本地图片提交时自动压缩至 300 KB 以内。</p>
  </div>;
}

function describeLinks(links: CatalogLink[]) {
  return links.map(({ platform, label, url }) =>
    `${linkPlatforms[platform]}${label ? "（" + label + "）" : ""} · ${url}`).join("\n");
}

function linkComparison(original: SubmissionFields, values: SubmissionFields) {
  const before = submissionLinks(original);
  const after = submissionLinks(values);
  const remaining = [...after];
  const removed = before.filter(link => {
    const match = remaining.findIndex(next => next.platform === link.platform && next.url === link.url && next.label === link.label);
    if (match < 0) return true;
    remaining.splice(match, 1);
    return false;
  });
  if (!removed.length && !remaining.length) {
    return { label: "平台顺序", previous: describeLinks(before), next: describeLinks(after) };
  }
  return { label: "平台链接", previous: describeLinks(removed), next: describeLinks(remaining) };
}

export function Fields({ bandId, kind, values, regions, onChange, original, upload, reviewCover, problem }: {
  bandId?: number | null; kind: SubmissionKind; values: SubmissionFields; regions: Region[];
  onChange: (values: SubmissionFields) => void; original?: SubmissionFields | null;
  reviewCover?: { preview: React.ReactNode; useUpload: boolean };
  upload?: { file: File | null; set: (file: File | null) => void };
  problem?: { key: string; message: string };
}) {
  const band = kind === "band";
  const [linksRevision, resetLinks] = useState(0);
  const province = regions.find(item => item.en === values.province_id);
  const keepRegion = Boolean(original && original.province_id === values.province_id && original.city_id === values.city_id);
  const set = (key: string, value: string) => {
    const next = { ...values, [key]: value };
    if (original && original.name === original.name_zh && (values.name === original.name || !values.name)) {
      if (key === "name_zh") next.name = value === original.name_zh ? original.name : "";
      if (key === "name" && !value && values.name_zh === original.name_zh) next.name = original.name;
    }
    onChange(next);
  };
  const fields = fieldsFor(kind);
  const changed = original && upload ? changedMapKeys(kind, values, original, !!upload.file) : [];
  const placeholders: SubmissionFields = {
    name_zh: band ? "乐队在地图上的名称" : "主标题 / 中文名", name: band ? "留空时沿用地图显示名" : "副标题 / English name",
    intro: band ? "介绍乐队的风格、成员或创作背景" : "介绍" + submissionLabels[kind],
    type: "例如 唱片店、摇滚酒吧", address: "街道、门牌号、楼层", capacity: "例如 300", business_hours: "例如 周二至周日 12:00–20:00",
    equipment: "例如 Marshall JCM900", price_info: "例如 80 元 / 小时",
  };
  function wrap(key: string, child: React.ReactNode) {
    const region = key === "region";
    const dirty = region ? changed.some(k => k.endsWith("_id")) : changed.includes(key);
    return <div data-field={key} key={key} className="min-w-0 scroll-mt-24 space-y-1.5">
      {child}
      {dirty && original && <button type="button" className="py-1 text-xs text-orange-300" onClick={() => {
        if (region) onChange({ ...values, province_id: original.province_id, city_id: original.city_id });
        else if (key === "image_url") upload?.set(null);
        else if (key === "links") {
          onChange({ ...values, links: submissionLinks(original) });
          resetLinks(revision => revision + 1);
        }
        else set(key, original[key]);
      }}>已修改 · 恢复原值</button>}
      {problem?.key === key && <p role="alert" className="text-orange-300">{problem.message}</p>}
    </div>;
  }
  function field(key: string) {
    const f = fields.find(item => item.key === key)!;
    // A duplicated display name is the legacy fallback, not a second alias.
    const fallback = key === "name" && original?.name && original.name === original.name_zh && values.name === original.name;
    const value = fallback ? "" : values[key] || "";
    if (key === "genre") return wrap(key, <GenrePicker value={value} bandId={bandId} onChange={next => set(key, next)} />);
    if (key === "contact_info") return wrap(key, <ContactFields value={value} original={original?.[key]} onChange={next => set(key, next)} />);
    if (f.link) {
      const link = <LinkField field={{ ...f, link: f.link }} value={value}
        onChange={next => set(key, next)} keepImage={Boolean(original)} original={original?.[key]} />;
      if (key === "image_url") {
        if (upload) return wrap(key, <Cover file={upload.file} onFile={upload.set} original={original?.image_url} url={value} link={link}/>);
        if (reviewCover) return wrap(key, <div className="space-y-3">
          {reviewCover.preview}
          {!reviewCover.useUpload && <>
            {link}
            <LinkedCover value={value} original={original?.image_url} />
          </>}
        </div>);
      }
      return wrap(key, link);
    }
    const props = {
      value, className: control, required: f.required && original?.[key] !== value,
      maxLength: f.max, placeholder: fallback ? "沿用地图显示名称" : placeholders[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(key, e.target.value),
    };
    return wrap(key, <label className="block">{key === "intro" && band ? "乐队介绍" : f.label}
      {!f.required && <span className="text-xs text-white/50">（选填）</span>}
      {f.multiline || key === "address" ? <>
        <span className="float-right text-xs tabular-nums text-white/45">{value.length} / {f.max}</span>
        <textarea {...props} rows={key === "address" ? 2 : 5}/>
      </> : <input {...props} inputMode={key === "capacity" ? "numeric" : undefined} />}
    </label>);
  }
  const pair = (a: string, b: string) => <div className="grid gap-4 sm:grid-cols-2">{field(a)}{field(b)}</div>;
  return <>
    <RecordEditSection id="entry-basics" title="基础资料">
      {band ? pair("name_zh","name") : pair("name","name_zh")}
      {wrap("region", <div className="grid gap-4 sm:grid-cols-2">
    <label>省份
      <select required={!keepRegion} className={control} value={values.province_id || ""} onChange={e => onChange({ ...values, province_id: e.target.value, city_id: "" })}>
        <option value="">请选择</option>
        {keepRegion && values.province_id && !province && <option value={values.province_id}>{values.province_id}</option>}
        {regions.map(item => <option key={item.en} value={item.en}>{item.zh}</option>)}
      </select>
    </label>
    <label>城市
      <select required={!keepRegion} className={control} disabled={!province && !keepRegion} value={values.city_id || ""} onChange={e => set("city_id", e.target.value)}>
        <option value="">请选择</option>
        {keepRegion && values.city_id && !province?.cities.some(item => item.en === values.city_id) && <option disabled={!province && !keepRegion} value={values.city_id}>{values.city_id}</option>}
        {province?.cities.map(item => <option key={item.en} value={item.en}>{item.zh}</option>)}
      </select>
    </label>
      </div>)}
      {band && field("genre")}
    </RecordEditSection>
    {!band && <RecordEditSection id="entry-details" title="详细信息">
      {kind === "spot" && field("type")}
      {field("address")}
      {kind === "venue" ? pair("capacity","ticket_url") : kind === "spot" ? pair("business_hours","social_url") : <>{field("equipment")}{field("price_info")}</>}
    </RecordEditSection>}
    <RecordEditSection id="entry-profile" title={band ? "介绍与封面" : "介绍"}>
      {field("intro")}
      {band && field("image_url")}
    </RecordEditSection>
    {band ? <RecordEditSection id="entry-links" title="乐队主页与链接">
      {wrap("links", <MusicLinksEditor key={linksRevision} isBand links={submissionLinks(values)}
        onChange={links => onChange({ ...values, links })} />)}
    </RecordEditSection>
      : <RecordEditSection id="entry-image" title="展示图片">{field("image_url")}</RecordEditSection>}
    <RecordEditSection id="entry-contact" title="公开联系方式">{field("contact_info")}</RecordEditSection>
  </>;
}

type ExistingEntry = { id: number; name_zh: string; name: string; city_zh: string } & Record<string, unknown>;

function CorrectionSearch({ entries, selected, loading, choose }: {
  entries: ExistingEntry[]; selected?: ExistingEntry; loading: boolean; choose: (id: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const matches = useMemo(() => {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (!terms.length) return entries;
    return entries.filter(entry => {
      const text = [entry.name_zh, entry.name, entry.city_zh].join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    });
  }, [entries, query]);

  function close() {
    setOpen(false);
    setActive(-1);
    if (selected) setQuery("");
  }

  function select(entry: ExistingEntry) {
    if (selected?.id !== entry.id) choose(entry.id);
    setQuery("");
    input.current?.blur();
  }

  useEffect(() => {
    if (open && list.current) {
      if (active < 0) list.current.scrollTop = 0;
      else list.current.children[active]?.scrollIntoView({ block: "nearest" });
    }
  }, [open, active, matches]);

  // A software keyboard can obscure the options even when the input is visible.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!open || !viewport) return;
    const reveal = () => {
      const bottom = input.current?.getBoundingClientRect().bottom;
      if (!bottom) return;
      const overflow = bottom + Math.min(160, viewport.height / 3) - viewport.offsetTop - viewport.height;
      if (overflow > 0) window.scrollBy(0, overflow);
    };
    reveal();
    viewport.addEventListener("resize", reveal);
    return () => viewport.removeEventListener("resize", reveal);
  }, [open]);

  return <div className="relative">
    <label htmlFor="entry-search">搜索已收录条目</label>
    <div className="relative mt-1.5">
      <Search aria-hidden size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/50" />
      <input id="entry-search" ref={input} role="combobox" autoComplete="off" autoCapitalize="none" spellCheck={false}
        aria-autocomplete="list" aria-expanded={open} aria-controls={open ? "entry-options" : undefined}
        aria-activedescendant={open && active >= 0 ? "entry-" + active : undefined}
        placeholder="输入名称或城市" enterKeyHint="search"
        className={control + " min-h-11 pl-10! pr-11! text-base"}
        value={!open && selected ? [selected.name_zh || selected.name, selected.city_zh].filter(Boolean).join(" · ") : query}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={close}
        onChange={event => { setQuery(event.target.value); setOpen(true); setActive(-1); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter") {
            event.preventDefault();
            if (active >= 0 && matches[active]) select(matches[active]);
            else if (query.trim() && matches.length === 1) select(matches[0]);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            if (!matches.length) return;
            const last = matches.length - 1;
            setActive(event.key === "ArrowDown" ? Math.min(active + 1, last) : active <= 0 ? last : active - 1);
          }
        }} />
      {open && query && <button type="button" tabIndex={-1} aria-label="清空搜索"
        className="absolute inset-y-0 right-0 grid w-11 place-items-center text-white/60 hover:text-white"
        onMouseDown={event => event.preventDefault()} onClick={() => { setQuery(""); setActive(-1); input.current?.focus(); }}>
        <X size={17} />
      </button>}
    </div>
    {open && <div className="absolute inset-x-0 top-full z-20 mt-2 overflow-hidden rounded-xl border border-white/15 bg-[#241c18] shadow-2xl">
      <ul id="entry-options" role="listbox" aria-label="搜索结果"
        ref={list} className="max-h-[min(32dvh,18rem)] overflow-y-auto overscroll-contain divide-y divide-white/10"
        onMouseDown={event => event.preventDefault()}>
        {matches.map((entry, index) => (
          <li key={entry.id} id={"entry-" + index} role="option" aria-selected={active === index}
            className="flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-white/5 aria-selected:bg-orange-400/15"
            onClick={() => select(entry)}>
            <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">
              {entry.name_zh || entry.name}
              {entry.name && entry.name_zh && entry.name !== entry.name_zh &&
                <span className="block text-sm font-normal text-white/60">{entry.name}</span>}
            </span>
            <span className="max-w-[35%] text-sm text-white/65">{entry.city_zh}</span>
            <ChevronRight aria-hidden size={16} className="shrink-0 text-orange-300" />
          </li>
        ))}
      </ul>
      {!matches.length && <p role="status" className="p-4 text-sm text-white/70">
        {loading ? "正在加载…" : "没有找到条目，试试其他名称或城市。"}
      </p>}
    </div>}
  </div>;
}

type StatusRow = {id:number; kind: SubmissionKind; status:"approved"|"pending"|"rejected"; created_at:string;note?:string};
function SubmissionTracking({initial=""}:{initial?:string}) {
  const {appToken}=useSession();
  const [code,set]=useState(initial),[row,show]=useState<StatusRow>(),[error,fail]=useState(""),[cursor,change]=useState(0);
  const list=useResource<{items:StatusRow[];next?:number}>(appToken?"/api/map-submissions/mine?before="+cursor:null,appToken);
  function render(r:StatusRow){return <p key={r.id} className="border-b border-white/10 py-3 text-sm">#{r.id} · {submissionLabels[r.kind]} · {r.created_at.slice(0,10)} · {{approved:"已通过",pending:"待审核",rejected:"已退回"}[r.status]} {r.note&&<span className="block text-orange-200">{r.note}</span>}</p>}
  return <details open={!!initial} className="mb-5 rounded-xl border border-white/10 p-4">
    <summary className="cursor-pointer text-sm">{appToken?"我的提交":"查询提交进度"}</summary>
    {list.value?.items.map(render)}{list.error}
    {appToken&&<div className="flex gap-4 py-3 text-sm">
      <button onClick={()=>{change(0);list.retry()}}>刷新</button>
      {list.value?.next&&<button onClick={()=>change(list.value!.next!)}>更早的记录</button>}
    </div>}
    <form className="flex items-end gap-2" onSubmit={async e=>{
      e.preventDefault();fail("");show(undefined);
      try{show(await jsonRequest<StatusRow>("/api/map-submissions/status",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({receipt:code})}))}
      catch(e){fail((e as Error).message)}
    }}>
      <input className={control+" flex-1"} value={code} onChange={e=>{set(e.target.value);show(undefined)}} aria-label="游客查询码" placeholder="输入游客查询码"/>
      <button className={action} disabled={!code.trim()}>查询</button>
    </form>
    {row&&render(row)}{error}
  </details>
}
export default function MapSubmissionPage({ isCorrection = false }: { isCorrection?: boolean }) {
  const { regions, regionError, retryRegions } = useRegions();
  const [params] = useSearchParams();
  const requestedKind = isCorrection ? params.get("kind") : null;
  const initialId = useRef(isSubmissionKind(requestedKind) ? Number(params.get("id")) : 0);
  const [kind, setKind] = useState<SubmissionKind>(isSubmissionKind(requestedKind) ? requestedKind : "band");
  const [draft, setValues] = useState<SubmissionFields>({});
  const directory = useResource<ExistingEntry[]>(isCorrection ? `/api/${endpoints[kind]}` : null);
  const entries = Array.isArray(directory.value) ? directory.value : [];
  const entriesError = isCorrection && !directory.loading && !Array.isArray(directory.value);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [snapshot, setOriginal] = useState<SubmissionFields | null>(null);
  // Fetch extra links for just the selected band. The directory and other
  // categories stay lightweight. Never let a late result overwrite an edit.
  const needsHub = isCorrection && kind === "band" && targetId != null;
  const hub = useResource<BandPageData>(needsHub ? `/api/band-hubs/${targetId}` : null);
  const hubReady = !needsHub || (hub.value?.band?.id === targetId && Array.isArray(hub.value?.links));
  const original = useMemo(() => needsHub && hubReady && snapshot
    ? { ...snapshot, links: submissionLinks(snapshot, hub.value!.links) } : snapshot,
    [snapshot, needsHub, hubReady, hub.value]);
  const values = original?.links && !draft.links ? { ...draft, links: original.links } : draft;
  const [image, setImage] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const {appToken}=useSession();
  const [receipt, setReceipt] = useState<{id:number;receipt?:string} | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const selectedTarget = useMemo(() => entries.find(entry => entry.id === targetId), [entries, targetId]);

  const [problem, setProblem] = useState<{key: string; message: string}>();
  const changes = changedMapKeys(kind, values, original || {}, !!image);
  const dirty = !receipt && (changes.length > 0 || Boolean(values.submission_note?.trim()));
  const discard = () => !dirty || window.confirm("切换后会丢失未提交的修改，确定继续吗？");
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function edit(next: SubmissionFields) {
    setProblem(undefined);
    setError("");
    setValues(next);
  }
  function replaceImage(file: File | null) {
    setImage(file);
    edit({ ...values, image_url: "" });
  }

  function resetForm() {
    chooseTarget(0);
    setReceipt(null);
  }

  function chooseTarget(id: number) {
    setProblem(undefined);
    setImage(null);
    setError("");
    const entry = entries.find(item => item.id === id);
    setTargetId(entry?.id ?? null);
    const snapshot = entry ? mapEntrySnapshot(kind, entry) : null;
    setOriginal(snapshot);
    setValues(snapshot ? { ...snapshot, image_url: "" } : {});
  }

  // Use the form's normal snapshot logic once. A later edit or category
  // change must never be overwritten when a slow directory request resolves.
  useEffect(() => {
    if (!initialId.current || !directory.value || kind !== requestedKind) return;
    const id = initialId.current;
    initialId.current = 0;
    if (entries.some(entry => entry.id === id)) chooseTarget(id);
    else setError("没有找到原条目，请重新选择。");
  }, [directory.value, kind, requestedKind]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending.current || !hubReady || (isCorrection && !targetId)) return;
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setError("");
    let processingImage = false;
    try {
      const normalized = validateSubmission(kind, values, regions, original);
      if (original && !changedMapKeys(kind, normalized, original, !!image).length) throw new Error("请至少修改一项资料后再提交。");
      const form = new FormData();
      form.append("submission", JSON.stringify({ kind, values, targetId, original }));
      if (image) {
        processingImage = true;
        const compressed = await compressImageForUpload(image);
        if (!["image/jpeg", "image/png", "image/webp"].includes(compressed.type)) {
          throw new Error("请上传 JPG、PNG 或 WebP 图片。");
        }
        form.append("image", compressed);
        processingImage = false;
      }
      if (controller.signal.aborted) return;
      const result = await jsonRequest<{ id: number;receipt?:string }>("/api/map-submissions", { method: "POST", headers:appToken?{Authorization:"Bearer "+appToken}:undefined, body: form, signal: controller.signal });
      if (!Number.isSafeInteger(result.id)) throw new Error("没有收到提交编号，请先核对提交状态。");
      if (!controller.signal.aborted) setReceipt(result);
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = (err as Error).message;
      const key = processingImage ? "image_url" : message.startsWith("平台链接") ? "links" : fieldsFor(kind).find(f => message.includes(f.label))?.key
        || (/省份|城市/.test(message) ? "region" : /邮箱|微信|电话|联系方式/.test(message) ? "contact_info" : "");
      if (!key) setError(message);
      else {
        setProblem({key, message});
        const el = document.querySelector<HTMLElement>(`[data-field="${key}"]`);
        el?.scrollIntoView({block: "center"});
        el?.querySelector<HTMLElement>("input,textarea,select,.gp-open")?.focus({preventScroll:true});
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  if (receipt != null) return <main className={layout}><section className={panel}>
    <h1 className="text-2xl font-semibold">资料已提交</h1>
    <p className="my-4 text-white/70">编号 #{receipt.id}。当前状态为待审核。通过后，资料会更新到地图。</p>
    {receipt.receipt && <p className="mb-4 text-sm">请保存私密查询码，凭此码可查看审核进度和退回原因。<code className="block select-all break-all text-orange-200">{receipt.receipt}</code></p>}
    <SubmissionTracking initial={receipt.receipt}/>
    <button className={action} onClick={resetForm}>继续提交</button>
  </section></main>;

  const showFields = !isCorrection || (selectedTarget != null && hubReady);

  return <main className={layout}>
    <Link to="/" onClick={e => { if (!discard()) e.preventDefault(); }} className="text-sm text-white/65 hover:text-white">← 返回地图</Link>
    <h1 className="my-4 text-3xl font-semibold">{isCorrection ? "地图勘误" : "地图报名"}</h1>
    <p className="mb-2 text-sm leading-6 text-white/70">{isCorrection ? "搜索并选中要修改的条目。审核通过后，地图上的资料才会更新。" : "提交尚未收录的乐队、场地、排练房或城市角落。管理员核对后会决定是否收录。"} </p>
    <Link to={isCorrection ? "/submit" : "/corrections"} onClick={e => { if (!discard()) e.preventDefault(); }} className="mb-6 inline-block text-sm text-orange-300 underline">
      {isCorrection ? "想新增一个条目？去地图报名" : "资料已收录？去提交勘误"}
    </Link>
    <SubmissionTracking/>
    <form className="text-sm text-white/80" onSubmit={submit}>
      <fieldset disabled={saving} className="min-w-0 space-y-5">
        <div className={panel + (isCorrection ? " grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]" : "")}>
          <label>类别<select className={control} value={kind} onChange={e => {
            if (!isSubmissionKind(e.target.value) || !discard()) return;
            initialId.current = 0;
            setKind(e.target.value);
            resetForm();
          }}>{Object.entries(submissionLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {isCorrection && <div className="space-y-3">
          {!entriesError && <CorrectionSearch key={kind} entries={entries} selected={selectedTarget}
            loading={directory.loading} choose={id => { if (discard()) chooseTarget(id); }} />}
          {entriesError && <p role="alert" className="text-orange-300">无法读取条目。<button type="button" className="underline" onClick={directory.retry}>重试</button></p>}
        </div>}
        </div>
        {!hubReady && (hub.loading ? <p role="status">正在读取乐队主页链接…</p> :
          <p role="alert" className="text-orange-300">无法读取乐队主页链接。
            <button type="button" className="underline" onClick={hub.retry}>重试</button>
          </p>)}
        {showFields && <>
          <Fields bandId={targetId} key={`${kind}:${targetId ?? "new"}`} kind={kind} values={values} regions={regions} onChange={edit} original={original} problem={problem} upload={{file: image, set: replaceImage}} />
          <RecordEditSection id="entry-review" title="提交审核">
          <label className="block">{isCorrection ? "修改说明或依据" : "给审核员的补充说明"}（选填）
            <span className="float-right text-xs text-white/45">{values.submission_note?.length || 0} / 500</span>
            <textarea className={control} rows={3} maxLength={500} value={values.submission_note || ""}
              placeholder={isCorrection ? "例如：场地已搬迁，最新地址见官方公告。" : "例如：这是乐队的官方主页，简介已获授权。"}
              onChange={e => setValues({ ...values, submission_note: e.target.value })} />
            <span className="mt-1 block text-sm text-white/55">仅管理员在审核时可见。</span>
          </label>
          {original && changes.length > 0 && <details className="rounded-lg bg-black/30 p-3">
            <summary className="cursor-pointer text-orange-300">查看修改对比（{changes.length} 项）</summary>
            {changes.map(key => {
              if (key === "links") {
                const diff = linkComparison(original, values);
                return <div key={key} className="mt-3 space-y-1 border-t border-white/10 pt-3 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <strong>{diff.label}</strong>
                  {diff.previous && <p className="text-white/60">原来 · {diff.previous}</p>}
                  {diff.next && <p className="text-orange-200">{diff.previous ? "现在" : "新增"} · {diff.next}</p>}
                  {!diff.next && <p className="text-orange-200">移除以上链接</p>}
                </div>;
              }
              const label = fieldsFor(kind).find(f => f.key === key)?.label || (key === "province_id" ? "省份" : "城市");
              function display(row: SubmissionFields) {
                const area = regions.find(r => r.en === row.province_id);
                if (key === "province_id") return area?.zh;
                if (key === "city_id") return area?.cities.find(c => c.en === row.city_id)?.zh;
                if (key === "image_url" && row === values && image) return image.name;
                if (key === "name" && !row.name) return row.name_zh;
                if (key === "contact_info" && row[key]) {
                  const contact = parseMapContact(row[key]);
                  if (contact.method) return contactMethods[contact.method].label + " · " + contact.value;
                }
                return row[key];
              }
              return <div key={key} className="mt-3 space-y-1 border-t border-white/10 pt-3 [overflow-wrap:anywhere]">
                <strong>{label}</strong><p className="whitespace-pre-wrap text-white/55">原来 · {display(original) || "未填写"}</p>
                <p className="whitespace-pre-wrap text-orange-200">现在 · {display(values) || "清空"}</p>
              </div>;
            })}
          </details>}
          </RecordEditSection>
        </>}
        {(error || regionError) && <p role="alert" className="text-orange-300">{error || regionError}
          {regionError && <button type="button" className="ml-2 underline" onClick={retryRegions}>重新加载省市</button>}
        </p>}
        {showFields && <div className="flex items-center justify-between gap-3">
          <span aria-live="polite" className="text-white/60">{isCorrection ? `已修改 ${changes.length} 项` : "审核通过后在地图上展示"}</span>
          <button className={action + " min-h-11 shrink-0 px-6"} disabled={!regions.length || saving || (isCorrection && !changes.length)}>{saving ? "正在处理并提交…" : "提交审核"}</button>
        </div>}
      </fieldset>
    </form>
  </main>;
}

type Status = "pending" | "approved" | "rejected";
type Submission = {
  id: number; kind: SubmissionKind; status: Status; payload: SubmissionFields;
  target_id: number | null; published_id: number | null; has_image: number;
  created_at: string; review_note: string | null; original_payload: ExistingEntry | null;
};
const statuses: Record<Status, string> = { pending: "待审核", approved: "已通过", rejected: "已驳回" };

function ReviewCard({ item, token, regions, onReviewed, busy, setBusy }: {
  busy: boolean; setBusy: (next: boolean) => void;
  item: Submission; token: string; regions: Region[]; onReviewed: (id: number, decision: "approve" | "reject") => void;
}) {
  const [values, setValues] = useState<SubmissionFields>(item.payload);
  const reviewing = useRef(false);
  const [error, setError] = useState("");
  const [includeImage, setIncludeImage] = useState(true);
  const [isRejecting, setIsRejecting] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [reason, setReason] = useState("");

  const useUpload = item.has_image > 0 && includeImage;
  const preview = item.has_image > 0 && <div className="space-y-2">
    <SubmittedCover id={item.id} token={token} />
    {item.status === "pending" && <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" checked={includeImage} className="size-4 accent-orange-500"
        onChange={event => setIncludeImage(event.target.checked)} />
      使用提交的图片
    </label>}
  </div>;

  async function review(decision: "approve" | "reject") {
    if (reviewing.current || busy) return;
    reviewing.current = true;
    setBusy(true);
    setError("");
    try {
      await jsonRequest(`/api/admin/map-submissions/${item.id}/review`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ decision, values: useUpload ? { ...values, image_url: "" } : values, reason, includeImage }),
      });
      onReviewed(item.id, decision);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      reviewing.current = false;
      setBusy(false);
    }
  }

  const original = item.original_payload;
  const reviewFields = fieldsFor(item.kind).filter(field => field.key !== "netease_url" && field.key !== "xiaohongshu_url");
  const changes = original ? reviewFields.flatMap(field => {
    const previous = String(original[field.key] ?? "");
    const next = values[field.key] || "";
    if (field.key === "image_url") {
      if (item.has_image && includeImage && item.status === "pending") {
        return [{ label: "图片", previous, next: "使用提交图片" }];
      }
      if (!next) return [];
    }
    return previous === next ? [] : [{ label: field.label, previous, next }];
  }) : [];
  if (original && item.kind === "band" && !sameSubmissionLinks(submissionLinks(original), submissionLinks(values))) {
    changes.push(linkComparison(original, values));
  }
  if (original && (values.province_id !== original.province_id || values.city_id !== original.city_id)) {
    const province = regions.find(region => region.en === values.province_id);
    const city = province?.cities.find(entry => entry.en === values.city_id);
    changes.unshift({
      label: "地区",
      previous: [original.province_zh, original.city_zh].filter(Boolean).join(" / "),
      next: [province?.zh, city?.zh].filter(Boolean).join(" / "),
    });
  }
  return <article className="min-w-0 overflow-hidden rounded-xl border border-white/10 bg-[#17110f]">
    <header className="border-b border-white/10 px-5 py-4 sm:px-6">
      <p className="mb-1 text-xs text-orange-300">{item.target_id == null ? "新增" : "勘误"}{submissionLabels[item.kind]} · #{item.id}</p>
      <h2 className="break-words text-xl font-semibold">{item.payload.name_zh}</h2>
      <p className="mt-1.5 text-sm text-white/55">
        {item.payload.city_zh} · {formatSubmittedAt(item.created_at)}{item.published_id ? ` · 地图条目 #${item.published_id}` : ""}
      </p>
    </header>
    <div className="p-5 sm:p-6">
    {changes.length > 0 && <section className="mb-5 rounded-lg border border-white/10 p-3">
      <h2 className="mb-2 text-sm font-semibold">修改对比</h2>
      <dl className="space-y-3 text-sm">
        {changes.map(change => <div key={change.label} className="grid gap-1 sm:grid-cols-[8rem_1fr_1fr]">
          <dt>{change.label}</dt>
          <dd className="whitespace-pre-wrap break-all text-white/60">原值：{change.previous || "未填写"}</dd>
          <dd className="whitespace-pre-wrap break-all text-emerald-300">拟上线：{change.next || (change.label === "平台链接" ? "移除所列链接" : "清空")}</dd>
        </div>)}
      </dl>
    </section>}
    {item.review_note && <p className="mb-4 whitespace-pre-wrap break-words text-sm text-orange-300">驳回原因：{item.review_note}</p>}
    {item.payload.submission_note && <p className="mb-4 whitespace-pre-wrap break-words text-sm text-white/75">提交说明：{item.payload.submission_note}</p>}
    {item.status !== "pending" && <div className="mb-4 space-y-3">
      {preview}
      {!item.has_image && <LinkedCover value={values.image_url || ""} original={String(original?.image_url ?? "")} />}
    </div>}
    {item.status !== "pending" ? <dl className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
      {item.kind === "band" && submissionLinks(values).length > 0 && <div className="sm:col-span-2">
        <dt className="text-xs text-white/55">平台链接</dt>
        <dd className="mt-1 whitespace-pre-wrap break-all text-sm">{describeLinks(submissionLinks(values))}</dd>
      </div>}
      {reviewFields.filter(field => values[field.key]).map(field => {
        const value = values[field.key];
        const contact = field.key === "contact_info" ? parseMapContact(value) : null;
        const display = contact?.method ? `${contactMethods[contact.method].label} · ${contact.value}` : value;
        return <div key={field.key} className={field.multiline ? "sm:col-span-2" : undefined}>
          <dt className="text-xs text-white/55">{field.label}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-words text-sm">{display}</dd>
        </div>;
      })}
    </dl> : <form onSubmit={event => {
      event.preventDefault();
      if (!isRejecting && !busy) setIsConfirming(true);
    }}>
      <fieldset disabled={busy || isConfirming || item.status !== "pending"} className="min-w-0 space-y-4">
        <Fields bandId={item.target_id} kind={item.kind} values={values} regions={regions} onChange={setValues}
          reviewCover={{ preview, useUpload }} original={original && mapEntrySnapshot(item.kind, original)} />
        <div className="flex items-center gap-4 border-t border-white/10 pt-4">
          <button className={action} disabled={!regions.length || isRejecting}>通过并上线</button>
          <button type="button" className="px-3 py-2 text-white/75 hover:text-white" onClick={() => setIsRejecting(value => !value)}>
            {isRejecting ? "取消驳回" : "驳回"}
          </button>
        </div>
      </fieldset>
    </form>}
    {item.status === "pending" && isConfirming && <section className="mt-4 space-y-3 rounded-md border border-orange-400/25 p-4" aria-label="确认上线">
      <p>通过后，当前资料会立即更新到地图。</p>
      <div className="flex gap-3">
        <button type="button" className={action} disabled={busy} onClick={() => void review("approve")}>确认上线</button>
        <button type="button" className="px-3 py-2 text-white/75" disabled={busy} onClick={() => setIsConfirming(false)}>返回编辑</button>
      </div>
    </section>}
    {item.status === "pending" && isRejecting && <form className="mt-4 space-y-3 rounded-md border border-orange-400/25 p-4"
      onSubmit={event => { event.preventDefault(); void review("reject"); }}>
      <label className="block">驳回原因
        <textarea disabled={busy} className={control} value={reason} onChange={event => setReason(event.target.value)} maxLength={500} rows={3} required />
      </label>
      <button className={action} disabled={busy || !reason.trim()}>确认驳回</button>
    </form>}
    {error && <p role="alert" className="mt-3 text-orange-300">{error}</p>}
    </div>
  </article>;
}

const submissionDateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

function formatSubmittedAt(value: string) {
  const date = new Date(value.replace(" ", "T") + "Z");
  return Number.isNaN(date.getTime()) ? value : submissionDateFormat.format(date);
}

export function MapSubmissionReviewPanel() {
  const token = localStorage.getItem("adminToken") || "";
  const { regions, regionError, retryRegions } = useRegions();
  const [status, setStatus] = useState<Status>("pending");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const detail = useRef<HTMLDivElement>(null);
  const [before, setBefore] = useState<number | null>(null);
  const [data, setData] = useState<{ items: Submission[]; next: number | null } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    jsonRequest<{ items: Submission[]; next: number | null }>(
      `/api/admin/map-submissions?status=${status}${before ? `&before=${before}` : ""}`,
      { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal },
    ).then(result => {
      if (!Array.isArray(result.items)) throw new Error("无法读取审核记录，请重试。");
      if (!controller.signal.aborted) setData(result);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [status, before, token, refreshKey]);

  const items = data?.items ?? [];
  const selected = items.find(item => item.id === selectedId) ?? items[0];

  function loadQueue(nextStatus: Status, cursor: number | null) {
    setStatus(nextStatus);
    setBefore(cursor);
    setSelectedId(null);
    setError("");
    setData(null);
    setNotice("");
    setRefreshKey(key => key + 1);
  }

  if (!token) return <Navigate to="/login" replace />;
  return <section aria-label="地图资料审核">
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-xl font-semibold">地图资料审核</h2>
        <p className="mt-2 text-sm text-white/55">处理新增报名和已有条目的勘误。</p>
      </div>
      <button type="button" className="inline-flex items-center gap-2 rounded-md border border-white/15 px-3 py-2 text-sm text-white/75 hover:bg-white/5"
        disabled={busy} onClick={() => loadQueue(status, before)}><RefreshCw size={15} aria-hidden />刷新队列</button>
    </header>
    {(error || regionError) && <p role="alert" className="mb-4 text-orange-300">{error || regionError}
      {regionError && <button type="button" className="ml-2 underline" onClick={retryRegions}>重新加载省市</button>}
    </p>}
    {notice && <p role="status" className="mb-4 rounded-md border border-emerald-400/20 bg-emerald-400/5 px-4 py-2 text-sm text-emerald-300">{notice}</p>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(18rem,23rem)_minmax(0,1fr)]">
      <fieldset disabled={busy} aria-label="审核队列" className="min-w-0 overflow-hidden rounded-xl border border-white/10 bg-[#17110f] lg:sticky lg:top-20">
        <div className="flex flex-wrap gap-1 border-b border-white/10 px-3 pt-2">
          {(Object.keys(statuses) as Status[]).map(key => <button key={key} type="button" aria-pressed={key === status}
            className={`border-b-2 px-3 py-2.5 text-sm ${key === status ? "border-orange-500 font-semibold text-orange-300" : "border-transparent text-white/65 hover:text-white"}`}
            onClick={() => { if (status !== key || before) loadQueue(key, null); }}>
            {statuses[key]}
          </button>)}
        </div>
        <div className="flex justify-between gap-3 border-b border-white/10 px-4 py-2 text-xs text-white/55">
          <span>条目 / 地区</span><span>提交时间</span>
        </div>
        {!data && !error && <p className="p-4 text-sm text-white/65">正在加载审核记录…</p>}
        {data?.items.length === 0 && <div className="flex flex-col items-center gap-2 px-4 py-10 text-sm text-white/60">
          <Inbox size={24} aria-hidden />暂无{statuses[status]}记录
        </div>}
        <ul className="max-h-[55vh] divide-y divide-white/10 overflow-y-auto">
          {items.map(item => {
            const active = selected?.id === item.id;
            return <li key={item.id}>
              <button type="button" aria-pressed={active}
                className={`flex w-full items-start justify-between gap-3 border-l-2 px-3 py-3 text-left hover:bg-white/5 ${active ? "border-orange-500 bg-orange-500/10" : "border-transparent"}`}
                onClick={() => {
                  setSelectedId(item.id);
                  if (window.matchMedia("(max-width: 1023px)").matches) detail.current?.scrollIntoView({ block: "start" });
                }}>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold [overflow-wrap:anywhere]" title={item.payload.name_zh}>{item.payload.name_zh}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-white/60">
                    <span className="text-orange-300">{item.target_id == null ? "新增" : "勘误"}{submissionLabels[item.kind]}</span>
                    <span>{item.payload.city_zh}</span>
                    <span>#{item.id}</span>
                    {Boolean(item.has_image) && <span title="附图片"><ImageIcon size={13} aria-label="附图片" /></span>}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 pt-0.5 text-xs tabular-nums text-white/55">
                  {formatSubmittedAt(item.created_at)}
                  <ChevronRight size={14} aria-hidden className={active ? "text-orange-300" : ""} />
                </span>
              </button>
            </li>;
          })}
        </ul>
        {(before != null || data?.next != null) && <div className="flex justify-between gap-3 border-t border-white/10 p-3 text-sm text-orange-300">
          {before != null && <button type="button" onClick={() => loadQueue(status, null)}>返回第一页</button>}
          {data?.next != null && <button type="button" className="ml-auto" onClick={() => loadQueue(status, data.next)}>下一页</button>}
        </div>}
      </fieldset>
      <div ref={detail} className="min-w-0 scroll-mt-24">
        {selected && <ReviewCard key={selected.id} item={selected} token={token} regions={regions} busy={busy} setBusy={setBusy}
          onReviewed={(id, decision) => {
            setNotice(decision === "approve" ? `#${id} 已通过，地图已更新。` : `#${id} 已驳回。`);
            setData(current => current && ({ ...current, items: current.items.filter(row => row.id !== id) }));
          }} />}
      </div>
    </div>
  </section>;
}
