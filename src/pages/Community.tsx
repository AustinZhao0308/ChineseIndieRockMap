import {MentionBody,type Mention} from "./InlineMentions";
import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { Interactions, type Publication } from "./CommunityInteractions";
import "./community-motion.css";
import {recordView} from "../lib/recordView";
import { viewArtwork, viewInlineArtwork } from "../components/ArtworkViewer";
import {
  HubBar, InboxBell,
  CommunityTabs,
  Inbox,
  Blocked,
  People,
  ProfileHeader,
} from "./ListenerHub";
import { Avatar } from "../components/AccountAvatar";
import {
  Link,
  Navigate,
  useParams,
  useSearchParams,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  BadgeCheck,
  Check,
  Pin,
  ChevronDown,
  ArrowLeft,
  AudioLines,
  Disc3,
  ChevronRight,
} from "lucide-react";
import { useSession } from "../hooks/useSession";
import { useResource } from "../hooks/useResource";

import {
  More,
  ReviewStatus,
} from "./CommunityActions";
export type Item = {
  venue?: number;
  venueName?: string;
  state?: string;
  reason?: string;
  mediaExpiresAt?: string;
  ownSignature?: boolean;
  replyTo?: number;
  pinned?: boolean;
  canPin?: boolean;
  directReplies?: number;
  threadCount?: number;
  nested?: boolean;
  id: number;
  userId: number | null;
  writer: number;
  repostBy?: string;
  sharedBy?: string;
  replyName?: string;
  parent?: number;
  parentPreview?: string;
  mentions?: Mention[];
  mention?: { id: number; name: string };
  hadMention?: number;
  event?: number;
  eventTitle?: string;
  record?: number;
  recordTitle?: string;
  recordSlug?: string;
  orgKind?: string;
  orgId?: number;
  labelUsername?: string;
  articlePublishedAt?: string;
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
function ArticleByline({ i, author, href, avatarUrl }: {
  i: Item; author: string; href: string | null; avatarUrl?: string | null;
}) {
  // Older label articles may lack a slug. Only the article byline needs the fallback request.
  const { value: label } = useResource<Org>(
    i.orgKind === "label" && i.orgId && !i.labelUsername
      ? "/api/community/organizations/label/" + i.orgId : null
  );
  if (label?.username) href = "/labels/" + encodeURIComponent(label.username);
  const published = i.articlePublishedAt || i.created;
  const date = new Date(published.includes("T") ? published : published.replace(" ", "T") + "Z");
  const byline = <>
    <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-orange-300/10 text-orange-200">
      <Avatar name={author} url={avatarUrl} />
    </span>
    <span className="min-w-0">
      <span className="flex items-center gap-1 text-sm font-semibold">{author}{href && <ChevronRight size={14} />}</span>
      <span className="mt-1 block text-xs text-stone-400">
        {i.orgKind && typeName(i.orgKind) + " · "}
        {isNaN(date.getTime()) ? published : date.toLocaleDateString("zh-CN", { dateStyle: "long", timeZone: "Asia/Shanghai" })}
      </span>
    </span>
  </>;
  return href ? <Link className="flex items-center gap-3 hover:text-orange-200" aria-label={author + "的主页"} to={href}>{byline}</Link>
    : <div className="flex items-center gap-3">{byline}</div>;
}

function Body({ id }: { id: number }) {
  const { appToken } = useSession();
  const { value, error } = useResource<{
    post: { body: string; externalURL?: string };
  }>("/api/posts/" + id, appToken);
  useEffect(()=>{
    if(!value||new URLSearchParams(location.search).get("embed")==="ios")return;
    const timer=setTimeout(()=>recordView("article"),250);
    return ()=>clearTimeout(timer);
  },[id,!!value]);
  if (!value) return <p>{error || "正在加载文章…"}</p>;
  const { body, externalURL } = value.post;
  return (
    <div className="article-copy mt-7 mb-8">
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
function relativeTime(raw: string) {
  const date = new Date(raw.includes("T") ? raw : raw.replace(" ", "T") + "Z");
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return minutes + " 分钟";
  if (minutes < 1440) return Math.floor(minutes / 60) + " 小时";
  if (minutes < 10080) return Math.floor(minutes / 1440) + " 天";
  return displayTime(raw).split(" ")[0];
}

function Entry({
  refresh,
  item: i,
  detail = false,
  root,
  jump,
  localHighlight,
}: {
  item: Item;
  jump?: (id: number) => void;
  localHighlight?: number;
  detail?: boolean;
  root?: Item;
  refresh: (result?: Publication) => void;
}) {
  const comment = !!root;
  const thread = comment || detail;
  const isAuthor = root && (root.orgKind
    ? i.orgKind === root.orgKind && root.orgId === i.orgId
    : !!root.userId && root.userId === i.userId);
  const { user, adminToken, appToken } = useSession();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const highlighted = comment && (localHighlight ?? Number(searchParams.get("focus") || location.state?.publishedReply)) === i.id;
  const row = useRef<HTMLElement>(null);
  useEffect(() => {
    if (highlighted && !localHighlight) row.current?.scrollIntoView({ block: "center" });
  }, [highlighted]);
  const avatarUrl =
    !adminToken && user?.id && user.id === i.userId
      ? user.avatarUrl
      : i.avatarUrl;
  const author =
    !adminToken && user?.id && user.id === i.userId
      ? user.displayName || i.author
      : i.author;
  const reading = detail && !!i.article;
  const username = i.labelUsername;
  const href = i.orgKind === "label" && username
    ? "/labels/" + encodeURIComponent(username)
    : i.orgKind
    ? "/community/org" + i.orgKind + "/" + i.orgId
    : i.userId
      ? "/community/profile/" + i.userId
      : null;
  const name = <b className="font-semibold">{author}</b>;
  const topic = i.topic && (
    <Link className="inline-flex max-w-full items-center gap-1 text-sm text-orange-300 hover:text-orange-200"
      to={"/community/topic/" + encodeURIComponent(i.topic)}>
      {detail ? "#" : "›"} {i.topic}{detail && <ChevronRight size={14} />}
    </Link>
  );
  const content = (
    <>
      {i.title && <h2 className="mt-2 text-xl font-bold">{i.title}</h2>}
      <p className={"whitespace-pre-wrap text-stone-100 " + (
        comment ? "mt-0.5 text-[15px] leading-[1.55]" :
        detail ? "mt-2.5 text-[17px] leading-[1.65]" : "mt-1.5 leading-7"
      )}>
        {i.mentions?.length ? <MentionBody text={i.text} mentions={i.mentions}
          post={detail || comment || i.state ? undefined : "/community/item/"+(i.parent ?? i.id)+(i.parent?"?focus="+i.id:"")} /> : i.text || i.summary}
      </p>
    </>
  );
  return (
    <article
      ref={row}
      id={comment ? "reply-" + i.id : undefined}
      className={
        (highlighted ? "community-target bg-orange-400/10 " : "") +
        "grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 border-b border-white/[.09] [overflow-wrap:anywhere] " +
        (comment ? "pt-3.5 pb-0.5" : detail ? "pt-3 pb-1.5" : "pt-5 pb-3 sm:gap-x-4")
      }
    >
      {comment && i.pinned && (
        <div className="col-span-2 mb-2 flex items-center gap-2 pl-3.5 text-[13px] text-stone-400">
          <Pin size={14} className="rotate-45" />已置顶
        </div>
      )}
      {reading ? (
        <header className="col-span-2 pb-5 pt-1 sm:pt-4">
          <h2 className="text-[1.7rem] font-extrabold leading-[1.3] tracking-tight text-balance sm:text-4xl">{i.title}</h2>
          <div className="mt-5 flex items-center gap-3">
            <ArticleByline i={i} author={author} href={href} avatarUrl={avatarUrl} />
          </div>
        </header>
      ) : <>
      <span className={"grid place-items-center rounded-full bg-orange-300/10 text-orange-200 " +
        (comment ? "row-span-2 size-8 text-sm" : detail ? "size-11" : "row-span-2 size-10")}>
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
        <div className={"flex flex-wrap items-center " + (thread ? "gap-x-1.5" : "gap-x-2") +
          (comment ? " min-h-6 text-[15px]" : detail ? " min-h-11" : "")}>
          {href ? <Link className="hover:underline" to={href}>{name}</Link> : name}
          {detail && !!i.writer && <BadgeCheck aria-label="认证作者" size={15} className="fill-orange-400 text-[#171412]" />}
          {isAuthor ? (
            <small className="text-xs font-medium text-orange-300">楼主</small>
          ) : !thread && !!i.writer && (
            <small className="rounded bg-orange-400/10 px-1.5 py-0.5 text-[11px] text-orange-200">作者</small>
          )}
          {!detail && topic}
          <time className={(thread ? "text-[13px]" : "ml-auto text-xs") + " tabular-nums text-stone-400"}
            title={displayTime(i.created)}>
            {thread ? relativeTime(i.created) : displayTime(i.created)}
          </time>
          {!detail && <div className={thread ? "ml-auto -mr-2" : ""}>
            <More item={i} refresh={refresh} canPin={root?.canPin} />
          </div>}
        </div>
      </div>
      </>}
      <div className={detail ? "col-span-2 min-w-0" : "col-start-2 min-w-0"}>
        {!comment && i.parent && i.parentPreview && (
          <Link
            className="block text-sm text-stone-400 my-2 pl-3 border-l-2 border-white/15"
            state={{ fromFeed: true }}
            to={"/community/item/" + i.parent + (i.state ? "" : "?focus=" + i.id)}
          >
            {i.parentPreview}
          </Link>
        )}
        {i.replyName && (comment && i.replyTo ? (
          <button className="inline-flex max-w-full items-center text-[13px] text-stone-400 hover:text-orange-200"
            onClick={() => jump?.(i.replyTo!)}>
            <span className="truncate">回复 @{i.replyName}</span><ChevronRight size={13} />
          </button>
        ) : <small>回复 @{i.replyName} </small>)}
        {i.mention && (
          <Link
            className="text-orange-200"
            to={"/community/profile/" + i.mention.id}
          >
            @{i.mention.name}
          </Link>
        )}
        {reading ? null : detail || comment || i.state || i.mentions?.length ? (
          content
        ) : (
          <Link
            className="block"
            state={{ fromFeed: true }}
            to={
              "/community/item/" +
              (i.parent ?? i.id) +
              (i.parent ? "?focus=" + i.id : "")
            }
          >
            {content}
          </Link>
        )}
        {i.cover && (
          <img
            className={reading ? "mx-auto max-h-[70vh] w-full cursor-zoom-in rounded-xl object-contain" : "mt-3 max-h-96 rounded-xl object-contain"}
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
        {reading && i.summary && i.summary !== i.title && (
          <p className="mt-6 border-l-[3px] border-orange-500 pl-4 text-base leading-[1.85] text-stone-300">{i.summary}</p>
        )}
        {detail && i.article && <Body id={i.article} />}
        {!i.state && i.images.length > 0 && (
          <div
            className={
              "mt-3 grid gap-1.5 " +
              (i.images.length >= 5 ? "grid-cols-3" : i.images.length > 1 ? "grid-cols-2" : "justify-items-start")
            }
          >
            {i.images.map((url, index) => (
              <button
                type="button"
                key={url}
                aria-label={"查看配图 " + (index + 1)}
                className={comment ? "min-w-0 max-w-[min(100%,26rem)] cursor-zoom-in" : "min-w-0 cursor-zoom-in"}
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
                  src={thread && i.images.length === 1 ? url : url.replace(".jpg", "-thumb.jpg")}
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
              state={{ fromFeed: true }}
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
        {i.venueName && (
          <Link
            className="block py-2 text-orange-200"
            to={"/community/orgvenue/" + i.venue}
          >
            场地 · {i.venueName} ↗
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
        {i.state ? (
          <ReviewStatus key={user?.id} item={i} refresh={refresh} />
        ) : (
          <Interactions
            key={i.id + ":" + appToken + ":" + i.created}
            item={i}
            detail={detail}
            onReply={refresh}
          />
        )}
        {detail && topic && <div className="mt-1 border-t border-white/[.08] pt-2 pb-1">{topic}</div>}
      </div>
    </article>
  );
}
function fullThread(search: string) {
  const query = new URLSearchParams(search);
  query.delete("focus");
  query.delete("before");
  return { search: query.toString() };
}

const sorts = { relevant: "最相关", latest: "最新", oldest: "最早" } as const;
type ReplyOrder = keyof typeof sorts;

function ThreadReplies({ root, focus, cursor, onReply }: {
  root: Item;
  focus: number;
  cursor: number;
  onReply: (result?: Publication) => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const requested = new URLSearchParams(location.search).get("sort");
  // Older links use chronological comment ids. Never send those as a ranked cursor.
  const order: ReplyOrder = focus || cursor ? "latest"
    : requested === "latest" || requested === "oldest" ? requested : "relevant";
  function changeOrder(order: string) {
    const params = new URLSearchParams(fullThread(location.search).search);
    if (order === "relevant") params.delete("sort");
    else params.set("sort", order);
    navigate({ search: params.toString() }, { replace: true, state: { ...location.state, publishedReply: undefined } });
  }
  return (
    <>
      {(root.comments > 0 || !!focus || !!cursor) && <div className="flex min-h-12 items-center justify-between gap-3 border-b border-white/10">
        {focus || cursor ? (
          <Link className="py-3 text-sm font-semibold text-orange-200" replace
            state={location.state} to={fullThread(location.search)}>
            查看全部回复
          </Link>
        ) : (
          <label className="relative inline-flex min-h-11 items-center gap-1 text-[15px] font-semibold focus-within:text-orange-200 hover:text-orange-200">
            {sorts[order]} <ChevronDown size={16} className="text-stone-400"/>
            <select aria-label="回复排序" className="absolute inset-0 w-full cursor-pointer opacity-0"
              value={order} onChange={event => changeOrder(event.target.value)}>
              {Object.entries(sorts).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        )}
        <h2 className="text-[13px] tabular-nums text-stone-400">{root.comments} 条回复</h2>
      </div>}
      <Pages onReply={onReply} focus={focus} key={[root.id, order, focus, cursor, location.state?.publishedReply].join(":")}
        mode="comments" id={root.id} initial={cursor} order={order} root={root}/>
    </>
  );
}

// Keep success feedback out of individual rows: replacing a row during a
// refresh shouldn't hide its confirmation or stack two notices on top of it.
function usePublicationNotice(detail = false) {
  const [posted, setPosted] = useState<Publication>();
  useEffect(() => {
    if (!posted) return;
    const timer = window.setTimeout(() => setPosted(undefined), 2300);
    return () => window.clearTimeout(timer);
  }, [posted]);
  const notice = posted && createPortal(
    <div className="publication-notice" data-detail={detail} role="status" key={posted.id}>
      <span><Check aria-hidden size={15} strokeWidth={3} /></span>
      {posted.reply ? "已回复" : "已发布引用"}
    </div>,
    document.body,
  );
  return { notice, setPosted };
}

export default function Community() {
  const { mode = "latest", value = "0" } = useParams();
  const [params] = useSearchParams();
  const { appToken } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const cursor = Number(params.get("before")) || 0;
  const detail = mode === "item";
  const { notice, setPosted } = usePublicationNotice(detail);
  const focus = Number(params.get("focus")) || 0;
  const special = ["blocked", "inbox", "fans", "follows", "likes"].includes(
    mode,
  );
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
  const scanning = mode === "mine" && !!appToken &&
    !!feed.value?.items.some(i => i.state === "pending" && i.reason === "自动审核中");
  const attempts = useRef(0);
  useEffect(() => {
    attempts.current = 0;
  }, [mode, cursor, appToken, scanning]);
  useEffect(() => {
    if (!scanning || feed.refreshing) return;
    const delay = [3, 5, 10, 15, 30][attempts.current];
    if (!delay) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      timer = window.setTimeout(() => {
        if (document.visibilityState !== "visible") return;
        attempts.current++;
        feed.refresh();
      }, delay * 1000);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [scanning, feed.refreshing, feed.refresh]);
  // Older shared links may point at the reply itself. Only the parent has
  // a comments collection, so redirect before mounting the replies loader.
  const target = detail ? feed.value?.items[0] : undefined;
  if (target?.parent) return (
    <Navigate replace state={location.state}
      to={"/community/item/" + target.parent + "?focus=" + target.id} />
  );
  function reload(result?: Publication) {
    if (result) setPosted(result);
    if (detail && result?.reply) {
      // Bring the new reply into view even on a large or ranked thread.
      const params = new URLSearchParams(fullThread(location.search).search);
      if (result.nested) params.set("focus", String(result.id));
      else params.set("sort", "latest");
      navigate({search: params.toString()}, {replace: true, state: {...location.state, publishedReply: result.id}});
    } else if (!result && detail && (focus || cursor)) navigate(fullThread(location.search), { replace: true, state: location.state });
    if (result || mode === "mine") feed.refresh();
    else feed.retry();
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
  const feedTab = tabs.some(([key]) => key === mode);
  // Reserve the desktop column before data arrives, including the topics
  // tab. Otherwise the entire header jumps sideways during every switch.
  const sideColumn = !detail && !special && mode !== "mine";
  const sideTopics = sideColumn && mode !== "topics" && !!feed.value?.topics.length;
  const profile = ["profile", "authored", "originals", "shares", "replies"].includes(mode);
  const download = import.meta.env.VITE_CATBEER_APP_URL;
  return (
    <main className={"min-h-dvh bg-[#0e0c0b] text-white " + (detail
      ? "pb-[calc(6rem+env(safe-area-inset-bottom))] pt-[calc(3.25rem+env(safe-area-inset-top))] sm:pt-20"
      : "pb-16 pt-[calc(4rem+env(safe-area-inset-top))] sm:pt-20")}>
      {notice}
      <div
        className={
          "mx-auto grid items-start gap-10 px-4 " +
          (sideColumn
            ? "max-w-[724px] lg:max-w-5xl lg:grid-cols-[minmax(0,1fr)_244px]"
            : "max-w-[724px]")
        }
      >
        <section className="min-w-0">
          {!detail && <header className="flex items-center justify-between gap-4 pb-2 sm:pb-4">
            <h1 className="hidden sm:flex items-center gap-2.5 text-2xl font-semibold">
              <AudioLines className="text-orange-400" size={26} />
              社区
            </h1>
            <div className="min-w-0 flex-1 sm:max-w-[25rem]">
              <HubBar />
            </div>
          </header>}
          <div data-profile-feed={profile || undefined} className={"sm:rounded-2xl sm:border sm:border-white/10 sm:bg-[#171412] sm:px-6" + (detail ? " sm:pb-6" : "")}>
            {feedTab ? (
              <CommunityTabs label="社区内容" tabs={tabs} active={mode}
                render={(key, label, selected) => (
                  <Link
                    aria-current={selected ? "page" : undefined}
                    key={key}
                    className={
                      "py-3.5 text-center font-semibold transition-colors hover:text-white " +
                      (selected ? "" : "text-white/50")
                    }
                    to={"/community/" + key}
                  >
                    {label}
                  </Link>
                )} />
            ) : detail ? (
              <header className="grid h-12 grid-cols-[1fr_auto_1fr] items-center sm:h-14">
                {location.state?.fromFeed ? (
                  <button aria-label="返回" className="flex size-11 items-center" onClick={() => navigate(-1)}>
                    <ArrowLeft size={21}/>
                  </button>
                ) : (
                  <Link aria-label="返回社区" className="flex size-11 items-center" to="/community">
                    <ArrowLeft size={21}/>
                  </Link>
                )}
                <h1 className="font-semibold">{target?.article ? "文章" : "讨论"}</h1>
                <div className="-mr-2.5 flex items-center justify-self-end">
                  {appToken && <Link className="grid size-11 place-items-center" to="/community/inbox" aria-label="消息">
                    <InboxBell />
                  </Link>}
                  {target && <More key={target.id} item={target} refresh={reload} />}
                </div>
              </header>
            ) : (
              <Link className="flex items-center gap-2 py-3" to="/community">
                <ArrowLeft size={17} />
                {mode === "topic" ? "# " + value : "返回社区"}
              </Link>
            )}

            {profile && <ProfileHeader key={value} id={value} mode={mode} />}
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
            {["mine", "saved"].includes(mode) && (
              <>
                <div className="my-4 flex items-center justify-between gap-4">
                  <h2 className="text-xl font-semibold">{mode === "mine" ? "审核记录" : "我的收藏"}</h2>
                  {mode === "mine" && appToken && (
                    <button type="button" className="py-2 text-sm text-orange-200 disabled:opacity-60"
                      onClick={() => { attempts.current = 0; feed.refresh(); }}
                      disabled={feed.loading || feed.refreshing}>
                      {feed.refreshing ? "刷新中…" : "刷新状态"}
                    </button>
                  )}
                </div>
                {mode === "mine" && feed.refreshError &&
                  <p role="status" className="text-sm text-orange-200">刷新失败，正在显示上次结果。请稍后重试。</p>}
              </>
            )}
            {feed.refreshError && mode !== "mine" && (
              <button type="button" onClick={feed.refresh} className="py-2 text-sm text-orange-200">
                刷新失败，点击重试
              </button>
            )}
            {special ? (
              mode === "blocked" ? (
                <Blocked />
              ) : mode === "inbox" ? (
                <Inbox />
              ) : (
                <People key={mode + value} mode={mode} id={value} />
              )
            ) : feed.loading ? (
              <p role="status" className="delayed-status py-8 text-center text-sm text-stone-400">加载中…</p>
            ) : (
              feed.error ||
              (mode === "topics" ? (
                topics
              ) : feed.value?.items.length ? (
                feed.value.items.map((i) => (
                  <Entry key={i.id} item={i} detail={detail} refresh={reload} />
                ))
              ) : (
                <p className="py-16 text-center text-stone-400">
                  {detail
                    ? "内容不可见"
                    : mode === "articles"
                      ? "暂时还没有文章"
                      : mode === "following"
                        ? "关注的人和机构还没有新动态"
                        : mode === "mine"
                          ? "没有待审或退回的内容。通过后可在发布身份的主页查看。"
                          : "暂无内容"}
                </p>
              ))
            )}
            {target && (
              <ThreadReplies key={appToken} root={target} focus={focus} cursor={cursor} onReply={reload} />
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
export function OrgHeader({
  kind,
  id,
  compact,
  embedded,
}: {
  kind: string;
  id: string;
  embedded?: boolean;
  compact?: boolean;
}) {
  const { appToken } = useSession();
  const url = "/api/community/organizations/" + kind + "/" + Number(id);
  const { value: o, error, refresh, refreshing, refreshError } = useResource<Org>(url, appToken);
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
      refresh();
    } catch {
      setProblem("关注状态更新失败，请重试");
    } finally {
      setBusy(false);
    }
  }
  const follow = appToken ? (
    <button
      className="community-follow shrink-0 whitespace-nowrap rounded-full border border-orange-300/40 px-3 py-1.5 text-[13px] text-orange-200"
      aria-pressed={!!o.following}
      disabled={busy || refreshing}
      onClick={toggle}
    >
      {o.following ? "已关注" : "关注"}
    </button>
  ) : (
    <Link to={"/login?next=" + encodeURIComponent(compact ? "/bands/" + id : "/community/org" + kind + "/" + id)}>
      登录关注
    </Link>
  );
  if (compact) return (
    <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
      {follow}
      <span className="text-white/60">{o.fans} 位关注者</span>
      {problem && <span role="alert">{problem}</span>}
      {refreshError && <button onClick={refresh}>刷新失败，点击重试</button>}
    </div>
  );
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
        {follow}
      </div>
      {problem && <p role="alert">{problem}</p>}
      {refreshError && <button className="text-sm" onClick={refresh}>刷新失败，点击重试</button>}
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

function ReplyBranch({ item, root, refresh, jump, localHighlight }: {
  item: Item; root: Item; refresh: (result?: Publication)=>void; jump: (target:number)=>void; localHighlight?: number;
}) {
  const {appToken} = useSession();
  const [cursor, move] = useState<number|null>(null);
  const [previous, keep] = useState<Item[]>([]);
  const {value,loading,error,retry} = useResource<Feed>(cursor == null ? null :
    `/api/community/list/comments/${root.id}/${cursor}?threaded=1&branch=${item.id}&sort=oldest`,appToken);
  const entries = [...new Map([...previous,...(value?.items ?? [])].map(row=>[row.id,row])).values()];
  return <div className="ml-9 sm:ml-11">
    {entries.map(child=><Entry key={child.id} item={child} root={root} jump={jump}
      localHighlight={localHighlight} refresh={refresh}/>)}
    <div className="flex min-h-11 items-center gap-4 text-[13px] text-stone-400">
      <span className="h-px w-6 bg-current opacity-40"/>
      {cursor == null ? <button className="py-3" onClick={()=>move(0)}>展开 {item.threadCount} 条回复</button>
        : loading ? "加载中…" : error ? <button onClick={retry}>重试</button>
        : value?.next ? <button onClick={()=>{keep(entries);move(value.next)}}>查看更多回复</button> : null}
      {cursor != null && <button className="py-3" onClick={()=>{keep([]);move(null)}}>收起</button>}
    </div>
  </div>;
}

function Pages({
  mode,
  id,
  initial = 0,
  focus = 0,
  root, order,
  onReply,
}: {
  mode: string;
  id: number;
  initial?: number;
  focus?: number;
  root?: Item;
  order?: ReplyOrder;
  onReply?: (result?: Publication) => void;
}) {
  const { appToken } = useSession();
  const [cursor, move] = useState(initial);
  const [before, keep] = useState<Item[]>([]);
  const [localHighlight, highlight] = useState<number>();
  const { notice, setPosted } = usePublicationNotice();
  const navigate = useNavigate();
  const location = useLocation();
  const nextQuery = new URLSearchParams(location.search);
  const { value, loading, error, retry } = useResource<Feed>(
    `/api/community/list/${mode}/${id}/${cursor}` +
      (mode === "comments" ? "?threaded=1&" + (!cursor && focus ? "focus=" + focus : "sort=" + order) : ""),
    appToken,
  );
  if (value?.next) nextQuery.set("sectionBefore", String(value.next));
  const items = [
    ...new Map(
      [...before, ...(value?.items ?? [])].map((i) => [i.id, i]),
    ).values(),
  ];
  function jump(target: number) {
    if (document.getElementById("reply-" + target)) {
      highlight(target);
      document.getElementById("reply-" + target)?.scrollIntoView({ block: "center" });
    } else {
      const query = new URLSearchParams(location.search);
      query.delete("before");
      query.set("focus", String(target));
      navigate({ search: query.toString() }, { replace: true, state: location.state });
    }
  }
  return (
    <>
      {notice}
      {items.map((i) => (
        <div key={i.id} className={i.nested ? "ml-9 sm:ml-11" : "contents"}>
        <Entry
          key={i.id}
          item={i}
          root={root}
          jump={jump}
          localHighlight={localHighlight}
          refresh={onReply ?? ((result) => {
            if (result) setPosted(result);
            keep([]);
            move(0);
            retry();
          })}
        />
        {root && onReply && !focus && !!i.threadCount &&
          <ReplyBranch key={i.threadCount} item={i} root={root} refresh={onReply} jump={jump} localHighlight={localHighlight}/>}
        </div>
      ))}
      {loading ? (
        <p role="status">加载中…</p>
      ) : error ? (
        <button onClick={retry}>{error} · 重试</button>
      ) : !items.length ? (
        <p className="py-12 text-center text-sm text-stone-400">
          {mode === "comments" ? "还没有回复" : "暂无内容"}
        </p>
      ) : value?.next && mode !== "comments" ? (
        <Link className="block py-5 text-center" state={location.state} to={{search: nextQuery.toString()}}>查看更多</Link>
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
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const requested = params.get("section");
  const section = requested === "org" + kind || (kind === "band" && requested === "band") ? requested : "";
  const cursor = Number(params.get("sectionBefore"));
  const initial = Number.isSafeInteger(cursor) && cursor > 0 ? cursor : 0;
  const { appToken } = useSession();
  if (!id) return <>{children}</>;
  return (
    <>
      <div className="my-4 max-w-md text-sm">
        <CommunityTabs label="主页内容" active={section} tabs={[
          ["", "资料与演出"],
          ["org" + kind, kind === "label" ? "厂牌发布" : "官方动态"],
          ...(kind === "band" ? [["band", "乐迷讨论"]] : []),
        ]} render={(mode, label, selected) => (
          <button
            key={mode}
            aria-pressed={selected}
            className={"py-3 transition-opacity " + (selected ? "font-bold" : "opacity-65")}
            onClick={() => {
              const next = new URLSearchParams(params);
              if (mode) next.set("section", mode);
              else next.delete("section");
              next.delete("sectionBefore");
              setParams(next, {replace: true, state: location.state, preventScrollReset: true});
            }}
          >
            {label}
          </button>
        )} />
      </div>
      {!section ? (
        children
      ) : (
        <div className="max-w-2xl rounded-2xl bg-[#171412] px-5 text-white">
          {kind !== "band" && section === "org" + kind && (
            <OrgHeader kind={kind} id={String(id)} embedded />
          )}
          <Pages key={[section, id, initial, appToken].join(":")} mode={section} id={id} initial={initial} />
        </div>
      )}
    </>
  );
}
