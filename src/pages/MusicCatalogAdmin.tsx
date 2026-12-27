import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import MusicLinksEditor from "../components/MusicLinksEditor";
import { compressImageForUpload } from "../lib/imageCompression";
import {
  catalogRequest, releaseKinds,
  type BandHub, type CatalogLink, type Release, type ReleasePageData,
} from "../lib/releases";

const root = "/api/admin/music-catalog";
const control = "mt-1.5 block w-full rounded-lg border border-white/15 bg-[#141211] px-3 py-2.5 text-white focus:border-orange-400 focus:outline-none";
const primary = "rounded-lg bg-[#f45b2a] px-4 py-2.5 text-sm font-semibold text-black disabled:opacity-45";
const states = { draft: "草稿", published: "公开", archived: "归档" } as const;
type ReleaseDraft = Omit<Release, "id">;
type Selection = { id: number | null };
type EditorData = { draft: ReleaseDraft; links: CatalogLink[] };
type Catalog = { bands: BandHub[]; releases: Release[] };

function auth(token: string, body?: unknown, method = "GET"): RequestInit {
  return { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}) };
}

function CatalogEditor({ selection, loaded, bands, token, onSave, onBusy }: {
  selection: Selection; loaded: EditorData; bands: BandHub[]; token: string; onSave: (selection: Selection) => void; onBusy: (busy: boolean) => void;
}) {
  const [draft, setDraft] = useState(loaded.draft);
  const [links, setLinks] = useState(loaded.links);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const originalRelease = loaded.draft;

  const update = (patch: Partial<ReleaseDraft>) => setDraft(current => ({ ...current, ...patch }));
  async function upload(file?: File) {
    if (!file) return;
    setError("");
    setUploading(true);
    onBusy(true);
    try {
      const form = new FormData();
      form.append("image", await compressImageForUpload(file));
      const data = await catalogRequest<{ url: string }>("/api/upload", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
      update({ cover_url: data.url });
    } catch (err) { setError((err as Error).message); }
    finally { setUploading(false); onBusy(false); }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || uploading) return;
    setSaving(true);
    onBusy(true);
    setError("");
    try {
      const path = selection.id == null ? `${root}/releases` : `${root}/releases/${selection.id}`;
      const data = await catalogRequest<{ id: number }>(path, auth(token, { ...draft, links }, selection.id == null ? "POST" : "PUT"));
      onSave({ id: data.id });
    } catch (err) { setError((err as Error).message); }
    finally { setSaving(false); onBusy(false); }
  }

  return <form onSubmit={save} className="min-w-0 rounded-xl border border-white/10 bg-[#191512] p-4 sm:p-6">
    <fieldset disabled={saving || uploading} className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{selection.id ? "编辑发行作品" : "新增发行作品"}</h2>
        {selection.id != null && <Link to={`/admin/music/preview/${selection.id}`} className="text-sm text-orange-200 underline">预览保存版本 ↗</Link>}
      </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm">作品名称<input className={control} required maxLength={150} value={draft.title} onChange={e => update({ title: e.target.value })} /></label>
          <label className="text-sm">所属乐队<select className={control} required value={draft.band_id || ""} onChange={e => update({ band_id: Number(e.target.value) })}>
            <option value="">选择已收录乐队</option>{bands.map(band => <option key={band.id} value={band.id}>{band.name_zh}</option>)}
          </select></label>
          <label className="text-sm">作品地址<input className={control} required value={draft.slug} readOnly={Boolean(originalRelease?.published_at)}
            placeholder="river-of-yesterday" pattern="[a-z0-9\-]+" maxLength={100} onChange={e => update({ slug: e.target.value.trim() })} />
            <span className="mt-1 block text-xs text-white/50">网址为 /releases/作品地址，首次公开后固定。</span>
          </label>
          <label className="text-sm">发行日期<input className={control} type="date" value={draft.release_date} onChange={e => update({ release_date: e.target.value })} /></label>
          <label className="text-sm">发行类型<select className={control} value={draft.kind} onChange={e => update({ kind: e.target.value as Release["kind"] })}>{Object.entries(releaseKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="text-sm">页面状态<select className={control} value={draft.status} onChange={e => update({ status: e.target.value as Release["status"] })}>{Object.entries(states).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        </div>
        <label className="block text-sm">作品简介<textarea className={control} rows={4} maxLength={4000} value={draft.description} onChange={e => update({ description: e.target.value })} /></label>
        <div className="grid items-start gap-4 sm:grid-cols-[1fr_auto]">
          <div className="space-y-2">
            <label className="block text-sm">封面地址<input className={control} value={draft.cover_url} maxLength={2048} onChange={e => update({ cover_url: e.target.value })} /></label>
            <label className="block text-sm text-white/65">或上传封面<input type="file" accept="image/jpeg,image/png,image/webp" className="mt-1 block w-full text-sm" onChange={e => { void upload(e.target.files?.[0]); }} /></label>
          </div>
          {draft.cover_url && <img src={draft.cover_url} alt="封面预览" className="h-24 w-24 rounded-lg object-cover" />}
        </div>
      <MusicLinksEditor links={links} onChange={setLinks} isBand={false} />
      {error && <p role="alert" className="text-orange-300">{error}</p>}
      <button type="submit" className={primary}>{saving ? "正在保存…" : uploading ? "正在压缩上传…" : "保存"}</button>
    </fieldset>
  </form>;
}

export default function MusicCatalogAdmin() {
  const token = localStorage.getItem("adminToken") || "";
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [selection, setSelection] = useState<Selection>({ id: null });
  const [editor, setEditor] = useState<{ key: string; data: EditorData } | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const editorKey = `${selection.id ?? "new"}:${revision}`;

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    catalogRequest<Catalog>(root, { ...auth(token), signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setCatalog(data);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [token, revision]);

  useEffect(() => {
    if (!token || selection.id == null) return;
    const controller = new AbortController();
    const path = `${root}/releases/${selection.id}`;
    catalogRequest<ReleasePageData>(path, { ...auth(token), signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setEditor({ key: editorKey, data: { draft: data.release, links: data.links } });
      }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [token, selection, editorKey]);

  function choose(item: Selection) { setSelection(item); setError(""); setNotice(""); }
  if (!token) return <Navigate to="/login" replace />;
  const data: EditorData | null = selection.id == null
    ? { draft: { band_id: 0, title: "", slug: "", kind: "album", release_date: "", description: "", cover_url: "", status: "draft" }, links: [] }
    : editor?.key === editorKey ? editor.data : null;
  const search = query.trim().toLowerCase();
  return <section aria-label="发行作品管理">
    {error && <p role="alert" className="mb-4 text-orange-300">{error}</p>}
    {notice && <p role="status" className="mb-4 text-emerald-300">{notice}</p>}
    {catalog && <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <section className="overflow-hidden rounded-xl border border-white/10 bg-[#191512]">
        <div className="p-3">
          <input aria-label="搜索目录" className={control} value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索作品" />
          <button type="button" className={`${primary} mt-3`} disabled={busy || selection.id === null} onClick={() => choose({ id: null })}>新增作品</button>
        </div>
        <ul className="max-h-[55vh] divide-y divide-white/10 overflow-y-auto">
          {catalog.releases.filter(release => release.title.toLowerCase().includes(search)).map(release => (
            <li key={release.id}><button type="button" disabled={busy} aria-pressed={selection.id === release.id} className="flex w-full justify-between gap-2 px-4 py-3 text-left text-sm hover:bg-white/5 aria-pressed:bg-orange-500/10"
              onClick={() => choose({ id: release.id })}><span className="min-w-0 wrap-anywhere">{release.title}</span><span className="shrink-0 text-xs text-white/55">{states[release.status]}</span></button></li>
          ))}
        </ul>
      </section>
      {data && <CatalogEditor key={editorKey} selection={selection} loaded={data} bands={catalog.bands} token={token}
        onBusy={setBusy}
        onSave={saved => { choose(saved); setNotice("已保存。"); setRevision(value => value + 1); }} />}
    </div>}
  </section>;
}
