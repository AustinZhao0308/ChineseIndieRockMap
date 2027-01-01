import { useRef, useState, useEffect } from "react";
import { Camera, X } from "lucide-react";
import { compressImageForUpload } from "../lib/imageCompression";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { useSession } from "../hooks/useSession";

export function Avatar({ url, name }: { url?: string | null; name: string }) {
  const [failed, setFailed] = useState<string>();
  return url && failed !== url ? (
    <img
      src={url}
      loading="lazy"
      decoding="async"
      alt=""
      onError={() => setFailed(url)}
      className="size-full rounded-full object-cover"
    />
  ) : (
    <>{Array.from(name.trim())[0]?.toUpperCase() || "猫"}</>
  );
}

export function AvatarEditor({
  name,
  close,
}: {
  name: string;
  close: () => void;
}) {
  const { user, appToken, retry } = useSession();
  const modal = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useBodyScrollLock(true);
  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function pick(file: File) {
    setBusy(true);
    setError("");
    setPreview("");
    try {
      const image = await compressImageForUpload(
        file,
        60 * 1024,
        100 * 1024,
        640,
      );
      const reader = new FileReader();
      setPreview(
        await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("无法读取图片"));
          reader.readAsDataURL(image);
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法读取图片");
    } finally {
      setSaving(false);
      setBusy(false);
    }
  }
  async function save() {
    setSaving(true);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/avatar", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + appToken,
        },
        body: JSON.stringify(
          preview ? { image: preview.split(",")[1] } : { remove: true },
        ),
      });
      const result = await response.json();
      if (!response.ok || (preview && !result.avatarUrl)) {
        setError(result.error || "保存失败");
        return;
      }
      const check = await fetch("/api/account/me", {cache:"no-store",headers:{Authorization:"Bearer "+appToken}});
      const confirmed = check.ok ? (await check.json()).user : null;
      retry();
      if (!confirmed || confirmed.id !== user?.id || (confirmed.avatarUrl ?? null) !== result.avatarUrl ||
          (preview && result.avatarUrl === user?.avatarUrl)) {
        setError("未能确认头像已更新，请刷新后核对");
        return;
      }
      close();
    } catch {
      setError("保存失败，请稍后重试");
    } finally {
      setSaving(false);
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={modal}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="pointer-events-auto m-auto w-[min(22rem,92vw)] rounded-2xl border border-white/10 bg-[#191715] p-6 text-center text-white backdrop:bg-black/70"
      aria-label="个人头像"
    >
      <button
        disabled={busy}
        onClick={close}
        aria-label="取消"
        className="absolute top-4 right-4 p-1 text-white/60"
      >
        <X size={20} />
      </button>
      <h2 className="font-semibold">个人头像</h2>
      <div className="mx-auto my-6 grid size-28 place-items-center rounded-full bg-orange-300/10 text-4xl text-orange-200">
        <Avatar name={name} url={preview || user?.avatarUrl} />
      </div>
      <p className="mb-5 text-xs text-white/60">
        {saving
          ? preview
            ? "正在自动审核头像…"
            : "正在移除头像…"
          : preview
            ? "保存时自动审核，通过后立即显示。"
            : "头像将在网站和 App 公开显示。"}
      </p>
      {error && (
        <p role="alert" className="mb-3 text-sm text-orange-300">
          {error}
        </p>
      )}
      <label className="relative block cursor-pointer rounded-full bg-orange-400 py-2.5 text-sm font-semibold text-black focus-within:ring-2 focus-within:ring-white">
        <Camera className="mr-2 inline" size={16} />
        {busy ? "处理中…" : preview ? "重新选择" : "选择照片"}
        <input
          className="absolute inset-0 w-full cursor-pointer opacity-0"
          disabled={busy}
          type="file"
          accept="image/*"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void pick(f);
          }}
        />
      </label>
      {(preview || user?.avatarUrl) && (
        <button
          disabled={busy}
          className="mt-3 w-full rounded-full border border-white/15 py-2.5 text-sm"
          onClick={() => {
            if (preview || window.confirm("移除当前头像？")) void save();
          }}
        >
          {preview ? "保存头像" : "移除头像"}
        </button>
      )}
    </dialog>
  );
}
