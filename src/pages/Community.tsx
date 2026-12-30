import { viewArtwork, viewInlineArtwork } from "../components/ArtworkViewer";
import {
  HubBar,
  Inbox,
  People,
  ProfileHeader,
  ShareButton,
} from "./ListenerHub";
import { Avatar } from "../components/AccountAvatar";
import {
  Link,
  useParams,
  useSearchParams,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  Bookmark,
  Heart,
  MessageCircle,
  Repeat2,
  ArrowLeft,
  AudioLines,
  Disc3,
  ChevronRight,
} from "lucide-react";
import { useSession } from "../hooks/useSession";
import { useResource } from "../hooks/useResource";

type Item = {
  id: number;
  userId: number | null;
  writer: number;
  repostBy?: string;
  sharedBy?: string;
  replyName?: string;
  parent?: number;
  parentPreview?: string;
  mention?: { id: number; name: string };
  event?: number;
  eventTitle?: string;
  record?: number;
  recordTitle?: string;
  recordSlug?: string;
  orgKind?: string;
  orgId?: number;
  author: string;
  avatarUrl?: string | null;
  topic: string;
  band?: number;
  bandName?: string;
  text: string;
  images: string[];
  article?: number;
  title?: string;
  cover?: string;
  summary?: string;
  quote?: number;
  excerpt?: string;
  liked: boolean;
  saved: boolean;
  reposted: boolean;
  likes: number;
  comments: number;
  reposts: number;
  created: string;
};
type Feed = { items: Item[]; topics: string[]; next: number | null };
function Body({ id }: { id: number }) {
  const { value, error } = useResource<{
    post: { body: string; externalURL?: string };
  }>("/api/posts/" + id);
  if (!value) return <p>{error || "正在加载文章…"}</p>;
  const { body, externalURL } = value.post;
  return (
    <div className="mt-6 leading-8">
      {/<[a-z]/i.test(body) ? (
        <div
          className="rich-content [&_img]:cursor-zoom-in"
          onClick={viewInlineArtwork}
          dangerouslySetInnerHTML={{ __html: body }}
        />
      ) : (
        <p className="whitespace-pre-wrap">{body}</p>
      )}
      {externalURL && /^https?:\/\//i.test(externalURL) && (
        <a href={externalURL} className="text-orange-300">
          阅读原文 ↗
        </a>
      )}
    </div>
  );
}
const clock = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
function displayTime(raw: string) {
  const date = new Date(raw.includes("T") ? raw : raw.replace(" ", "T") + "Z");
  return Number.isFinite(date.getTime()) ? clock.format(date) : raw;
}
type ComposeMode = "reply" | "repost";
type ActionKind = "like" | "save" | "repost";

const compactCount = new Intl.NumberFormat("zh-CN", {notation:"compact", maximumFractionDigits:1});
function actionCount(n:number) {
  return n > 0 ? compactCount.format(n) : null;
}

function Interactions({
  item,
  detail,
  onReply,
  added = 0,
}: {
  item: Item;
  detail: boolean;
  onReply?: () => void;
  added?: number;
}) {
  const { appToken, user } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [i, setItem] = useState(item);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<ComposeMode | null>(null);
  const [text, setText] = useState("");
  const nonce = useRef("");
  const dialog = useRef<HTMLDialogElement>(null);
  const reply = mode === "reply";
  const plain = !reply && !text.trim();
  const limit = reply ? 300 : 500;
  const count = Array.from(text).length;
  const title = reply
    ? "回复"
    : plain
      ? i.reposted
        ? "取消转发"
        : "转发"
      : "发布引用";
  function signedIn() {
    if (appToken) return true;
    navigate(
      "/login?next=" + encodeURIComponent(location.pathname + location.search),
    );
    return false;
  }
  function open(next: ComposeMode) {
    if (!signedIn()) return;
    setMode(next);
    setMessage("");
    setText("");
    nonce.current = crypto.randomUUID();
  }
  useEffect(() => {
    if (mode) {
      dialog.current?.showModal();
      dialog.current?.querySelector("textarea")?.focus();
    }
  }, [mode]);
  async function submit(kind?: ActionKind) {
    if (busy || !signedIn()) return;
    setBusy(true);
    setMessage("");
    const enabled =
      kind === "like" ? !i.liked : kind === "save" ? !i.saved : !i.reposted;
    const payload = kind
      ? { kind, enabled, target: i.id }
      : {
          text: text.trim(),
          nonce: nonce.current,
          ...(reply
            ? { parent: i.parent ?? i.id, replyTo: i.parent ? i.id : undefined }
            : { quote: i.id }),
        };
    try {
      const r = await fetch("/api/community/" + (kind ? "action" : "publish"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + appToken,
        },
        body: JSON.stringify(payload),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !(kind ? data?.ok : data?.id))
        throw Error(data?.error || "没有提交成功，请重试");
      dialog.current?.close();
      if (kind === "like") setItem({ ...i, liked: enabled, likes: data.count });
      else if (kind === "save") setItem({ ...i, saved: enabled });
      else if (kind === "repost")
        setItem({ ...i, reposted: enabled, reposts: data.count });
      else if (data.state !== "public")
        setMessage(data.state === "pending" ? "内容审核中" : "内容未通过审核");
      else if (reply) {
        if (!onReply) setItem({ ...i, comments: i.comments + 1 });
        onReply?.();
        if (!onReply) setMessage("已回复");
      } else setMessage("已发布引用");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "操作失败，请重试");
    } finally {
      setBusy(false);
    }
  }
  const note = message && (
    <p role="status" className="text-sm text-orange-200">
      {message}
    </p>
  );
  return (
    <>
      <div
        className={
          "flex items-center gap-1 sm:gap-2 text-stone-400 text-xs tabular-nums [&_button]:inline-flex [&_button]:min-h-11 [&_button]:min-w-10 [&_button]:items-center [&_button]:gap-1.5 [&_button:hover]:text-orange-200 [&_svg]:size-[18px] " +
          (i.parent ? "" : "mt-2")
        }
      >
        <button
          disabled={busy}
          aria-label={i.liked ? "取消赞" : "点赞"}
          aria-pressed={i.liked}
          className={i.liked ? "text-red-400" : ""}
          onClick={() => submit("like")}
        >
          <Heart fill={i.liked ? "currentColor" : "none"} />
          {actionCount(i.likes)}
        </button>
        <button disabled={busy} aria-label="回复" onClick={() => open("reply")}>
          <MessageCircle />
          {!i.parent && actionCount(i.comments + added)}
        </button>
        {!i.parent && (
          <>
            <button
              disabled={busy}
              aria-label="转发"
              aria-pressed={i.reposted}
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
                "ml-auto justify-end " + (i.saved ? "text-orange-400" : "")
              }
              aria-label={i.saved ? "取消收藏" : "收藏"}
              aria-pressed={i.saved}
              onClick={() => submit("save")}
            >
              <Bookmark fill={i.saved ? "currentColor" : "none"} />
            </button>
          </>
        )}
      </div>
      {detail && i.likes > 0 && (
        <Link
          className="text-xs text-stone-400"
          to={"/community/likes/" + i.id}
        >
          {i.likes} 人赞过 ›
        </Link>
      )}
      {!mode && note}
      {detail && (
        <button
          className="mt-3 flex w-full items-center gap-3 rounded-full bg-white/[.055] py-2 px-3 text-sm text-stone-400"
          onClick={() => open("reply")}
        >
          <span className="grid place-items-center bg-orange-300/10 text-orange-200 size-7 shrink-0 overflow-hidden rounded-full">
            <Avatar name={user?.displayName || "我"} url={user?.avatarUrl} />
          </span>
          <span className="truncate">
            {appToken ? "回复 " + i.author + "…" : "登录后回复…"}
          </span>
        </button>
      )}
      {mode && (
        <dialog
          ref={dialog}
          onClose={() => setMode(null)}
          aria-label={reply ? "回复" : "转发"}
          onCancel={(e) => {
            if (busy) e.preventDefault();
          }}
          className="m-auto max-h-[90dvh] w-[min(94vw,32rem)] rounded-3xl bg-[#201e1c] p-5 text-white shadow-xl backdrop:bg-black/65"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (count <= limit && (plain || text.trim()))
                submit(plain ? "repost" : undefined);
            }}
          >
            <div className="flex items-center justify-between">
              <button
                type="button"
                disabled={busy}
                className="text-sm text-stone-400"
                onClick={() => dialog.current?.close()}
              >
                取消
              </button>
              <strong>{reply ? "写回复" : "转发"}</strong>
              <button
                disabled={busy || count > limit || (!plain && !text.trim())}
                className="rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold disabled:opacity-40"
              >
                {busy ? "提交中" : title}
              </button>
            </div>
            <textarea
              className="my-4 block w-full resize-none bg-transparent text-base outline-none"
              rows={4}
              disabled={busy}
              aria-label={reply ? "回复内容" : "转发附言"}
              placeholder={
                reply
                  ? "回复 " + i.author + "…"
                  : i.reposted
                    ? "写下想法来引用，或取消转发"
                    : "写下想法，留空直接转发"
              }
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                nonce.current = crypto.randomUUID();
              }}
            />
            <div className="rounded-2xl border border-white/15 p-4 text-sm">
              <div className="flex items-center gap-2 font-semibold">
                <span className="grid place-items-center bg-orange-300/10 text-orange-200 size-6 overflow-hidden rounded-full">
                  <Avatar name={i.author} url={i.avatarUrl} />
                </span>
                {i.author}
              </div>
              <p className="mt-2 line-clamp-3 text-stone-300">
                {i.title || i.text}
              </p>
            </div>
            <div className="mt-3 flex justify-end gap-3 text-xs text-stone-400">
              {note}
              <span className={count > limit ? "text-red-400" : ""}>
                {count} / {limit}
              </span>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}

function Entry({
  onReply,
  added,
  item: i,
  detail = false,
  comment = false,
}: {
  item: Item;
  detail?: boolean;
  comment?: boolean;
  added?: number;
  onReply?: () => void;
}) {
  const { user, adminToken, appToken } = useSession();
  const avatarUrl =
    !adminToken && user?.id && user.id === i.userId
      ? user.avatarUrl
      : i.avatarUrl;
  const author =
    !adminToken && user?.id && user.id === i.userId
      ? user.displayName || i.author
      : i.author;
  const href = i.orgKind
    ? "/community/org" + i.orgKind + "/" + i.orgId
    : i.userId
      ? "/community/profile/" + i.userId
      : null;
  const name = <b className="font-semibold">{author}</b>;
  const content = (
    <>
      {i.title && <h2 className="mt-2 text-xl font-bold">{i.title}</h2>}
      <p className="mt-1.5 whitespace-pre-wrap leading-7 text-stone-100">
        {i.text || i.summary}
      </p>
    </>
  );
  return (
    <article
      className={
        "flex gap-3 border-b border-white/[.09] [overflow-wrap:anywhere] " +
        (comment ? "pt-4 pb-1" : "pt-5 pb-3 sm:gap-4")
      }
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-orange-300/10 text-orange-200">
        {href ? (
          <Link
            className="grid size-full place-items-center"
            to={href}
            aria-label={author + "的主页"}
          >
            <Avatar name={author} url={avatarUrl} />
          </Link>
        ) : (
          <Avatar name={author} url={avatarUrl} />
        )}
      </span>
      <div className="min-w-0 flex-1">
        {(i.repostBy || i.sharedBy) && (
          <small className="text-stone-400">
            {i.repostBy || i.sharedBy} 转发
          </small>
        )}
        <div className="flex flex-wrap items-baseline gap-x-2">
          {href ? <Link to={href}>{name}</Link> : name}
          {!!i.writer && (
            <small className="rounded bg-orange-400/10 px-1.5 py-0.5 text-[11px] text-orange-200">
              作者
            </small>
          )}
          {i.topic && (
            <Link
              className="text-sm text-orange-300"
              to={"/community/topic/" + encodeURIComponent(i.topic)}
            >
              › {i.topic}
            </Link>
          )}
          <time className="ml-auto text-xs tabular-nums text-stone-400">
            {displayTime(i.created)}
          </time>
        </div>
        {!comment && i.parent && i.parentPreview && (
          <Link
            className="block text-sm text-stone-400 my-2 pl-3 border-l-2 border-white/15"
            to={"/community/item/" + i.parent}
          >
            {i.parentPreview}
          </Link>
        )}
        {i.replyName && <small>回复 @{i.replyName} </small>}
        {i.mention && (
          <Link
            className="text-orange-200"
            to={"/community/profile/" + i.mention.id}
          >
            @{i.mention.name}
          </Link>
        )}
        {detail || comment ? (
          content
        ) : (
          <Link
            className="block"
            state={{ fromFeed: true }}
            to={"/community/item/" + (i.parent ?? i.id)}
          >
            {content}
          </Link>
        )}
        {i.cover && (
          <img
            className="mt-3 max-h-96 rounded-xl object-contain"
            src={i.cover}
            loading={detail ? "eager" : "lazy"}
            decoding="async"
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.click();
            }}
            onClick={() => viewArtwork(i.cover!)}
            alt="文章封面"
          />
        )}
        {detail && i.article && <Body id={i.article} />}
        {i.images.length > 0 && (
          <div
            className={
              "mt-3 grid gap-1.5 " +
              (i.images.length > 1 ? "grid-cols-2" : "justify-items-start")
            }
          >
            {i.images.map((url, index) => (
              <button
                type="button"
                key={url}
                aria-label={"查看配图 " + (index + 1)}
                className="min-w-0 cursor-zoom-in"
                onClick={() => viewArtwork(i.images, index, "动态配图")}
              >
                <img
                  loading="lazy"
                  className={
                    "rounded-xl ring-1 ring-white/10 " +
                    (i.images.length > 1
                      ? "aspect-square w-full object-cover"
                      : detail
                        ? "max-h-[76dvh] max-w-full object-contain"
                        : "max-h-[min(54dvh,30rem)] max-w-full object-contain")
                  }
                  src={detail ? url : url.replace(".jpg", "-thumb.jpg")}
                  alt="动态配图"
                />
              </button>
            ))}
          </div>
        )}
        {i.quote &&
          (i.excerpt ? (
            <Link
              className="mt-3 block rounded-xl border border-white/15 p-3 text-sm"
              to={"/community/item/" + i.quote}
            >
              {i.excerpt}
            </Link>
          ) : (
            <small>原帖已不可见</small>
          ))}
        {i.band && (
          <Link
            className="mt-3 inline-flex items-center gap-2 rounded-full bg-orange-400/[.08] px-3 py-1.5 text-sm text-orange-200 hover:bg-orange-400/15"
            to={"/bands/" + i.band}
            state={{ fromCommunity: true }}
          >
            <Disc3 size={15} /> {i.bandName} <ChevronRight size={13} />
          </Link>
        )}
        {i.eventTitle && (
          <Link
            className="block py-2 text-orange-200"
            to={"/events/" + i.event}
          >
            演出 · {i.eventTitle} ↗
          </Link>
        )}
        {i.recordTitle && (
          <Link
            className="block py-2 text-orange-200"
            to={"/releases/" + i.recordSlug}
          >
            唱片 · {i.recordTitle} ↗
          </Link>
        )}
        <Interactions
          added={added}
          key={i.id + ":" + appToken + ":" + i.created}
          item={i}
          detail={detail}
          onReply={onReply}
        />
      </div>
    </article>
  );
}
export default function Community() {
  const { mode = "latest", value = "0" } = useParams();
  const [params] = useSearchParams();
  const { appToken } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const cursor = Number(params.get("before")) || 0;
  const detail = mode === "item";
  const [updated, refresh] = useState<{ feed?: Feed; count: number }>({
    count: 0,
  });
  const special = ["inbox", "fans", "follows", "likes"].includes(mode);
  const feed = useResource<Feed>(
    special
      ? null
      : "/api/community/list/" +
          (mode === "profile" ? "originals" : mode) +
          "/" +
          encodeURIComponent(value) +
          "/" +
          (detail ? 0 : cursor),
    appToken,
  );
  const revision = updated.feed === feed.value ? updated.count : 0;
  function replied() {
    refresh({ feed: feed.value, count: revision + 1 });
  }
  const tabs = [
    ["latest", "动态"],
    ...(appToken ? [["following", "关注"]] : []),
    ["articles", "文章"],
    ["topics", "话题"],
  ];
  const next = detail ? null : feed.value?.next;
  const topics = (
    <div className="flex flex-wrap gap-2 py-5">
      {feed.value?.topics.map((t) => (
        <Link
          className="rounded-full bg-orange-400/10 text-sm px-3 py-1.5 text-orange-200 hover:bg-orange-400/20"
          key={t}
          to={"/community/topic/" + encodeURIComponent(t)}
        >
          # {t}
        </Link>
      ))}
      {feed.value && !feed.value.topics.length && "暂无话题"}
    </div>
  );
  const sideTopics = mode !== "topics" && !!feed.value?.topics.length;
  const download = import.meta.env.VITE_CATBEER_APP_URL;
  return (
    <main className="min-h-dvh bg-[#0e0c0b] pb-16 pt-[calc(4rem+env(safe-area-inset-top))] sm:pt-20 text-white">
      <div
        className={
          "mx-auto grid items-start gap-10 px-4 " +
          (sideTopics
            ? "max-w-[724px] lg:max-w-5xl lg:grid-cols-[minmax(0,1fr)_244px]"
            : "max-w-[724px]")
        }
      >
        <section className="min-w-0">
          <header className="flex items-center justify-between gap-4 pb-2 sm:pb-4">
            <h1 className="hidden sm:flex items-center gap-2.5 text-2xl font-semibold">
              <AudioLines className="text-orange-400" size={26} />
              社区
            </h1>
            <div className="min-w-0 flex-1 sm:max-w-[25rem]">
              <HubBar />
            </div>
          </header>
          <div className="sm:rounded-2xl sm:border sm:border-white/10 sm:bg-[#171412] sm:px-6">
            {tabs.some(([k]) => k === mode) ? (
              <nav className="flex gap-8 border-b border-white/10 sm:gap-10">
                {tabs.map(([key, label]) => (
                  <Link
                    aria-current={key === mode ? "page" : undefined}
                    key={key}
                    className={
                      "border-b-2 py-3.5 text-center font-semibold transition-colors hover:text-white " +
                      (key === mode
                        ? "border-orange-400"
                        : "border-transparent text-white/50")
                    }
                    to={"/community/" + key}
                  >
                    {label}
                  </Link>
                ))}
              </nav>
            ) : detail && location.state?.fromFeed ? (
              <button
                className="flex items-center gap-2 py-3"
                onClick={() => navigate(-1)}
              >
                <ArrowLeft size={17} /> 返回
              </button>
            ) : (
              <Link className="flex items-center gap-2 py-3" to="/community">
                <ArrowLeft size={17} />
                {mode === "topic" ? "# " + value : "返回社区"}
              </Link>
            )}

            {["profile", "authored", "originals", "shares", "replies"].includes(
              mode,
            ) && <ProfileHeader key={value} id={value} mode={mode} />}
            {/^org(band|venue|label)$/.test(mode) && (
              <OrgHeader key={mode + value} kind={mode.slice(3)} id={value} />
            )}
            {mode === "search" && <OrgMatches query={value} />}
            {mode === "search" && (
              <>
                <People key={value} mode={mode} id={value} />
                <h2 className="text-orange-200 font-semibold">动态与文章</h2>
              </>
            )}
            {special ? (
              mode === "inbox" ? (
                <Inbox />
              ) : (
                <People key={mode + value} mode={mode} id={value} />
              )
            ) : feed.loading ? (
              "加载中…"
            ) : (
              feed.error ||
              (mode === "topics" ? (
                topics
              ) : feed.value?.items.length ? (
                feed.value.items.map((i) => (
                  <Entry
                    key={i.id}
                    item={i}
                    detail={detail}
                    added={revision}
                    onReply={detail ? replied : undefined}
                  />
                ))
              ) : (
                <p className="py-16 text-center text-stone-400">
                  {detail
                    ? "内容不可见"
                    : mode === "articles"
                      ? "暂时还没有文章"
                      : mode === "following"
                        ? "关注的人和机构还没有新动态"
                        : "暂无内容"}
                </p>
              ))
            )}
            {detail && !!feed.value?.items.length && (
              <>
                <h3 className="border-b border-white/10 py-3 text-sm font-semibold">
                  回复 <span className="ml-1 tabular-nums text-stone-400">{feed.value.items[0].comments + revision}</span>
                </h3>
                <Pages
                  onReply={replied}
                  key={
                    revision +
                    ":" +
                    value +
                    ":" +
                    cursor +
                    ":" +
                    (appToken ?? "")
                  }
                  mode="comments"
                  id={Number(value)}
                  initial={revision ? 0 : cursor}
                />
              </>
            )}
            {next && (
              <Link className="block py-5 text-center" to={"?before=" + next}>
                查看更多
              </Link>
            )}
          </div>
          {!detail && (
            <footer className="py-6 text-center text-xs text-stone-400">
              {download ? (
                <a href={download}>下载猫啤 App，发布新动态 ↗</a>
              ) : (
                "发布新动态，请使用猫啤 App"
              )}
            </footer>
          )}
        </section>
        {sideTopics && (
          <aside className="mt-[5rem] hidden rounded-2xl border border-white/10 bg-[#171412] px-5 pt-5 lg:block">
            {
              <>
                <h2 className="font-semibold">最近的话题</h2>
                {topics}
              </>
            }
          </aside>
        )}
      </div>
    </main>
  );
}
import { useState, useRef, useEffect } from "react";
type Org = {
  kind: string;
  id: number;
  name: string;
  city: string | null;
  following: number;
  username?: string;
  fans: number;
};
function typeName(kind: string) {
  return kind === "band" ? "乐队" : kind === "label" ? "厂牌" : "场地";
}
function OrgMatches({ query }: { query: string }) {
  const { appToken } = useSession();
  const { value } = useResource<{ items: Org[] }>(
    "/api/community/organizations?q=" + encodeURIComponent(query),
    appToken,
  );
  if (!value?.items.length) return null;
  return (
    <div className="flex gap-4 overflow-x-auto py-5">
      {value.items.map((o) => (
        <Link
          className="shrink-0 border-l-2 border-orange-400/60 pl-3 hover:text-orange-200"
          key={o.kind + o.id}
          to={"/community/org" + o.kind + "/" + o.id}
        >
          <small className="block text-stone-400">
            {typeName(o.kind)} {o.city}
          </small>
          {o.name}
        </Link>
      ))}
    </div>
  );
}
function OrgHeader({
  kind,
  id,
  embedded,
}: {
  kind: string;
  id: string;
  embedded?: boolean;
}) {
  const { appToken } = useSession();
  const url = "/api/community/organizations/" + kind + "/" + Number(id);
  const { value: o, error, retry } = useResource<Org>(url, appToken);
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState("");
  if (!o) return <p>{error || "加载中…"}</p>;
  async function toggle() {
    setBusy(true);
    setProblem("");
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + appToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ following: !o?.following }),
      });
      if (!r.ok) throw Error();
      retry();
    } catch {
      setProblem("关注状态更新失败，请重试");
    } finally {
      setBusy(false);
    }
  }
  return (
    <header className="border-b border-white/10 py-6">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs text-orange-300">
            {typeName(kind)} {o.city} · {o.fans} 位关注者
          </p>
          <h1 className="mt-2 wrap-anywhere font-[Georgia,serif] text-3xl italic">
            {o.name}
          </h1>
        </div>
        {appToken ? (
          <button
            className="shrink-0 rounded-full border border-orange-300/40 px-5 py-2 text-sm text-orange-200"
            disabled={busy}
            onClick={toggle}
          >
            {o.following ? "已关注" : "关注"}
          </button>
        ) : (
          <Link to={"/login?next=/community/org" + kind + "/" + id}>
            登录关注
          </Link>
        )}
      </div>
      {problem && <p role="alert">{problem}</p>}
      {!embedded && (
        <nav className="flex gap-5 mt-5 text-sm">
          <Link
            to={
              kind === "band"
                ? "/bands/" + id
                : kind === "venue"
                  ? "/?map=venues." + id
                  : "/labels/" + encodeURIComponent(o.username ?? "")
            }
          >
            资料与演出
          </Link>
          <span className="text-orange-200">官方动态</span>
          {kind === "band" && (
            <Link to={"/community/band/" + id}>乐迷讨论</Link>
          )}
        </nav>
      )}
    </header>
  );
}

function Pages({
  mode,
  id,
  initial = 0,
  onReply,
}: {
  mode: string;
  id: number;
  initial?: number;
  onReply?: () => void;
}) {
  const { appToken } = useSession();
  const [cursor, move] = useState(initial);
  const [before, keep] = useState<Item[]>([]);
  const { value, loading, error, retry } = useResource<Feed>(
    `/api/community/list/${mode}/${id}/${cursor}`,
    appToken,
  );
  const items = [
    ...new Map(
      [...before, ...(value?.items ?? [])].map((i) => [i.id, i]),
    ).values(),
  ];
  return (
    <>
      {items.map((i) => (
        <Entry
          key={i.id}
          item={i}
          comment={mode === "comments"}
          onReply={onReply}
        />
      ))}
      {loading ? (
        <p role="status">加载中…</p>
      ) : error ? (
        <button onClick={retry}>{error} · 重试</button>
      ) : !items.length ? (
        <p className="py-4 opacity-60">
          {mode === "comments" ? "还没有回复" : "暂无内容"}
        </p>
      ) : value?.next ? (
        <button
          className="block w-full py-5 text-center"
          onClick={() => {
            keep(items);
            move(value.next!);
          }}
        >
          查看更多
        </button>
      ) : null}
    </>
  );
}

export function OrganizationSections({
  kind,
  id,
  children,
}: {
  kind: string;
  id?: number;
  children: React.ReactNode;
}) {
  const [section, select] = useState("");
  const { appToken } = useSession();
  if (!id) return <>{children}</>;
  return (
    <>
      <nav
        className="my-4 flex gap-5 border-b border-current/15 text-sm"
        aria-label="主页内容"
      >
        {[
          ["", "资料与演出"],
          ["org" + kind, "官方动态"],
          ...(kind === "band" ? [["band", "乐迷讨论"]] : []),
        ].map(([mode, label]) => (
          <button
            key={mode}
            aria-pressed={section === mode}
            className={
              "py-3 border-b-2 " +
              (section === mode
                ? "border-orange-500 font-bold"
                : "opacity-65 border-transparent")
            }
            onClick={() => select(mode)}
          >
            {label}
          </button>
        ))}
      </nav>
      {!section ? (
        children
      ) : (
        <div className="max-w-2xl rounded-2xl bg-[#171412] px-5 text-white">
          {section === "org" + kind && (
            <OrgHeader kind={kind} id={String(id)} embedded />
          )}
          <Pages key={section + id + (appToken ?? "")} mode={section} id={id} />
        </div>
      )}
    </>
  );
}
