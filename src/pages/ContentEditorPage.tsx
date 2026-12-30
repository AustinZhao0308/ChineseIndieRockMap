import { localDraft } from "../lib/localDraft";
import { useSession } from "../hooks/useSession";
import { useResource } from "../hooks/useResource";
import { ChangeEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, ChevronDown, Eye, ImagePlus, LibraryBig, LoaderCircle, Save, Send, Settings2, Upload, X } from "lucide-react";
import ImageAssetPicker from "../components/ImageAssetPicker";
import RichTextEditor, { RichTextEditorHandle } from "../components/RichTextEditor";
import { ContentType, EventOption, Post, PostDraft, composerContentTypes, contentTypeMeta, dateTimeInputValue, emptyDraft, serializeDraft, tokenHeaders } from "../lib/content";
import { compressImageForUpload } from "../lib/imageCompression";

const validType = (value: string | null): value is ContentType => value === "event" || value === "article" || value === "note";
const toISODate = (value: string) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
type LocalDraft = { draft: PostDraft; tagsInput: string };

export default function ContentEditorPage({studio=false}:{studio?:boolean}) {
  const { user, adminToken: staff, appToken } = useSession();
  const adminToken = studio ? appToken : staff;
  const tokenKey = studio ? "catbeerUserToken" : "adminToken";
  const library = studio ? "/studio" : "/admin/posts";
  const api = studio ? "/api/studio/posts" : "/api/admin/posts";
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const requestedType: ContentType = !studio && validType(searchParams.get("type")) ? searchParams.get("type") as ContentType : "article";
  const initialType: ContentType = requestedType === "event" ? "article" : requestedType;
  const copyID = studio ? null : searchParams.get("copy");
  const [draft, setDraft] = useState<PostDraft>(() => emptyDraft(initialType));
  const claims = useResource<{bound:{kind:string;id:number;name:string;managed:number}[]}>(studio ? "/api/account/claims":null,appToken);
  const options=claims.value?.bound.filter(i=>i.managed) || [];
  const [tagsInput, setTagsInput] = useState("");
  const { value: events = [] } = useResource<EventOption[]>("/api/featured_events");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedState, setSavedState] = useState<"idle" | "local" | "saved">("idle");
  const [error, setError] = useState("");
  const [isAssetPickerOpen, setIsAssetPickerOpen] = useState(false);
  const [imageTarget, setImageTarget] = useState<"cover" | "body">("cover");
  const previewDialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<PostDraft | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const bodyUploadRef = useRef<HTMLInputElement>(null);
  const bodyEditorRef = useRef<RichTextEditorHandle>(null);
  const isNew = !id;
  const target = id ? "edit:" + id : copyID ? "copy:" + copyID : "new:" + requestedType;
  const localDraftKey = `catbeer-content-composer:${studio ? "author-"+user?.id : user?.accountId ?? user?.username}:${target}`;
  const [recovery, setRecovery] = useState<(LocalDraft & { legacy?: string }) | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const legacyKey = "catbeer-content-composer:" + requestedType;
  const cache = useRef<ReturnType<typeof localDraft> | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const pendingSave = useRef<LocalDraft | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const source = id || copyID;
    const load = async () => {
      if (source) {
        try {
          const response = await fetch(`${api}/${source}`, { signal, headers: tokenHeaders(adminToken, tokenKey) });
          const data = await response.json();
          if (!response.ok || !data.post) throw new Error(data.error || "无法加载内容");
          if (signal.aborted) return;
          const post = data.post as Post;
          if (studio && !["draft","returned"].includes((post as any).state)) { navigate(library,{replace:true}); return; }
          if (id) setSavedState("saved");
          setDraft(id ? post : { ...post, status: "draft", publishedAt: null, slug: "" });
          setTagsInput(post.tags.join(", "));
        } catch (cause) {
          if (!signal.aborted) {
            setLoadFailed(true);
            setError(cause instanceof Error ? cause.message : "加载失败");
          }
          return;
        }
      }
      // Only new, unscoped drafts were automatically restored by older versions.
      try {
        cache.current = localDraft(localDraftKey, localStorage, sessionStorage);
        const scoped = cache.current.read();
        const stored = scoped ?? (!studio && !source ? localStorage.getItem(legacyKey) : null);
        if (stored) {
          const saved = JSON.parse(stored) as LocalDraft;
          if (saved?.draft && typeof saved.draft.body === "string" && typeof saved.draft.title === "string") {
            if (!scoped) setRecovery({ ...saved, legacy: stored });
            else if (source) setRecovery(saved);
            else {
              setDraft(saved.draft);
              setTagsInput(saved.tagsInput || "");
              setSavedState("local");
            }
          }
        }
      } catch {
        setError("无法读取本机草稿，原草稿已保留。");
      }
      setLoading(false);
    };
    void load();
    return () => controller.abort();
  }, [id, copyID, localDraftKey, legacyKey, adminToken]);

  useEffect(() => {
    if (!dirty || loading || recovery) return;
    pendingSave.current = { draft, tagsInput };
    const timer = window.setTimeout(() => {
      if (!pendingSave.current) return;
      try {
        if (!cache.current) throw new Error();
        const result = cache.current.write(JSON.stringify(pendingSave.current));
        pendingSave.current = null;
        if (result === "tab") setError("另一页也在编辑。此处的修改只暂存在当前标签页，请在关闭前保存。");
        else setSavedState("local");
      } catch { setError("本机空间不足或不可用，请手动保存草稿。"); }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [draft, tagsInput, dirty, recovery, loading, localDraftKey]);

  useEffect(() => {
    const flush = () => {
      if (!pendingSave.current) return;
      try { cache.current?.write(JSON.stringify(pendingSave.current)); }
      catch { /* The editor already reports storage errors during normal editing. */ }
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [localDraftKey]);

  const markChanged = () => { setSavedState("idle"); setDirty(true); };
  const updateDraft = (patch: Partial<PostDraft>) => {
    markChanged();
    setDraft(current => ({ ...current, ...patch }));
  };

  const showPreview = async () => {
    if (previewing || saving || isUploadingImage) return;
    setPreviewing(true);
    setError("");
    try {
      const response = await fetch(api + "/preview", {
        method:"POST", headers:{"Content-Type":"application/json", ...tokenHeaders(adminToken, tokenKey)},
        body:JSON.stringify({body:draft.body})
      });
      const result = await response.json();
      if (!response.ok || typeof result.body !== "string") throw new Error(result.error || "预览失败");
      if (!mounted.current || localStorage.getItem(tokenKey) !== adminToken) return;
      setPreview({...draft,body:result.body});
      previewDialog.current?.showModal();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "暂时无法预览");
    } finally {
      setPreviewing(false);
    }
  };

  const validate = (nextDraft: PostDraft) => {
    if (nextDraft.status === "draft") return "";
    if (!nextDraft.title.trim()) return "请先填写标题。";
    if (!nextDraft.summary.trim()) return "请为信息流填写一段摘要。";
    return "";
  };

  const save = async (intent: "draft" | "publish") => {
    if (saving || isUploadingImage || loading || recovery) return;
    const nextStatus = intent === "publish" ? "published" : "draft";
    const nextDraft: PostDraft = {
      ...draft,
      status: nextStatus,
      tags: tagsInput.split(/[,，]/).map(tag => tag.trim()).filter(Boolean),
      publishedAt: nextStatus === "published" ? (draft.publishedAt || null) : draft.publishedAt
    };
    const validationError = validate(nextDraft);
    if (validationError) {
      setError(validationError);
      return;
    }

    setSaving(true);
    setError("");
    try {
      const response = await fetch(id ? `${api}/${id}` : api, {
        method: id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", ...tokenHeaders(adminToken, tokenKey) },
        body: JSON.stringify({ ...serializeDraft(nextDraft), identity: studio?nextDraft.identity:undefined, expectedUpdatedAt: id ? draft.updatedAt : undefined })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "保存失败");
      // The editor may have closed and flushed this exact draft while the save was pending.
      pendingSave.current = null;
      try { cache.current?.clearSaved(); } catch { /* Server save already succeeded. */ }
      if (!mounted.current || localStorage.getItem(tokenKey) !== adminToken) return;
      setDirty(false);
      setDraft({ ...nextDraft, liveStatus: nextStatus === "published" ? undefined : data.liveStatus, updatedAt: data.updatedAt ?? nextDraft.updatedAt, publishedAt: data.publishedAt ?? nextDraft.publishedAt });
      setSavedState("saved");
      setIsPublishing(false);
      if (studio && intent === "publish") navigate(library, {replace:true});
      else if (!id) {
        navigate(`${library}/${data.id}/edit`, { replace: true });
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const uploadImage = async (event: ChangeEvent<HTMLInputElement>, target: "cover" | "body") => {
    const file = event.target.files?.[0];
    if (!file || isUploadingImage || saving) return;
    setError("");
    setIsUploadingImage(true);
    try {
      const compressedFile = studio ? await compressImageForUpload(file, (target==="body"?250:200)*1024,(target==="body"?400:300)*1024,target==="body"?1920:1600) : await compressImageForUpload(file);
      const payload = new FormData();
      payload.append("image", compressedFile);
      if (!mounted.current || localStorage.getItem(tokenKey) !== adminToken) return;
      const response = await fetch(studio ? "/api/studio/image/"+target : "/api/upload", { method: "POST", headers: tokenHeaders(adminToken, tokenKey), body: payload });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "封面上传失败");
      if (!mounted.current || localStorage.getItem(tokenKey) !== adminToken) return;
      if (target === "cover") updateDraft({ coverImageURL: data.url });
      else bodyEditorRef.current?.insertImage(data.url);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "图片上传失败");
    } finally {
      event.target.value = "";
      setIsUploadingImage(false);
    }
  };

  if (loadFailed) return <main className="grid min-h-[100dvh] place-content-center gap-4 text-center">
    <p role="alert">{error}</p><button onClick={() => window.location.reload()}>重试</button><Link to={library}>返回内容库</Link>
  </main>;
  if (recovery) return <main className="grid min-h-[100dvh] place-content-center gap-4 p-6 text-center">
    <h1>发现未保存的本机草稿</h1>
    {recovery.legacy ? <p>旧版草稿没有记录作者。请确认是自己的草稿后再转入当前账号。</p> : <>
      <p className="wrap-anywhere">{recovery.draft.title || "无标题"}</p>
      {id && draft.updatedAt && recovery.draft.updatedAt !== draft.updatedAt && <p>服务器内容可能已经更新。恢复后请先核对，保存时会替换服务器版本。</p>}
    </>}
    {error && <p role="alert">{error}</p>}
    <button className="rounded-lg bg-white py-3 text-black" onClick={() => {
      if (recovery.legacy) {
        try {
          if (localStorage.getItem(legacyKey) !== recovery.legacy || localStorage.getItem(tokenKey) !== adminToken ||
              cache.current?.write(recovery.legacy) !== "local") throw new Error();
          localStorage.removeItem(legacyKey);
        } catch { setError("转入失败，原草稿已保留。请刷新后再试。"); return; }
      }
      setDraft({ ...recovery.draft, updatedAt: draft.updatedAt });
      setTagsInput(recovery.tagsInput || "");
      setRecovery(null);
      setSavedState("local");
    }}>{recovery.legacy ? "转入当前账号" : "恢复草稿"}</button>
    <button onClick={() => setRecovery(null)}>{recovery.legacy ? "暂不转入，开始新稿" : "打开服务器版本"}</button>
  </main>;
  if (loading) return <main className="grid min-h-[100dvh] place-items-center bg-[#0a0502] text-sm text-white/42">正在打开编辑器...</main>;

  const scheduleValue = dateTimeInputValue(draft.publishedAt);
  const saveLabel = savedState === "local" ? "本机暂存" : savedState !== "saved" ? "编辑中" :
    draft.status === "published" ? (draft.publishedAt && Date.parse(draft.publishedAt) > Date.now() ? "已定时" : "已发布") :
    draft.liveStatus === "published" ? "草稿已存 · 原版仍公开" : draft.status === "archived" ? "已归档" : "云端已存";

  return (
    <main className="min-h-[100dvh] bg-[#0a0502] pb-14 pt-[calc(3.2rem+env(safe-area-inset-top))] text-white md:pt-[3.65rem]">
      <header className="sticky top-[calc(3.2rem+env(safe-area-inset-top))] z-30 border-b border-white/[0.09] bg-[#100907]/95 px-2 backdrop-blur-xl sm:px-6 md:top-[3.65rem] md:px-10">
        <div className="mx-auto flex min-h-14 max-w-[1440px] items-center justify-between gap-1 sm:gap-3">
          <Link to={library} aria-label="返回内容库" className="grid size-9 shrink-0 place-items-center text-white/70 hover:text-white"><ArrowLeft size={18} /></Link>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{studio ? (isNew?"写文章":"编辑文章") : isNew ? "新建内容" : "编辑内容"}</p>
            <p className="text-[11px] text-white/60" role="status">{saveLabel}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1 whitespace-nowrap sm:gap-2">
            <button type="button" onClick={showPreview} disabled={saving || previewing || isUploadingImage} aria-label="预览当前内容" title="预览当前内容" className="grid size-9 place-items-center rounded-lg text-white/75 hover:bg-white/10">{previewing ? <LoaderCircle className="animate-spin" size={16}/> : <Eye size={17} />}</button>
            <button type="button" disabled={saving || previewing || isUploadingImage} onClick={() => void save("draft")} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/12 px-2 text-xs text-white/80 hover:bg-white/[0.08] disabled:opacity-45 sm:px-3"><Save className="hidden sm:block" size={14} />保存草稿</button>
            <button type="button" disabled={saving || previewing || isUploadingImage} onClick={() => studio ? void save("publish") : setIsPublishing(true)} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#ff4e00] px-2 text-xs font-semibold text-white hover:bg-[#ff681f] disabled:opacity-45 sm:px-3"><Send className="hidden sm:block" size={14} />{studio?"提交审核":"发布"}</button>
          </div>
        </div>
      </header>
      <dialog ref={previewDialog} onClose={() => setPreview(null)} aria-label="当前稿件预览" className="m-auto max-h-[90dvh] w-[94vw] max-w-3xl overflow-y-auto rounded-2xl border border-white/10 bg-[#151311] text-white backdrop:bg-black/80">
        <div className="sticky top-0 flex items-center justify-between border-b border-white/10 bg-[#151311] px-5 py-3 text-sm text-white/70">
          当前内容预览
          <button type="button" className="grid size-9 place-items-center rounded-full hover:bg-white/10" aria-label="关闭预览" onClick={() => previewDialog.current?.close()}><X size={18}/></button>
        </div>
        {preview && <article className="space-y-5 wrap-anywhere p-5 sm:p-10">
          <h1 className="text-2xl font-bold sm:text-4xl">{preview.title || "未命名草稿"}</h1>
          {preview.summary && <p className="text-white/60">{preview.summary}</p>}
          {preview.coverImageURL && <img className="w-full rounded-lg" src={preview.coverImageURL} alt="封面" />}
          <div className="rich-content whitespace-pre-wrap leading-8" dangerouslySetInnerHTML={{__html:preview.body}}/>
        </article>}
      </dialog>

      <div inert={saving || previewing} className="mx-auto grid max-w-[1440px] gap-8 px-5 pt-8 sm:px-8 md:grid-cols-[minmax(0,1fr)_300px] md:px-10 lg:gap-14">
        <section className="min-w-0 md:max-w-[800px]">
          {studio && (options.length>0 || draft.identity) && <label className="flex items-center gap-3 pb-5 text-sm text-stone-400">发布身份
            <select className="max-w-[75%] bg-stone-900 rounded-xl p-2 text-white" value={draft.identity?draft.identity.kind+draft.identity.id:""} onChange={e=>updateDraft({identity:options.find(i=>i.kind+i.id===e.target.value)})}>
              <option value="">个人 · {user?.displayName}</option>
              {draft.identity&&!options.some(i=>i.kind===draft.identity?.kind&&i.id===draft.identity?.id)&&<option disabled value={draft.identity.kind+draft.identity.id}>{draft.identity.name} · 待核验</option>}
              {options.map(i=><option key={i.kind+i.id} value={i.kind+i.id}>{i.kind==="band"?"乐队":i.kind==="venue"?"场地":"厂牌"} · {i.name}</option>)}
            </select></label>}
          <div hidden={studio} className="border-b border-white/[0.08] pb-7">
            <p className="text-xs font-mono uppercase tracking-[0.14em] text-[#ffb18a]">发布形式</p>
            <div className="mt-3 grid grid-cols-1 gap-px border border-white/[0.09] bg-white/[0.09] sm:grid-cols-2">
              {composerContentTypes.map(type => {
                const meta = contentTypeMeta[type];
                const active = draft.contentType === type;
                return <button type="button" key={type} onClick={() => updateDraft({ contentType: type, sourceName: draft.sourceName || "Catbeer" })} className={`px-4 py-3 text-left transition-colors ${active ? "bg-[#2a160e] text-white" : "bg-[#100907] text-white/44 hover:bg-white/[0.04] hover:text-white/76"}`}><span className="block text-sm font-medium">{meta.label}</span><span className="mt-1 block text-[11px] leading-4 opacity-65">{meta.description}</span></button>;
              })}
            </div>
            {draft.contentType === "event" && <p className="mt-3 border border-[#ff8a57]/20 bg-[#ff8a57]/[0.06] px-3 py-2 text-xs leading-5 text-[#ffd0bd]">这是旧版演出类型。可以继续保存，也可以切换为文章或图文，并在右侧保留关联演出。</p>}
          </div>

          <div className="mt-8">
            <input value={draft.title} onChange={event => updateDraft({ title: event.target.value })} placeholder={studio?"文章标题":"写下一个清晰、有画面的标题"} className="w-full bg-transparent text-[30px] font-serif leading-[1.22] text-white outline-none placeholder:text-white/20 md:text-[42px]" />
            <div className="mt-5 border-y border-white/[0.07] py-4"><label className="editor-label" htmlFor="content-summary">摘要</label><p className="mt-1 text-xs leading-5 text-white/36">展示在首页信息流和内容卡片中，建议用一两句话交代人物、场景或最值得点开的信息。</p><textarea id="content-summary" value={draft.summary} onChange={event => updateDraft({ summary: event.target.value })} placeholder="例如：一场在上海发生的深夜演出，和三支值得提前认识的乐队。" className="mt-3 min-h-20 w-full resize-y bg-transparent text-[15px] leading-7 text-white/72 outline-none placeholder:text-white/26" /></div>
            <div className="mt-7"><p className="editor-label">正文</p><p className="mt-1 text-xs leading-5 text-white/36">可设置字重、颜色、标题、列表和引用；插入图片会自动压缩。</p><RichTextEditor ref={bodyEditorRef} value={draft.body} onChange={body => updateDraft({ body })} onUploadImage={() => bodyUploadRef.current?.click()} onOpenAssets={studio ? undefined : () => { setImageTarget("body"); setIsAssetPickerOpen(true); }} /><input ref={bodyUploadRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={event => void uploadImage(event, "body")} className="hidden" /></div>
          </div>
        </section>

        <aside className="border-t border-white/[0.09] pt-7 md:sticky md:top-[8.4rem] md:h-[calc(100dvh-10rem)] md:overflow-y-auto md:border-t-0 md:pt-0">
          <div className="flex items-center gap-2 text-sm font-medium"><Settings2 size={16} className="text-[#ff8a57]" />内容设置</div>
          <div className="mt-5 space-y-6">
            <section>
              <p className="editor-label">封面</p>
              <div className="mt-2 overflow-hidden border border-white/10 bg-white/[0.035]">
                {draft.coverImageURL ? <div inert={isUploadingImage} className="group relative aspect-[16/10]"><img src={draft.coverImageURL} alt="内容封面" className="h-full w-full object-cover" /><button type="button" onClick={() => updateDraft({ coverImageURL: "" })} title="移除封面" className="absolute right-2 top-2 grid h-7 w-7 place-items-center bg-black/65 text-white/75 opacity-0 transition-opacity group-hover:opacity-100"><X size={14} /></button></div> : <button type="button" onClick={() => uploadRef.current?.click()} className="grid aspect-[16/10] w-full place-items-center text-center text-xs text-white/36 transition-colors hover:bg-white/[0.04] hover:text-white/72"><span><ImagePlus size={18} className="mx-auto mb-2" />上传一张封面</span></button>}
              </div>
              <input ref={uploadRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={event => void uploadImage(event, "cover")} className="hidden" />
              <div className="mt-2 grid grid-cols-2 gap-2"><button type="button" disabled={isUploadingImage} onClick={() => uploadRef.current?.click()} className="editor-utility disabled:opacity-45"><Upload size={13} />{isUploadingImage ? "处理中" : "上传"}</button><button hidden={studio} type="button" disabled={isUploadingImage} onClick={() => { setImageTarget("cover"); setIsAssetPickerOpen(true); }} className="editor-utility"><LibraryBig size={13} />素材库</button></div>
              <input hidden={studio} value={draft.coverImageURL || ""} onChange={event => updateDraft({ coverImageURL: event.target.value })} placeholder="或粘贴图片地址" className="editor-input mt-2" />
            </section>

            <section className="space-y-4 border-t border-white/[0.08] pt-5">
              <label className="block"><span className="editor-label">城市</span><input value={draft.city || ""} onChange={event => updateDraft({ city: event.target.value })} placeholder="上海 / 武汉" className="editor-input" /></label>
              <label className="block"><span className="editor-label">标签</span><input value={tagsInput} onChange={event => { markChanged(); setTagsInput(event.target.value); }} placeholder="演出, 后朋克, 推荐" className="editor-input" /></label>
              <label hidden={studio}><span className="editor-label">来源</span><input value={draft.sourceName || ""} onChange={event => updateDraft({ sourceName: event.target.value })} placeholder="Catbeer / 媒体或创作者" className="editor-input" /></label>
              <label className="block"><span className="editor-label">原文链接（可选）</span><input value={draft.externalURL || ""} onChange={event => updateDraft({ externalURL: event.target.value })} placeholder="https://" className="editor-input" /></label>
            </section>

            <section className="border-t border-white/[0.08] pt-5">
              <label className="block"><span className="editor-label">关联演出（可选）</span><div className="relative"><select value={draft.featuredEventId || ""} onChange={event => updateDraft({ featuredEventId: event.target.value ? Number(event.target.value) : null })} className="editor-input appearance-none pr-9"><option value="">不关联演出</option>{events.map(event => <option key={event.id} value={event.id}>{event.title}</option>)}</select><ChevronDown size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-white/35" /></div><span className="mt-2 block text-[11px] leading-5 text-white/35">用于把这篇内容挂到已有演出档案；不会影响“文章 / 图文”的发布形式。</span></label>
            </section>

            <section hidden={studio} className="border-t border-white/[0.08] pt-5">
              <p className="editor-label">信息流位置</p>
              <div className="mt-2 relative"><select value={draft.sortOrder || 0} onChange={event => updateDraft({ sortOrder: Number(event.target.value) })} className="editor-input appearance-none pr-9"><option value={0}>标准排序</option><option value={100}>推荐展示</option><option value={200}>置顶展示</option></select><ChevronDown size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-white/35" /></div>
            </section>
          </div>
        </aside>
      </div>

      {error && <p className="fixed bottom-5 left-1/2 z-[60] w-[min(92vw,480px)] -translate-x-1/2 border border-red-400/25 bg-[#2e100e] px-4 py-3 text-sm text-red-100 shadow-2xl shadow-black/60">{error}</p>}

      {isPublishing && <div inert={saving} className="fixed inset-0 z-50 flex overflow-y-auto items-end bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:justify-center sm:p-6"><div className="w-full border border-white/10 bg-[#160d0a] shadow-2xl shadow-black/65 sm:max-w-md"><div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4"><div><h2 className="text-base font-medium">发布设置</h2><p className="mt-1 text-xs text-white/40">确认信息流的可见时间与排序。</p></div><button type="button" onClick={() => setIsPublishing(false)} title="关闭发布设置" className="grid h-8 w-8 place-items-center text-white/50 hover:bg-white/[0.07] hover:text-white"><X size={16} /></button></div><div className="space-y-5 px-5 py-5"><label className="block"><span className="editor-label">发布时间</span><input type="datetime-local" value={scheduleValue} onChange={event => updateDraft({ publishedAt: toISODate(event.target.value) })} className="editor-input" /><span className="mt-2 block text-[11px] leading-5 text-white/35">留空即立即发布；选择未来时间将自动进入定时发布。</span></label><div className="border border-[#ff4e00]/20 bg-[#ff4e00]/[0.06] px-3 py-3 text-xs leading-5 text-white/62">发布后会进入公开信息流。草稿与定时内容不会在公开接口中展示。</div></div><div className="flex items-center justify-between border-t border-white/[0.08] px-5 py-4"><button type="button" disabled={saving || isUploadingImage} onClick={() => void save("draft")} className="text-sm text-white/55 hover:text-white">保存草稿</button><button type="button" disabled={saving || isUploadingImage} onClick={() => void save("publish")} className="inline-flex h-9 items-center gap-2 bg-[#ff4e00] px-4 text-sm font-semibold disabled:opacity-45">{saving ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}确认发布</button></div></div></div>}
      <ImageAssetPicker isOpen={isAssetPickerOpen} token={adminToken || ""} onClose={() => setIsAssetPickerOpen(false)} onSelect={url => imageTarget === "cover" ? updateDraft({ coverImageURL: url }) : bodyEditorRef.current?.insertImage(url)} />
    </main>
  );
}
