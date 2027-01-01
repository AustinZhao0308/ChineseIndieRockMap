import { newSubmissionId, validSubmissionId } from "../lib/communitySubmission";
import {MentionEditor,trimmedMentions,type Mention} from "./InlineMentions";
import { useState, useRef, useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Ellipsis } from "lucide-react";
import { viewArtwork } from "../components/ArtworkViewer";
import { useSession } from "../hooks/useSession";
import type { Item } from "./Community";

const segments =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("zh", { granularity: "grapheme" })
    : null;
export function lengthOf(text: string) {
  return Array.from(
    segments ? segments.segment(text.trim()) : (text.trim() as any),
  ).length;
}
export async function act(
  token: string,
  kind: string,
  target: number,
  enabled = true,
  reason?: string,
  expectedState?: string,
) {
  const r = await fetch("/api/community/action", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify({ kind, target, enabled, reason, expectedState }),
  });
  const data = await r.json();
  if (!r.ok || !data.ok) throw Object.assign(Error(data.error || "操作未完成，请重试"), { status: r.status });
  return data;
}

// Keep a single, immutable request id across disconnects, including a reload of this tab.
type Draft = { mentions?:Mention[]; text: string; nonce: string; images?: string[]; uncertain?: boolean; conflict?: string; sent?: string; omitImages?: boolean };
export function readDraft(key: string): Draft {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) || "null");
    if (typeof draft?.text === "string") {
      // Existing tabs may still have a single-photo reply from the previous composer.
      if (!draft.images && typeof draft.image === "string") draft.images = [draft.image];
      const edits = JSON.parse(sessionStorage.getItem(key + ":text") || "null");
      if (edits && edits.nonce === draft.nonce && typeof edits.text === "string") {
        draft.text = edits.text;
        if (edits.mentions) draft.mentions = edits.mentions;
        else delete draft.mentions;
      }
      // Recover the latest text before replacing IDs rejected by the publish API.
      if (!validSubmissionId(draft.nonce)) {
        draft.nonce = newSubmissionId();
        writeDraft(key, draft);
      }
      return draft;
    }
  } catch {}
  return { text: "", nonce: newSubmissionId() };
}
// Once the photos are stored, typing should not serialize several MiB per keystroke.
export function writeDraftText(key: string, text: string, nonce: string, hasPhotos: boolean, mentions?:Mention[]) {
  if (!hasPhotos) return writeDraft(key, { text, nonce, mentions });
  try {
    sessionStorage.setItem(key + ":text", JSON.stringify({ text, nonce, mentions }));
    return true;
  } catch { return false; }
}
export function writeDraft(key: string, draft?: Draft) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
    sessionStorage.removeItem(key + ":text");
    return true;
  } catch { return false; }
}

export async function publish(
  token: string,
  payload: { nonce: string; text: string; [k: string]: unknown },
  lock: (locked: boolean, conflict?: string) => void,
) {
  const headers = {
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
  };
  lock(true);
  let r: Response | undefined, data: any;
  try {
    r = await fetch("/api/community/publish", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45000),
    });
    data = await r.json();
  } catch {}
  function checkConflict(response: Response | undefined, result: any) {
    if (response?.status !== 409 || result?.code !== "nonce_conflict") return;
    lock(true, result.previous ? "上次提交 · " + result.previous : "上次提交已删除");
    throw Error(result.error);
  }
  checkConflict(r, data);
  if (r && r.status >= 400 && r.status < 500 && data) {
    lock(false);
    throw Error(data.error || "未能发送，请检查内容");
  }
  if (!r?.ok || !data?.id) {
    let receipt: Response | undefined;
    data = null;
    try {
      receipt = await fetch(
        "/api/community/submission/" + encodeURIComponent(payload.nonce),
        { method: "POST", body: JSON.stringify(payload), headers, cache: "no-store", signal: AbortSignal.timeout(10000) },
      );
      data = await receipt.json();
    } catch {}
    checkConflict(receipt, data);
    if (!receipt?.ok || !data?.id)
      throw Error("发送结果待确认。请联网后重试原稿，不会重复发布。");
  }
  if (!["public", "pending", "returned"].includes(data.state))
    throw Error("这条内容的状态已变化，请先核对审核记录。");
  return data;
}

function ReportDialog({ busy, error, close, send }: {
  busy: boolean; error: string; close: () => void; send: (reason: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [category, choose] = useState("");
  const [details, describe] = useState("");
  const count = lengthOf(details);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label="举报内容" onClose={close}
      onCancel={event => { if (busy) event.preventDefault(); }}
      className="m-auto w-[min(92vw,25rem)] max-h-[90dvh] rounded-3xl bg-[#201e1c] p-5 text-white shadow-xl backdrop:bg-black/65">
      <form onSubmit={event => {
        event.preventDefault();
        if (category && count <= 150 && !busy)
          send(category + (details.trim() ? " · " + details.trim() : ""));
      }}>
        <h2 className="mb-3 text-lg font-bold">举报内容</h2>
        <fieldset disabled={busy}>
          <legend className="sr-only">举报原因</legend>
          {["骚扰或辱骂", "广告或诈骗", "冒用身份", "侵权", "其他"].map(reason => (
            <label key={reason} className="flex cursor-pointer items-center justify-between border-t border-white/10 py-3">
              {reason}
              <input className="size-4 accent-orange-500" type="radio" name="category" checked={category === reason} onChange={() => choose(reason)} />
            </label>
          ))}
          <textarea value={details} onChange={event => describe(event.target.value)} rows={3}
            aria-label="补充说明" placeholder="补充说明（选填）"
            className="mt-2 w-full rounded-xl bg-black/30 p-3 text-base" />
        </fieldset>
        <p className={count > 150 ? "text-red-300" : "text-stone-400"}>{count} / 150</p>
        {error && <p role="alert" className="py-2 text-orange-200">{error}</p>}
        <div className="mt-3 flex justify-between">
          <button type="button" disabled={busy} onClick={close}>取消</button>
          <button className="rounded-full bg-orange-300 px-5 py-2 font-semibold text-black disabled:opacity-40"
            disabled={busy || !category || count > 150}>{busy ? "提交中…" : "提交举报"}</button>
        </div>
      </form>
    </dialog>
  );
}

export function More({
  item: i,
  refresh,
  canPin,
}: {
  item: Item;
  refresh: () => void;
  canPin?: boolean;
}) {
  const { appToken, user } = useSession();
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const menu = useRef<HTMLDetailsElement>(null);
  const [above, openAbove] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const [reporting, showReport] = useState(false);
  const { mode, value } = useParams();
  const navigate = useNavigate();
  const mine = !!(i.ownSignature || (user && user.id === i.userId));
  const canAct = appToken && user?.id && !(mine && i.article);
  const inThread = mode === "item" && !i.state;
  if (!canAct && !inThread) return null;
  async function run(kind: "block" | "report" | "delete" | "pin", reason = "") {
    menu.current?.removeAttribute("open");
    if ((kind === "block" || kind === "delete") && !confirm(
            kind === "delete"
              ? "确认删除这条内容？删除后无法恢复。"
              : "屏蔽后会取消相互关注，并隐藏对方的内容。继续吗？",
          )
    )
      return;
    setBusy(true);
    try {
      await act(
        appToken!,
        kind,
        kind === "block" ? i.userId! : i.id,
        kind !== "pin" || !i.pinned,
        reason,
        kind === "delete" ? i.state ?? "public" : undefined,
      );
      if (!menu.current) return;
      if (kind === "report") {
        showReport(false);
        setNotice("已提交举报");
      } else if (kind === "block" && Number(value) === i.userId &&
          ["profile", "authored", "originals", "shares", "replies"].includes(mode ?? "")) {
        navigate("/community", {replace: true});
      } else refresh();
    } catch (e) {
      setNotice((e as Error).message);
      setOutdated(kind === "delete" && (e as { status?: number }).status === 409);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <details
        ref={menu}
        className="relative text-sm"
        onToggle={({currentTarget: el}) => {
          if (!el.open) return;
          const space = el.getBoundingClientRect();
          const below = window.innerHeight - space.bottom - (inThread ? 92 : 0);
          const height = el.lastElementChild?.clientHeight ?? 0;
          openAbove(below < height && space.top > below);
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node))
            e.currentTarget.open = false;
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.open = false;
        }}
      >
        <summary
          aria-label="更多操作"
          className={"list-none cursor-pointer text-white/60 hover:text-white [&::-webkit-details-marker]:hidden " +
            (inThread ? "-my-2 grid size-10 place-items-center" : "px-2 py-1")}
        >
          <Ellipsis size={18} />
        </summary>
        <div
          className={"absolute right-0 z-30 max-h-[55dvh] min-w-32 overflow-y-auto rounded-xl bg-[#2e2926] shadow-xl [&_button]:block [&_button]:w-full [&_button]:p-3 [&_button:hover]:bg-white/10 " + (above ? "bottom-full" : "top-full")}
          onMouseDown={(e) => e.preventDefault()}
        >
          {inThread && (
            <Link className="block p-3 text-center hover:bg-white/10" to={"/community/likes/" + i.id}>
              赞过的人
            </Link>
          )}
          {canAct && canPin && i.parent && (
            <button disabled={busy} onClick={() => run("pin")}>
              {i.pinned ? "取消置顶" : "置顶回复"}
            </button>
          )}
          {!canAct ? null : mine ? (
            <button
              disabled={busy}
              className="text-red-300"
              onClick={() => run("delete")}
            >
              {i.state ? "撤回并删除" : "删除"}
            </button>
          ) : (
            <>
              <button disabled={busy} onClick={() => {
                menu.current?.removeAttribute("open");
                setNotice("");
                showReport(true);
              }}>
                举报
              </button>
              {!!i.userId && (
                <button disabled={busy} onClick={() => run("block")}>
                  屏蔽用户
                </button>
              )}
            </>
          )}
        </div>
      </details>
      {reporting && <ReportDialog busy={busy} error={notice} send={reason => run("report", reason)}
        close={() => { setNotice(""); showReport(false); }} />}
      {!reporting && notice && (
        <span role="status" className="text-sm text-orange-200">
          {notice}
          {outdated && <button onClick={() => refresh()} className="ml-2 underline">刷新</button>}
        </span>
      )}
    </>
  );
}
async function privatePhoto(url: string, token: string, signal?: AbortSignal) {
  if (!/^\/api\/community\/image\/[\w.-]+$/.test(url))
    throw Error("图片地址无效");
  const r = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    signal,
    cache: "no-store",
  });
  if (!r.ok) throw Error("图片暂不可用");
  return r.blob();
}
function Preview({ url, token }: { url: string; token: string }) {
  const [src, set] = useState(""),
    [error, fail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let object = "";
    privatePhoto(url, token, controller.signal)
      .then((blob) => {
        if (!controller.signal.aborted) {
          object = URL.createObjectURL(blob);
          set(object);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => {
      controller.abort();
      if (object) URL.revokeObjectURL(object);
    };
  }, [url, token]);
  return src ? (
    <button onClick={() => viewArtwork(src)}>
      <img
        className="size-20 rounded-lg object-cover"
        src={src}
        alt="审核配图"
      />
    </button>
  ) : (
    <small>{error ? "图片暂不可用" : "加载配图…"}</small>
  );
}
export async function base64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(Error("读取配图失败"));
    reader.readAsDataURL(blob);
  });
}
export function ReviewStatus({
  item: i,
  refresh,
}: {
  item: Item;
  refresh: () => void;
}) {
  const { appToken, user } = useSession();
  const key = "cb-compose:" + user?.id + ":revision:" + i.id;
  const [draft, setDraft] = useState(() => readDraft(key)),
    [edit, start] = useState(false);
  const [busy, wait] = useState(false),
    [notice, set] = useState("");
  if (!appToken || !user?.id) return <small>正在核对账号…</small>;
  const text = draft.text || (!edit ? i.text : "");
  const limit = i.parent ? 300 : 500;
  const expired = !!i.mediaExpiresAt && i.images.length === 0;
  const canEdit =
    (!i.orgKind || i.ownSignature) &&
    (!i.quote || i.excerpt) &&
    (!i.parent || i.parentPreview) &&
    (!i.hadMention || i.mention) &&
    (!i.replyTo || i.replyName);
  function change(next: Draft) {
    setDraft(next);
    writeDraft(key, next);
  }
  async function resend() {
    if (busy || draft.conflict || draft.sent || (expired && !draft.omitImages)) return;
    wait(true);
    set("");
    try {
      const images = await Promise.all(
        (draft.omitImages ? [] : i.images).map(async (url) => ({
          image: await base64(await privatePhoto(url, appToken!)),
        })),
      );
      const data = await publish(
        appToken!,
        {
          nonce: draft.nonce,
          text: text.trim(),
          images,
          topic: i.topic,
          parent: i.parent,
          replyTo: i.replyTo,
          quote: i.quote,
          band: i.band,
          event: i.event,
          record: i.record,
          venue: i.venue,
          mention: i.mention?.id,
          mentions: trimmedMentions(text,draft.mentions),
          identity: i.orgKind ? { kind: i.orgKind, id: i.orgId } : undefined,
        },
        (uncertain, conflict) => change({ ...draft, uncertain, conflict }),
      );
      change({ nonce: draft.nonce, text: "", sent: data.state });
      start(false);
      refresh();
    } catch (e) {
      set((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="space-y-3 py-3 text-sm">
      <p className="text-orange-200">
        {i.state === "pending" ? "审核中" : "已退回"} · {i.orgKind ? "仅已授权成员可见" : "仅自己可见"}{" "}
        {i.reason && " · " + i.reason}
      </p>
      <div className="flex flex-wrap gap-2">
        {i.images.map((url) => (
          <Preview key={url} url={url} token={appToken} />
        ))}
      </div>
      {i.mediaExpiresAt && (
        <p className="text-xs text-white/60">
          {expired ? "原配图已过保留期，已清理。" : "原配图保留至 " +
            new Date(i.mediaExpiresAt.replace(" ", "T") + "Z").toLocaleString("zh-CN")}
        </p>
      )}
      {draft.sent && <p role="status">{draft.sent === "public" ? "新版已发布" : "新版已提交，请查看最新审核记录"}。可从更多菜单删除这条旧记录。</p>}
      {i.state === "returned" && !draft.sent &&
        canEdit &&
        (edit ? (
          <>
            <MentionEditor mentions={draft.mentions}
              aria-label="修改正文"
              disabled={busy || draft.uncertain}
              className="w-full rounded-xl border border-white/20 p-3"
              value={text}
              update={(text,mentions) => change({ ...draft, text, mentions })}
            />
            {(expired || !!i.images.length) && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={!!draft.omitImages} disabled={busy || (draft.uncertain && !expired)}
                  onChange={e => change({ ...draft, omitImages: e.target.checked })} />
                仅提交文字和关联内容
              </label>
            )}
            {draft.conflict && <p className="text-sm text-orange-200">
              {draft.conflict} <button onClick={() => change({ text, mentions:draft.mentions, nonce: newSubmissionId() })}>保留当前文字，另存新稿</button>
            </p>}
            <button
              disabled={busy || !!draft.conflict || (expired && !draft.omitImages) || !text.trim() || lengthOf(text) > limit}
              className="text-orange-300 disabled:opacity-50"
              onClick={resend}
            >
              {busy ? "提交中…" : draft.uncertain ? "重试原稿" : "重新提交"} ·{" "}
              {lengthOf(text)}/{limit}
            </button>
            <button
              disabled={busy}
              className="ml-5"
              onClick={() => start(false)}
            >
              取消
            </button>
          </>
        ) : (
          <button
            onClick={() => {
              change({ ...draft, text, mentions:draft.mentions ?? i.mentions });
              start(true);
            }}
          >
            修改正文并重新提交
          </button>
        ))}
      {!canEdit && i.state === "returned" && <p>关联内容或署名不可用，请在 App 重新选择。</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
