import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Disc3, Edit2, ExternalLink, Image as ImageIcon, Plus, RefreshCw, Trash2, Upload, X } from "lucide-react";
import ImageAssetPicker from "./ImageAssetPicker";
import { useResource } from "../hooks/useResource";
import { compressImageForUpload, formatBytes } from "../lib/imageCompression";
import { catalogRequest } from "../lib/releases";

type AlbumPlayer = {
  id: number;
  slug: string;
  title: string;
  artist: string;
  description: string;
  github_url: string;
  site_url: string;
  cover_image_url?: string | null;
  style_label: string;
  status: "draft" | "published" | "archived";
  sort_order: number;
  updated_at?: string;
};

type FormState = Omit<AlbumPlayer, "id" | "site_url" | "updated_at">;
type StorageUsage = { bytes: number; file_count: number; synced: boolean };
type Operation = { type: "upload" | "save" } | { type: "remove" | "sync"; id: number };
const endpoint = "/api/album_players";
const emptyForm = (): FormState => ({
  slug: "", title: "", artist: "", description: "", github_url: "",
  cover_image_url: "", style_label: "", status: "draft", sort_order: 0,
});

const inputClass = "mt-1.5 w-full min-w-0 border border-white/10 bg-black/45 px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/25 focus:border-[#ff4e00]/70";
const rowButton = "grid h-9 w-9 place-items-center border border-white/10 text-white/55 hover:text-white disabled:opacity-40";
const coverButton = "inline-flex min-h-9 items-center gap-2 border border-white/15 px-3 text-sm text-white/75 transition-colors hover:border-[#ff4e00] hover:text-white";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 text-xs text-white/55"><span>{label}</span>{children}</label>;
}

// Storage is secondary information. Show the list first, limit disk walks to
// two in flight and reuse completed scans until that project changes.
function useStorageUsage(players: AlbumPlayer[] | undefined, token: string) {
  const cache = useRef(new Map<number, { stamp: string; usage: StorageUsage }>());
  const [usage, setUsage] = useState<Record<number, StorageUsage | "failed">>({});

  useEffect(() => {
    if (!players) return;
    const previous = cache.current;
    const active = new Set<AbortController>();
    const initial: Record<number, StorageUsage> = {};
    const queue: AlbumPlayer[] = [];
    const stamp = (player: AlbumPlayer) => `${player.slug}:${player.updated_at}`;
    const ids = new Set(players.map(player => player.id));
    for (const key of previous.keys()) if (!ids.has(key)) previous.delete(key);
    for (const player of players) {
      const saved = previous.get(player.id);
      if (saved?.stamp === stamp(player)) initial[player.id] = saved.usage;
      else queue.push(player);
    }
    setUsage(initial);

    let disposed = false;
    let index = 0;
    async function scan() {
      while (!disposed && index < queue.length) {
        const player = queue[index++];
        const controller = new AbortController();
        active.add(controller);
        const timeout = window.setTimeout(() => controller.abort(), 20000);
        try {
          const value = await catalogRequest<StorageUsage>(`${endpoint}/${player.id}/storage`, {
            headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
          });
          if (disposed) return;
          previous.set(player.id, { stamp: stamp(player), usage: value });
          setUsage(current => ({ ...current, [player.id]: value }));
        } catch {
          if (!disposed) setUsage(current => ({ ...current, [player.id]: "failed" }));
        } finally {
          window.clearTimeout(timeout);
          active.delete(controller);
        }
      }
    }
    void scan();
    void scan();
    return () => {
      disposed = true;
      active.forEach(controller => controller.abort());
    };
  }, [players, token]);

  return { usage, invalidate: (id?: number) => id == null ? cache.current.clear() : cache.current.delete(id) };
}

export default function AlbumPlayersAdminPanel({ token }: { token: string }) {
  // Previous-account edits and pending uploads must never cross sessions.
  return <PlayerEditor key={token} token={token} />;
}

function PlayerEditor({ token }: { token: string }) {
  const list = useResource<AlbumPlayer[]>(endpoint, token);
  const valid = useMemo(() => Array.isArray(list.value) && list.value.every(item => typeof item?.github_url === "string"), [list.value]);
  const players = valid ? list.value : undefined;
  const listError = list.error || (list.value && !valid ? "无法读取播放器管理信息，请重新登录。" : null);
  const { usage, invalidate } = useStorageUsage(players, token);
  const [lastList, setLastList] = useState<AlbumPlayer[]>();
  useEffect(() => {
    if (players) setLastList(players);
  }, [players]);
  const visiblePlayers = list.loading ? lastList : players;
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [listMessage, setListMessage] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [isImagePickerOpen, setIsImagePickerOpen] = useState(false);
  const [operation, setOperation] = useState<Operation | null>(null);
  const active = useRef<AbortController | null>(null);
  const busy = !!operation || isImagePickerOpen;
  const headers = { Authorization: `Bearer ${token}` };

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  function reset() {
    setEditingId(null);
    setForm(emptyForm());
  }

  function edit(player: AlbumPlayer) {
    setEditingId(player.id);
    setForm({
      title: player.title, slug: player.slug, artist: player.artist || "", description: player.description || "",
      github_url: player.github_url, cover_image_url: player.cover_image_url || "", style_label: player.style_label || "",
      status: player.status, sort_order: player.sort_order,
    });
    setDeletingId(null);
    setMessage(null);
  }

  // A save can clone a project. Keep the form, image selection and conflicting
  // writes locked until the result is known, including repeated Enter presses.
  async function run(task: Operation, request: (signal: AbortSignal) => Promise<void>) {
    if (active.current || isImagePickerOpen) return;
    const controller = new AbortController();
    active.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), task.type === "upload" ? 60000 : 150000);
    setOperation(task);
    setListMessage(task.type === "sync" || task.type === "remove");
    setMessage(null);
    try {
      await request(controller.signal);
    } catch (error) {
      if (active.current !== controller) return;
      if (controller.signal.aborted || error instanceof TypeError || error instanceof SyntaxError) {
        setMessage("未能确认操作结果，请刷新列表核对后再试。");
      } else {
        setMessage(error instanceof Error ? error.message : "操作失败，请稍后重试。");
      }
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setOperation(null);
      }
    }
  }

  function uploadCover(file: File) {
    if (!file.type.startsWith("image/")) {
      setListMessage(false);
      setMessage("请上传图片文件。");
      return;
    }
    void run({ type: "upload" }, async signal => {
      const upload = new FormData();
      // Preserve originals accepted by /api/upload, including small animated covers.
      upload.append("image", file.size > 1024 * 1024 ? await compressImageForUpload(file) : file);
      signal.throwIfAborted();
      const data = await catalogRequest<{ url: string }>("/api/upload", { method: "POST", headers, body: upload, signal });
      if (!data?.url) throw new Error("上传失败，未取得封面地址。");
      setForm(current => ({ ...current, cover_image_url: data.url }));
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (list.loading || listError) return;
    void run({ type: "save" }, async signal => {
      const path = editingId ? `${endpoint}/${editingId}` : endpoint;
      const result = await catalogRequest<{ id?: number; success?: boolean }>(path, {
        method: editingId ? "PUT" : "POST", signal,
        headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(form),
      });
      if (editingId ? !result?.success : !Number.isSafeInteger(result?.id)) {
        throw new Error("未能确认保存结果，请刷新列表核对后再试。");
      }
      if (editingId) invalidate(editingId);
      setDeletingId(null);
      reset();
      setMessage(editingId ? "播放器已更新" : "播放器已添加");
      list.retry();
    });
  }

  function updateProject(id: number, type: "sync" | "remove") {
    void run({ type, id }, async signal => {
      const remove = type === "remove";
      const result = await catalogRequest<{ success: boolean }>(`${endpoint}/${id}${remove ? "" : "/sync"}`, {
        method: remove ? "DELETE" : "POST", signal, headers,
      });
      if (!result?.success) throw new Error("未能确认操作结果，请刷新列表核对后再试。");
      invalidate(id);
      setDeletingId(null);
      if (remove && editingId === id) reset();
      setMessage(remove ? "播放器已删除" : "本地仓库已同步");
      list.retry();
    });
  }

  return <div className="grid min-w-0 grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)] wrap-anywhere">
    <section className="min-w-0 border border-white/10 bg-[#1a1a1a] p-5 md:p-7">
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-medium">
            <Disc3 size={20} className="shrink-0 text-[#ff4e00]" /> {editingId ? "编辑专辑播放器" : "添加专辑播放器"}
          </h2>
          <p className="mt-1 text-sm text-white/45">先配置专辑信息，播放器站点是它的播放入口。</p>
        </div>
        {editingId && <button type="button" disabled={busy} onClick={reset} className={rowButton} aria-label="取消编辑"><X size={16} /></button>}
      </div>
      <form onSubmit={submit}>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="专辑名"><input required value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} className={inputClass} placeholder="例如 window of vulnerability" /></Field>
            <Field label="歌手 / 乐队名"><input required value={form.artist} onChange={event => setForm({ ...form, artist: event.target.value })} className={inputClass} placeholder="自由填写，不关联乐队库" /></Field>
          </div>
          <fieldset className="min-w-0">
            <legend className="text-xs text-white/55">专辑封面</legend>
            <div className="mt-1.5 grid grid-cols-1 gap-3 border border-white/10 bg-black/25 p-3 sm:grid-cols-[120px_minmax(0,1fr)]">
              <div className="aspect-square overflow-hidden bg-white/[0.04]">
                {form.cover_image_url
                  ? <img src={form.cover_image_url} alt="专辑封面预览" className="h-full w-full object-cover" />
                  : <div className="grid h-full place-items-center text-white/25"><ImageIcon size={25} /></div>}
              </div>
              <div className="flex flex-col justify-center gap-2">
                <div className="flex flex-wrap gap-2">
                  <label className={`${coverButton} cursor-pointer`}>
                    <Upload size={14} /> {operation?.type === "upload" ? "上传中…" : "上传封面"}
                    <input type="file" accept="image/*" className="sr-only" onChange={event => {
                      const file = event.target.files?.[0];
                      if (file) uploadCover(file);
                      event.target.value = "";
                    }} />
                  </label>
                  <button type="button" onClick={() => setIsImagePickerOpen(true)} className={coverButton}><ImageIcon size={14} /> 从资源库选择</button>
                  {form.cover_image_url && <button type="button" onClick={() => setForm(current => ({ ...current, cover_image_url: "" }))}
                    className="inline-flex min-h-9 items-center gap-2 border border-red-400/30 px-3 text-sm text-red-200 transition-colors hover:bg-red-400/10"><X size={14} /> 移除</button>}
                </div>
                <p className="text-xs leading-5 text-white/38">建议使用正方形封面。歌手或乐队名只作为专辑信息保存，不会关联现有乐队库。</p>
              </div>
            </div>
          </fieldset>
          <Field label="页面路径 slug"><input value={form.slug} onChange={event => setForm({ ...form, slug: event.target.value })} className={inputClass} placeholder="留空时由名称生成" /></Field>
          <div className="border-t border-white/10 pt-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-[0.12em] text-white/42">播放器项目</p>
            <Field label="GitHub 仓库链接">
              <input required type="url" value={form.github_url} onChange={event => setForm({ ...form, github_url: event.target.value })} className={inputClass} placeholder="https://github.com/owner/repository" />
              <span className="block pt-1 text-xs leading-5 text-white/38">保存时会拉取仓库到服务器。根目录需包含 HTML 入口文件，优先使用 index.html。</span>
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="风格标签"><input value={form.style_label} onChange={event => setForm({ ...form, style_label: event.target.value })} className={inputClass} placeholder="例如 Game Boy" /></Field>
            <Field label="排序（数值大者靠前）"><input type="number" value={form.sort_order} onChange={event => setForm({ ...form, sort_order: Number(event.target.value) })} className={inputClass} /></Field>
          </div>
          <Field label="简介"><textarea value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} className={`${inputClass} min-h-24 resize-y`} placeholder="简短介绍这个独立播放器。" /></Field>
          <Field label="发布状态">
            <select value={form.status} onChange={event => setForm({ ...form, status: event.target.value as FormState["status"] })} className={inputClass}>
              <option value="draft">草稿</option><option value="published">已发布</option><option value="archived">已归档</option>
            </select>
          </Field>
          {!listMessage && message && <p role="status" className="border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/70">{message}</p>}
          <button type="submit" disabled={list.loading || !!listError} className="inline-flex h-10 items-center gap-2 bg-[#ff4e00] px-4 text-sm font-medium text-white hover:bg-[#ff6a2b] disabled:opacity-50">
            <Plus size={16} /> {operation?.type === "save" ? "保存中…" : editingId ? "保存修改" : "添加到 Gallery"}
          </button>
        </fieldset>
      </form>
    </section>
    <section aria-label="当前播放器" className="min-w-0 border border-white/10 bg-[#1a1a1a] p-5 md:p-6">
      <div className="mb-5 flex items-center justify-between">
        <h2 className="text-lg font-medium">当前播放器</h2>
        <button type="button" onClick={() => { invalidate(); setDeletingId(null); list.retry(); }} disabled={list.loading || busy} aria-label="刷新播放器列表" className="flex items-center gap-2 text-sm text-white/60">
          {visiblePlayers?.length} <RefreshCw size={14} className={list.loading ? "motion-safe:animate-spin" : ""} />
        </button>
      </div>
      {listMessage && message && <p role="status" className="mb-4 text-sm text-white/70">{message}</p>}
      {list.loading && !lastList && <p role="status" className="py-8 text-center text-sm text-white/45">正在加载播放器…</p>}
      {listError && <p role="alert" className="py-8 text-sm text-orange-200">{listError} <button type="button" className="underline" onClick={list.retry}>重试</button></p>}
      {visiblePlayers?.length === 0 && <p className="py-8 text-center text-sm text-white/45">还没有播放器。</p>}
      <div className="space-y-3">
        {visiblePlayers?.map(player => {
          const storage = usage[player.id];
          const syncing = operation?.type === "sync" && operation.id === player.id;
          return <article key={player.id} className="border border-white/10 bg-black/25 p-4">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <h3 className="min-w-0 font-medium">{player.title}</h3>
              <span className={`shrink-0 px-1.5 py-0.5 text-[10px] ${player.status === "published" ? "bg-green-500/15 text-green-300" : "bg-white/10 text-white/50"}`}>
                {player.status === "published" ? "已发布" : player.status === "draft" ? "草稿" : "已归档"}
              </span>
            </div>
            <p className="mt-1 text-xs text-white/55">{player.artist || "未注明作者"}{player.style_label ? ` · ${player.style_label}` : ""}</p>
            <p className="mt-1 text-xs text-white/45">
              {!storage ? "正在计算本地占用…" : storage === "failed" ? "无法读取本地占用，请刷新列表重试"
                : storage.synced ? `本地占用 ${formatBytes(storage.bytes)} · ${storage.file_count} 个文件` : "本地仓库未同步"}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              {storage && storage !== "failed" && storage.synced && (
                <a href={player.site_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-[#ffb18a] hover:text-white">
                  <ExternalLink size={12} /> 打开本地播放器
                </a>
              )}
              <fieldset disabled={busy || list.loading} className="ml-auto flex min-w-0 flex-wrap gap-1">
                <button type="button" onClick={() => updateProject(player.id, "sync")} className={rowButton} aria-label="同步本地仓库" title="同步本地仓库">
                  <RefreshCw size={14} className={syncing ? "motion-safe:animate-spin" : ""} />
                </button>
                <button type="button" onClick={() => edit(player)} className={rowButton} aria-label="编辑"><Edit2 size={14} /></button>
                {deletingId === player.id ? (
                  <>
                    <button type="button" onClick={() => updateProject(player.id, "remove")} className="h-9 bg-red-500 px-2 text-xs text-white disabled:opacity-40">删除</button>
                    <button type="button" onClick={() => setDeletingId(null)} className={rowButton} aria-label="取消删除"><X size={14} /></button>
                  </>
                ) : (
                  <button type="button" onClick={() => setDeletingId(player.id)} className="grid h-9 w-9 place-items-center border border-white/10 text-red-300 hover:bg-red-500/10 disabled:opacity-40" aria-label="删除"><Trash2 size={14} /></button>
                )}
              </fieldset>
            </div>
          </article>;
        })}
      </div>
    </section>
    <ImageAssetPicker isOpen={isImagePickerOpen} token={token} onClose={() => setIsImagePickerOpen(false)}
      onSelect={url => setForm(current => ({ ...current, cover_image_url: url }))} />
  </div>;
}
