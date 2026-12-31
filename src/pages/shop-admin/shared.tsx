import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search, Upload, X } from "lucide-react";
import { adminFetch } from "../../lib/adminFetch";
import { compressImageForUpload } from "../../lib/imageCompression";
import type { CapAdmin, CapShow } from "../../lib/caps";
import { useResource } from "../../hooks/useResource";

export type Access = { base: string; token: string; staff: boolean };
export type SectionProps = { access: Access; data: CapAdmin; saved: (message: string) => void };
export const button =
  "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/[.025] px-3 py-2 text-sm font-medium text-white/85 transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-orange-300 disabled:cursor-default disabled:opacity-40";
export const primary =
  button + " border-orange-400/30! bg-orange-400/15! text-orange-200! hover:bg-orange-400/25!";
export const input =
  "block min-h-11 w-full min-w-0 max-w-full rounded-lg border border-white/15 bg-[#100e0d] px-3 py-2 text-base sm:text-sm text-white placeholder:text-white/40 focus:border-orange-300 focus:outline-none";
export const card = "overflow-hidden rounded-2xl border border-white/10 bg-[#181513]";
export const row = "flex min-w-0 flex-wrap items-center gap-3 p-3 @xl:p-4";
export const muted = "text-xs leading-5 text-white/60";
export const pill = "inline-flex rounded-md bg-white/[.07] px-2 py-1 text-xs text-white/75";

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 content-start gap-1.5 text-sm text-white/75">
      {label}
      {children}
    </label>
  );
}

export function Blank({ children }: { children: ReactNode }) {
  return <p className="px-4 py-9 text-center text-sm text-white/55">{children}</p>;
}

export function Load({ error, retry }: { error?: string; retry: () => void }) {
  return error ? (
    <p role="alert" className="flex flex-wrap items-center gap-3 py-3 text-sm text-orange-200">
      {error}
      <button className={button} onClick={retry}>
        重试
      </button>
    </p>
  ) : (
    <p className="py-4 text-sm text-white/60" role="status">
      正在加载…
    </p>
  );
}

export function SearchBox({ placeholder, onChange }: { placeholder: string; onChange: (q: string) => void }) {
  const [value, set] = useState("");
  useEffect(() => {
    const id = window.setTimeout(() => onChange(value.trim()), 260);
    return () => clearTimeout(id);
  }, [value, onChange]);
  return (
    <label className="relative min-w-0 flex-1 basis-48">
      <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/45" />
      <input
        className={input + " pl-9!"}
        type="search"
        autoComplete="off"
        aria-label={placeholder}
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder={placeholder}
      />
    </label>
  );
}

type ListProps<T> = {
  access: Access;
  path: string;
  params: Record<string, string>;
  cursor: (item: T) => number;
  children: (item: T) => ReactNode;
  empty: string;
};
export function Pages<T>(props: ListProps<T>) {
  const query = new URLSearchParams(Object.entries(props.params).filter(([, v]) => !!v)).toString();
  return <Page key={query} query={query} {...props} />;
}
function Page<T>({ access, path, query, children, cursor, empty }: ListProps<T> & { query: string }) {
  const [stack, setStack] = useState<number[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const before = stack.at(-1);
  const params = new URLSearchParams(query);
  if (before) params.set("before", String(before));
  const privateSearch = path === "/orders" && params.has("q");
  const url = access.base + path + (privateSearch ? "/search" : "?" + params.toString());
  const res = useResource<{ items: T[]; more: boolean }>(url, access.token,
    privateSearch ? JSON.stringify(Object.fromEntries(params)) : undefined);
  function go(next: number[]) {
    setStack(next);
    ref.current?.scrollIntoView({ block: "start" });
  }
  return (
    <div ref={ref} className={card + " scroll-mt-24 divide-y divide-white/[.08] min-[960px]:scroll-mt-0"}>
      {!res.value ? (
        <div className="px-4">
          <Load {...res} />
        </div>
      ) : res.value.items.length ? (
        res.value.items.map(children)
      ) : (
        <Blank>{empty}</Blank>
      )}
      {(stack.length > 0 || res.value?.more) && (
        <div className={row + " justify-end"}>
          <span className={muted}>第 {stack.length + 1} 页</span>
          <button className={button} disabled={!stack.length} onClick={() => go(stack.slice(0, -1))}>
            上一页
          </button>
          <button
            className={button}
            disabled={!res.value?.more || !res.value.items.length}
            onClick={() => go([...stack, cursor(res.value!.items.at(-1)!)])}
          >
            下一页
          </button>
        </div>
      )}
    </div>
  );
}

// The API uses UTC timestamps. Controls always display and submit Beijing time,
// including when the admin is on tour in another time zone.
export function localTime(iso?: string) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return "";
  return new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 16);
}
export const when = (iso?: string) => localTime(iso).replace("T", " ");
export const fromLocal = (value: string) => (value ? new Date(value + ":00+08:00").toISOString() : "");
export function showKey(show: CapShow) {
  return JSON.stringify([show.eventId, show.stop]);
}
export function ShowPicker({
  shows,
  show,
  choose,
  required,
}: {
  shows: CapShow[];
  show: CapShow | null;
  choose: (show: CapShow | null) => void;
  required: boolean;
}) {
  const [query, setQuery] = useState("");
  const title = (s: CapShow) => [when(s.date), s.title, s.place].join(" · ");
  const found = shows.filter((s) =>
    (title(s) + " " + s.bands.join(" ")).toLowerCase().includes(query.trim().toLowerCase()),
  );
  if (show && !found.some((s) => showKey(s) === showKey(show))) found.unshift(show);
  return (
    <div className="grid gap-2">
      {shows.length > 8 && (
        <input
          type="search"
          className={input}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索演出、场地、城市或乐队"
          aria-label="搜索演出"
        />
      )}
      <Field label="演出与场次（北京时间）">
        <select
          aria-label="演出与场次（北京时间）"
          required={required}
          className={input}
          value={show ? showKey(show) : ""}
          onChange={(e) => choose(found.find((s) => showKey(s) === e.target.value) || null)}
        >
          <option value="">{found.length ? "选择具体场次" : "没有可选场次"}</option>
          {found.map((s) => (
            <option value={showKey(s)} key={showKey(s)}>
              {title(s)}
            </option>
          ))}
        </select>
      </Field>
      {show && (
        <div className="flex items-center gap-3 rounded-xl bg-white/5 p-3">
          {show.image && <img alt="" src={show.image} className="h-16 w-12 rounded object-cover" />}
          <div className="min-w-0 wrap-anywhere text-sm">
            <b>{show.title}</b>
            <div>
              {when(show.date)} · {show.place}
            </div>
            <div className={muted}>{show.bands.join(" / ")}</div>
          </div>
        </div>
      )}
    </div>
  );
}

export async function request<T>(access: Access, path: string, signal: AbortSignal, body?: object): Promise<T> {
  const headers: Record<string, string> = { Authorization: "Bearer " + access.token };
  if (body) headers["Content-Type"] = "application/json";
  const response = await (access.staff ? fetch : adminFetch)(access.base + path, {
    signal,
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Error(data?.error || "请求未完成，请刷新页面确认。");
  return data;
}

export function useAction() {
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    fail("");
    const timer = window.setTimeout(() => {
      controller.abort();
      fail("等待超时，请刷新确认操作结果。");
    }, 60000);
    try {
      await work(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted)
        fail(e instanceof TypeError ? "网络连接中断，请刷新页面确认操作结果。" : (e as Error).message);
    } finally {
      clearTimeout(timer);
      active.current = null;
      wait(false);
    }
  }
  return { busy, error, run, clearError: () => fail("") };
}

type DialogProps = {
  title: string;
  close: () => void;
  busy: boolean;
  error: string;
  children: ReactNode;
  actions?: ReactNode;
};
export function Dialog({ title, close, busy, error, children, actions }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      className="m-auto w-[min(38rem,calc(100%-1rem))] max-w-none overflow-hidden rounded-2xl border border-white/15 bg-[#181513] text-white shadow-2xl backdrop:bg-black/70 [color-scheme:dark]"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="flex max-h-[min(90dvh,54rem)] flex-col text-sm">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3 sm:px-5">
          <h3 className="text-base font-semibold">{title}</h3>
          <button
            type="button"
            aria-label="关闭"
            className="rounded-lg p-2 text-white/65 hover:bg-white/10"
            disabled={busy}
            onClick={close}
          >
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5">{children}</div>
        {(actions || error) && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 p-4">
            {error && (
              <p role="alert" className="mr-auto break-words text-orange-200">
                {error}
              </p>
            )}
            {actions}
          </div>
        )}
      </div>
    </dialog>
  );
}

export function previewImage(value: string) {
  return /^https:\/\/[^/]+\/.+|^\/uploads\/.+/.test(value) ? value : "";
}

export function Picture({
  token,
  image,
  change,
  busy,
  run,
}: { token: string; image: string; change: (url: string) => void } & ReturnType<typeof useAction>) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      {previewImage(image) && (
        <img alt="图片预览" className="size-16 rounded-lg bg-black/30 object-contain" src={image} />
      )}
      <div className="min-w-0 flex-1 space-y-2">
        <Field label="图片">
          <input
            className={input}
            value={image}
            maxLength={1024}
            placeholder="上传图片或填写 HTTPS 网址"
            onChange={(e) => change(e.target.value)}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <label className={button + " cursor-pointer focus-within:outline-2"}>
            <Upload size={14} />
            上传图片
            <input
              type="file"
              disabled={busy}
              className="sr-only"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                void run(async (signal) => {
                  const compressed = await compressImageForUpload(file, 260 * 1024, 300 * 1024, 1600, true);
                  const form = new FormData();
                  form.append("image", compressed);
                  const res = await fetch("/api/upload", {
                    method: "POST",
                    signal,
                    headers: { Authorization: "Bearer " + token },
                    body: form,
                  });
                  const data = await res.json().catch(() => null);
                  if (!res.ok || !data?.url) throw Error(data?.error || "图片上传失败，请重试。");
                  change(data.url);
                });
              }}
            />
          </label>
          <span className={muted}>自动压缩至 300 KB 内</span>
        </div>
      </div>
    </div>
  );
}
