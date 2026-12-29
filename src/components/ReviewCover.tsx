import { useEffect, useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";
import { normalizeCover } from "../lib/releases";

function Preview({ src, title, onError }: { src: string; title: string; onError: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" aria-label={`放大查看${title}`} onClick={() => dialog.current?.showModal()}
      className="relative block w-full overflow-hidden rounded-lg border border-white/10 bg-black/40">
      <img src={src} alt={title} onError={onError} referrerPolicy="no-referrer" className="h-48 w-full object-contain sm:h-60" />
      <span className="absolute bottom-2 right-2 flex items-center gap-1.5 rounded-md bg-black/75 px-2 py-1 text-xs">
        <Maximize2 size={13} />放大
      </span>
    </button>
    <dialog ref={dialog} aria-label={title} onClick={() => dialog.current?.close()}
      className="m-auto max-h-[94dvh] max-w-[94vw] cursor-zoom-out bg-transparent text-white backdrop:bg-black/90">
      <img src={src} referrerPolicy="no-referrer" alt={title + "大图"} className="max-h-[94dvh] max-w-[94vw] object-contain" />
      <button type="button" aria-label="关闭大图" className="absolute right-2 top-2 grid size-11 place-items-center rounded-full bg-black/75"><X /></button>
    </dialog>
  </>;
}

// Pending uploads are private. Fetch only the selected submission and keep
// the bearer token out of image URLs, including third-party preview URLs.
export function SubmittedCover({ id, token }: { id: number; token: string }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let url = "";
    setSrc("");
    setError("");
    const timeout = window.setTimeout(() => {
      controller.abort();
      setError("图片加载超时");
    }, 20000);
    fetch(`/api/admin/map-submissions/${id}/image`, {
      signal: controller.signal, headers: { Authorization: `Bearer ${token}` },
    }).then(response => {
      if (!response.ok) throw new Error();
      return response.blob();
    }).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    }).catch(() => {
      if (!controller.signal.aborted) setError("无法读取投稿图片");
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, token, attempt]);

  return <div className="space-y-2 text-sm">
    <p className="font-medium">投稿图片</p>
    {error ? <p role="alert" className="text-orange-200">{error}
      <button type="button" className="ml-3 underline" onClick={() => retry(n => n + 1)}>重新加载</button>
    </p> : src ? <Preview src={src} title="投稿图片" onError={() => setError("图片无法显示")} />
      : <p role="status" className="text-white/60">正在加载投稿图片…</p>}
  </div>;
}

export function LinkedCover({ value, original }: { value: string; original?: string }) {
  const [requested, setRequested] = useState("");
  const [failed, setFailed] = useState("");
  const raw = value.trim() || original;
  if (!raw) return null;
  let src: string;
  try {
    src = /^\/api\/map-submissions\/\d+\/image$/.test(raw) ? raw : normalizeCover(raw);
  } catch {
    return null;
  }
  // Avoid contacting a submitter's external site until the reviewer chooses to.
  if (failed === src || (!src.startsWith("/") && requested !== src)) {
    return <button type="button" className="min-h-10 text-sm text-orange-300 underline"
      onClick={() => { setFailed(""); setRequested(src); }}>
      {failed === src ? "图片无法显示，点击重试" : "预览外链图片"}
    </button>;
  }
  const title = raw === original ? "原有图片" : "链接图片";
  return <div className="space-y-2 text-sm"><p>{title}</p>
    <Preview src={src} title={title} onError={() => setFailed(src)} />
  </div>;
}
