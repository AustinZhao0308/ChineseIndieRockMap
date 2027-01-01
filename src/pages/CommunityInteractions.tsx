import { newSubmissionId } from "../lib/communitySubmission";
import {MentionEditor,trimmedMentions,type Mention} from "./InlineMentions";
import { communityImageLimit } from "../lib/communityImages";
import { viewArtwork } from "../components/ArtworkViewer";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  AtSign,
  Bookmark,
  Heart,
  MessageCircle,
  Repeat2,
  ImagePlus,
  Maximize2,
  Minimize2,
  CircleUserRound,
  X,
} from "lucide-react";
import { useSession } from "../hooks/useSession";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { compressImageForUpload } from "../lib/imageCompression";
import { Avatar } from "../components/AccountAvatar";
import { ShareButton } from "./ListenerHub";
import {
  publish,
  act,
  readDraft,
  writeDraft,
  writeDraftText,
  lengthOf,
  base64,
} from "./CommunityActions";
import type { Item } from "./Community";

type ComposeMode = "reply" | "repost";
type ActionKind = "like" | "save" | "repost";
export type Publication = { id: number; reply: boolean; nested?: boolean };

const compactCount = new Intl.NumberFormat("zh-CN", {
  notation: "compact",
  maximumFractionDigits: 1,
});
function actionCount(n: number) {
  return n > 0 ? compactCount.format(n) : null;
}

export function Interactions({
  item,
  detail,
  onReply,
}: {
  item: Item;
  detail: boolean;
  onReply?: (result?: Publication) => void;
}) {
  const { appToken, user } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const actions = useRef<HTMLDivElement>(null);
  // Keep incoming reply counts live even when a row remains mounted during refresh.
  const [changes, setChanges] = useState<Partial<Pick<Item, "liked" | "likes" | "saved" | "reposted" | "reposts">>>({});
  const i = { ...item, ...changes };
  const [pending, setPending] = useState<ActionKind | "publish">();
  const busy = !!pending;
  const [confirmed, confirmAction] = useState<ActionKind>();
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<ComposeMode | null>(null);
  const [text, setText] = useState("");
  const [mentions,setMentions] = useState<Mention[]>([]);
  const [images, attach] = useState<string[]>([]);
  const atLimit = images.length >= communityImageLimit;
  const previews = useMemo(() => images.map(image => "data:image/jpeg;base64," + image), [images]);
  const [compressing, compress] = useState(false);
  const [expanded, expand] = useState(false);
  const mentionAction=useRef<()=>void>(null);
  const picker = useRef<HTMLInputElement>(null);
  const pickOnOpen = useRef(false);
  const nonce = useRef("");
  useBodyScrollLock(!!mode);
  const draftKey = (m: ComposeMode) =>
    "cb-compose:" + user?.id + ":" + item.id + ":" + m;
  const [locked, lock] = useState(false);
  const [conflict, setConflict] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const reply = mode === "reply";
  const plain = !reply && !text.trim() && !images.length;
  const limit = reply ? 300 : 500;
  const count = lengthOf(text);
  const title = reply
    ? "发布"
    : plain
      ? i.reposted
        ? "取消转发"
        : "转发"
      : "发布引用";
  function signedIn() {
    if (appToken && user?.id) return true;
    if (appToken) {
      setMessage("正在核对账号，请稍后重试");
      return false;
    }
    navigate(
      "/login?next=" + encodeURIComponent(location.pathname + location.search),
    );
    return false;
  }
  function open(next: ComposeMode, shortcut?: "image" | "expand") {
    if (busy || !signedIn()) return;
    const draft = readDraft(draftKey(next));
    nonce.current = draft.nonce;
    setMode(next);
    setMessage("");
    expand(shortcut === "expand");
    pickOnOpen.current = shortcut === "image" && !draft.uncertain && (draft.images?.length ?? 0) < communityImageLimit;
    attach(draft.images ?? []);
    setText(draft.text);
    setMentions(draft.mentions ?? []);
    lock(!!draft.uncertain);
    setConflict(draft.conflict ?? "");
    if (draft.uncertain && !draft.conflict)
      setMessage("发送结果待确认，请重试原稿");
  }
  useLayoutEffect(() => {
    if (mode) {
      dialog.current?.showModal();
      if (pickOnOpen.current) {
        pickOnOpen.current = false;
        picker.current?.click();
      } else dialog.current?.querySelector("textarea")?.focus();
      // On mobile the on-screen keyboard can cover a bottom-aligned dialog
      // without shrinking the layout viewport. Keep its submit row in view.
      const view = window.visualViewport,
        sheet = dialog.current;
      if (!view || !sheet) return;
      const resize = () => {
        if (view.scale !== 1) return;
        sheet.style.top = view.offsetTop + "px";
        sheet.style.bottom =
          Math.max(0, innerHeight - view.height - view.offsetTop) + "px";
        sheet.style.maxHeight = view.height * 0.92 + "px";
      };
      resize();
      view.addEventListener("resize", resize);
      view.addEventListener("scroll", resize);
      return () => {
        view.removeEventListener("resize", resize);
        view.removeEventListener("scroll", resize);
      };
    }
  }, [mode]);
  function updatePhotos(next: string[]) {
    if (!mode || !actions.current) return;
    if (!writeDraft(draftKey(mode), { text, mentions, images: next, nonce: nonce.current })) {
      setMessage("草稿空间不足，请先清理其他草稿或移除图片");
      return;
    }
    setMessage("");
    attach(next);
  }
  async function pick(files: File[]) {
    if (!mode || locked || busy || compressing || !files.length) return;
    if (files.length + images.length > communityImageLimit) {
      setMessage(`最多添加 ${communityImageLimit} 张图片，还能添加 ${communityImageLimit - images.length} 张`);
      return;
    }
    compress(true);
    setMessage("");
    try {
      // Decode one at a time so nine camera photos don't exhaust mobile memory.
      const next = [...images];
      for (const file of files) {
        if (!actions.current) return;
        // A 200 KiB ceiling (same as iOS) keeps a 9-photo draft under 5 MiB
        // even in WebKit when the caption makes the JSON a UTF-16 string.
        const jpeg = await compressImageForUpload(file, 180 * 1024, 200 * 1024, 1600, "jpeg");
        next.push(await base64(jpeg));
      }
      updatePhotos(next);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "配图处理失败");
    } finally {
      compress(false);
    }
  }
  async function submit(kind?: ActionKind) {
    if (busy || compressing || (mode && conflict) || !signedIn()) return;
    setPending(kind ?? "publish");
    confirmAction(undefined);
    setMessage("");
    const enabled =
      kind === "like" ? !i.liked : kind === "save" ? !i.saved : !i.reposted;
    try {
      const data = kind
        ? await act(appToken!, kind, i.id, enabled)
        : await publish(
            appToken!,
            {
              text: text.trim(),
              mentions: trimmedMentions(text,mentions),
              nonce: nonce.current,
              images: images.map(image => ({ image })),
              ...(reply
                ? {
                    parent: i.parent ?? i.id,
                    replyTo: i.parent ? i.id : undefined,
                  }
                : { quote: i.id }),
            },
            (uncertain, conflict) => {
              if (!actions.current) return;
              const saved = writeDraft(draftKey(mode!), {
                text, mentions,
                images,
                nonce: nonce.current,
                uncertain,
                conflict,
              });
              if (!saved && uncertain && !conflict && images.length)
                throw Error("无法暂存配图，请先清理其他草稿或移除图片");
              lock(uncertain);
              setConflict(conflict ?? "");
            },
          );
      // A browser Back or account change can remove the row during submission.
      // Do not navigate back to an old thread or overwrite a newer draft.
      if (!actions.current) return;
      if (mode) {
        writeDraft(draftKey(mode));
        attach([]);
      }
      dialog.current?.close();
      if (kind && enabled) confirmAction(kind);
      if (kind === "like") setChanges({ ...changes, liked: enabled, likes: data.count });
      else if (kind === "save") {
        setChanges({ ...changes, saved: enabled });
        if (!enabled && location.pathname === "/community/saved") onReply?.();
      } else if (kind === "repost")
        setChanges({ ...changes, reposted: enabled, reposts: data.count });
      else if (data.state !== "public")
        setMessage(data.state === "pending" ? "内容审核中" : "内容未通过审核");
      else {
        const result = { id: data.id, reply, nested: reply && !!i.parent };
        onReply?.(result);
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "操作失败，请重试");
    } finally {
      setPending(undefined);
    }
  }
  const note = message && (
    <p role="status" className="community-notice text-sm text-orange-200">
      {message}
      {message.includes("审核") && (
        <Link to="/community/mine" className="ml-2 underline">
          查看审核记录
        </Link>
      )}
    </p>
  );
  return (
    <>
      <div
        ref={actions}
        className={
          "community-actions flex flex-wrap items-center tabular-nums [&_button]:inline-flex [&_button]:min-h-11 [&_button]:min-w-10 [&_button]:items-center [&_button]:gap-1.5 " +
          (detail
            ? "mt-1 gap-x-3 text-sm text-stone-300 sm:gap-x-4 [&_svg]:size-[21px]"
            : "text-xs text-stone-400 sm:gap-x-2 [&_svg]:size-[18px] " +
              (i.parent ? "gap-x-2" : "mt-2 gap-x-1"))
        }
      >
        <button
          disabled={busy}
          aria-label={i.liked ? "取消赞" : "点赞"}
          aria-pressed={i.liked}
          aria-busy={pending === "like"}
          data-confirmed={confirmed === "like"}
          className={i.liked ? "text-red-400" : ""}
          onClick={() => submit("like")}
        >
          <Heart fill={i.liked ? "currentColor" : "none"} />
          {actionCount(i.likes)}
        </button>
        <button disabled={busy} aria-label="回复" onClick={() => open("reply")}>
          <MessageCircle />
          {actionCount(i.parent ? (i.directReplies ?? 0) : i.comments)}
        </button>
        {i.parent ? (
          <ShareButton
            compact
            path={`/community/item/${i.parent}?focus=${i.id}`}
          />
        ) : (
          <>
            <button
              disabled={busy}
              aria-label="转发"
              aria-pressed={i.reposted}
              aria-busy={pending === "repost"}
              data-confirmed={confirmed === "repost"}
              className={i.reposted ? "text-orange-400" : ""}
              onClick={() => open("repost")}
            >
              <Repeat2 />
              {actionCount(i.reposts)}
            </button>
            <ShareButton compact path={"/community/item/" + i.id} />
            <button
              disabled={busy}
              className={
                (detail ? "" : "ml-auto justify-end ") +
                (i.saved ? "text-orange-400" : "")
              }
              aria-label={i.saved ? "取消收藏" : "收藏"}
              aria-pressed={i.saved}
              aria-busy={pending === "save"}
              data-confirmed={confirmed === "save"}
              onClick={() => submit("save")}
            >
              <Bookmark fill={i.saved ? "currentColor" : "none"} />
            </button>
          </>
        )}
      </div>
      {!detail && !mode && note}
      {detail && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 mx-auto max-w-[44rem] bg-gradient-to-t from-[#0e0c0b] via-[#0e0c0b]/90 to-transparent px-3 pt-6 pb-[calc(env(safe-area-inset-bottom)+0.875rem)] sm:px-6 sm:pb-6">
          {!mode && note && (
            <div className="pointer-events-auto mb-2 flex items-center justify-between gap-3 rounded-xl bg-stone-800 py-1 pl-3 pr-1">
              {note}
              <button
                className="grid size-10 shrink-0 place-items-center"
                aria-label="关闭提示"
                onClick={() => setMessage("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
          <div className="pointer-events-auto flex min-h-12 items-center rounded-full border border-white/[.08] bg-[#302e2d]/95 py-1 pl-3 pr-2 text-stone-200 shadow-[0_4px_24px_#0005] backdrop-blur-xl [&_button]:min-h-11 [&_button:hover]:text-white">
            <button
              type="button"
              disabled={busy}
              onClick={() => open("reply")}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left text-[15px] text-stone-400"
            >
              {appToken ? (
                <span
                  aria-hidden="true"
                  className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-orange-300/10 text-sm text-orange-200"
                >
                  <Avatar
                    name={user?.displayName || "我"}
                    url={user?.avatarUrl}
                  />
                </span>
              ) : (
                <CircleUserRound size={28} aria-hidden="true" />
              )}
              <span className="truncate">
                {appToken ? "添加回复…" : "登录后回复…"}
              </span>
            </button>
            <button
              type="button"
              aria-label="添加回复图片"
              className="grid w-11 place-items-center"
              disabled={busy}
              onClick={() => open("reply", "image")}
            >
              <ImagePlus size={21} />
            </button>
            <button
              type="button"
              aria-label="展开回复框"
              className="grid w-11 place-items-center"
              disabled={busy}
              onClick={() => open("reply", "expand")}
            >
              <Maximize2 size={19} />
            </button>
          </div>
        </div>
      )}
      {mode && (
        <dialog
          data-community-composer
          ref={dialog}
          onClose={() => {
            setMode(null);
            attach([]);
          }}
          aria-label={reply ? "回复" : "转发"}
          onCancel={(e) => {
            if (busy || compressing) e.preventDefault();
          }}
          className={
            "mx-auto mt-auto max-h-[92dvh] w-full max-w-full overflow-y-auto overscroll-contain rounded-t-[24px] border border-white/10 bg-[#1c1a19] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-white shadow-xl backdrop:bg-black/60 sm:my-auto sm:rounded-3xl " +
            (expanded ? "h-[90dvh] sm:max-w-2xl" : "sm:max-w-[32rem]")
          }
        >
          <form
            className="flex min-h-full flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              if (count <= limit && (plain || text.trim()))
                submit(plain ? "repost" : undefined);
            }}
          >
            <div className="grid grid-cols-[1fr_auto_1fr] items-center pb-4">
              <button
                type="button"
                disabled={busy || compressing}
                className="justify-self-start text-sm text-stone-300"
                onClick={() => dialog.current?.close()}
              >
                取消
              </button>
              <strong>{reply ? "写回复" : "转发"}</strong>
              {reply && (
                <button
                  type="button"
                  className="justify-self-end p-2 text-stone-300"
                  aria-label={expanded ? "收起回复框" : "展开回复框"}
                  onClick={() => expand(!expanded)}
                >
                  {expanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                </button>
              )}
            </div>
            <div className="relative flex gap-3 pb-5">
              <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-orange-300/10 text-sm text-orange-200">
                <Avatar name={i.author} url={i.avatarUrl} />
              </span>
              <span className="absolute top-10 bottom-2 left-4 w-px bg-white/15" />
              <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                <b>{i.author}</b>
                <p className="mt-1 line-clamp-3 text-stone-300">
                  {i.title || i.text}
                </p>
              </div>
            </div>
            <div className="flex flex-1 gap-3">
              <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-orange-300/10 text-sm text-orange-200">
                <Avatar
                  name={user?.displayName || "我"}
                  url={user?.avatarUrl}
                />
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <b className="text-sm">{user?.displayName}</b>
                <MentionEditor mentions={mentions} action={mentionAction}
                  className="mt-1 block w-full flex-1 resize-none bg-transparent text-base outline-none"
                  rows={expanded ? 8 : 3}
                  disabled={busy || locked || compressing}
                  aria-label={reply ? "回复内容" : "转发附言"}
                  placeholder={
                    reply
                      ? "回复 " + i.author + "…"
                      : images.length
                        ? "写下引用内容…"
                        : i.reposted
                          ? "写下想法来引用，或取消转发"
                          : "写下想法，留空直接转发"
                  }
                  value={text}
                  update={(next,links) => {
                    setText(next);
                    setMentions(links);
                    if (!writeDraftText(draftKey(mode), next, nonce.current, !!images.length,links))
                      setMessage("草稿未能暂存，请勿关闭页面");
                  }}
                />
              </div>
            </div>
            {images.length > 0 && (
              <div className="mt-3 flex shrink-0 gap-2 overflow-x-auto border-t border-white/10 pt-3">
                {previews.map((src, index) => (
                  <div key={index} className="relative size-[72px] shrink-0">
                    <button
                      type="button"
                      aria-label={`查看第 ${index + 1} 张配图`}
                      onClick={() => viewArtwork(previews, index, "配图预览")}
                    >
                      <img
                        src={src}
                        alt=""
                        className="size-[72px] rounded-xl object-cover"
                      />
                    </button>
                    <button
                      type="button"
                      aria-label={`移除第 ${index + 1} 张配图`}
                      disabled={busy || locked || compressing}
                      className="absolute top-0 right-0 flex size-9 justify-end p-1"
                      onClick={() => updatePhotos(images.filter((_, n) => n !== index))}
                    >
                      <X size={22} className="rounded-full bg-black/70 p-1" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {conflict && (
              <div className="mb-3 break-words text-sm text-orange-200">
                <p>{conflict}</p>
                <button
                  type="button"
                  className="mt-2 underline"
                  onClick={() => {
                    const next = newSubmissionId();
                    if (!writeDraft(draftKey(mode), { nonce: next, text, mentions, images })) {
                      setMessage("新稿未能暂存，请勿关闭页面");
                      return;
                    }
                    nonce.current = next;
                    setConflict("");
                    lock(false);
                    setMessage("已另存新稿，确认后再发送");
                  }}
                >
                  保留当前内容，另存新稿
                </button>
              </div>
            )}
            {note}
            <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-400">
              <input
                type="file"
                multiple
                hidden
                ref={picker}
                accept="image/jpeg,image/png,image/webp,image/heic"
                aria-label="选择图片"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  void pick(files);
                }}
              />
              <button
                type="button"
                aria-label="添加配图"
                disabled={busy || locked || compressing}
                onClick={() => atLimit ? setMessage("最多添加 9 张图片") : picker.current?.click()}
                className="inline-flex min-h-11 items-center gap-1.5 text-stone-300 disabled:opacity-60"
              >
                <ImagePlus size={22} />

              </button>
              <button type="button" aria-label="提及" disabled={busy || locked || compressing}
                onClick={()=>mentionAction.current?.()} className="grid size-11 place-items-center text-stone-300 disabled:opacity-60">
                <AtSign size={21}/>
              </button>
              {compressing ? "压缩中…" : images.length > 0 && !text.trim() ? "请添加文字" : null}
              <span
                className={
                  "ml-auto text-xs tabular-nums " +
                  (count > limit ? "text-red-400" : "")
                }
              >
                {count} / {limit}
              </span>
              <button
                disabled={
                  busy ||
                  compressing ||
                  !!conflict ||
                  count > limit ||
                  (!plain && !text.trim())
                }
                className="rounded-full bg-orange-300 px-4 py-2.5 text-sm font-semibold text-stone-950 disabled:opacity-40"
              >
                {busy ? "提交中" : locked && !conflict ? "重试原稿" : title}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
