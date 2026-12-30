import { Link, useParams, useSearchParams } from "react-router-dom";
import { Heart, MessageCircle, Repeat2, ArrowLeft } from "lucide-react";
import { useSession } from "../hooks/useSession";
import { useResource } from "../hooks/useResource";

type Item = {
  id: number;
  userId: number | null;
  author: string;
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
          className="rich-content"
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
function Entry({
  item: i,
  detail = false,
  comment = false,
}: {
  item: Item;
  detail?: boolean;
  comment?: boolean;
}) {
  const name = <b className="font-semibold">{i.author}</b>;
  const content = (
    <>
      {i.title && <h2 className="mt-2 text-xl font-bold">{i.title}</h2>}
      <p className="mt-1 whitespace-pre-wrap leading-relaxed text-stone-100">
        {i.text || i.summary}
      </p>
    </>
  );
  return (
    <article className="flex gap-3 border-b border-white/10 py-5 [overflow-wrap:anywhere]">
      <span
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-full bg-orange-300/10 text-orange-200"
      >
        {Array.from(i.author)[0]}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          {i.userId ? (
            <Link to={"/community/profile/" + i.userId}>{name}</Link>
          ) : (
            name
          )}
          {i.topic && (
            <Link
              className="text-sm text-orange-300"
              to={"/community/topic/" + encodeURIComponent(i.topic)}
            >
              › {i.topic}
            </Link>
          )}
          <time className="text-xs text-stone-500">
            {i.created.slice(5, 16)}
          </time>
        </div>
        {detail || comment ? (
          content
        ) : (
          <Link className="block" to={"/community/item/" + i.id}>
            {content}
          </Link>
        )}
        {i.cover && (
          <img
            className="mt-3 max-h-96 rounded-xl object-cover"
            src={i.cover}
            loading={detail ? "eager" : "lazy"}
            decoding="async"
            alt="文章封面"
          />
        )}
        {detail && i.article && <Body id={i.article} />}
        {i.images.length > 0 && (
          <div
            className={
              "mt-3 grid gap-1 overflow-hidden rounded-xl " +
              (i.images.length > 1 ? "grid-cols-2" : "")
            }
          >
            {i.images.map((url) => (
              <a href={url} key={url} target="_blank" rel="noreferrer">
                <img
                  loading="lazy"
                  className="max-h-96 h-full w-full object-cover"
                  src={detail ? url : url.replace(".jpg", "-thumb.jpg")}
                  alt="动态配图"
                />
              </a>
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
            className="mt-3 block text-sm text-orange-200"
            to={"/community/band/" + i.band}
          >
            ◎ {i.bandName} ›
          </Link>
        )}
        {!comment && (
          <Link
            className="mt-4 flex items-center gap-2 text-sm text-stone-400"
            to={"/community/item/" + i.id}
          >
            <Heart size={16} />
            {i.likes}
            <MessageCircle className="ml-3" size={16} />
            {i.comments}
            <Repeat2 className="ml-3" size={16} />
            {i.reposts}
          </Link>
        )}
      </div>
    </article>
  );
}
export default function Community() {
  const { mode = "latest", value = "0" } = useParams();
  const [params] = useSearchParams();
  const { appToken } = useSession();
  const cursor = Number(params.get("before")) || 0;
  const detail = mode === "item";
  const feed = useResource<Feed>(
    "/api/community/list/" +
      mode +
      "/" +
      encodeURIComponent(value) +
      "/" +
      (detail ? 0 : cursor),
    appToken,
  );
  const comments = useResource<Feed>(
    detail && Number(value) > 0
      ? "/api/community/list/comments/" + Number(value) + "/" + cursor
      : null,
    appToken,
  );
  const tabs = [
    ["latest", "动态"],
    ...(appToken ? [["following", "关注"]] : []),
    ["articles", "文章"],
    ["topics", "话题"],
  ];
  const next = (detail ? comments : feed).value?.next;
  const topics = (
    <div className="flex flex-wrap gap-4 py-5">
      {feed.value?.topics.map((t) => (
        <Link
          className="text-orange-200"
          key={t}
          to={"/community/topic/" + encodeURIComponent(t)}
        >
          # {t}
        </Link>
      ))}
      {feed.value && !feed.value.topics.length && "暂无话题"}
    </div>
  );
  const download = import.meta.env.VITE_CATBEER_APP_URL;
  return (
    <main className="min-h-dvh bg-[#100f0e] pb-20 pt-20 text-white">
      <div className="mx-auto grid max-w-5xl gap-14 px-4 lg:grid-cols-[minmax(0,1fr)_250px]">
        <section className="min-w-0">
          {tabs.some(([k]) => k === mode) ? (
            <nav className="flex border-b border-white/10">
              {tabs.map(([key, label]) => (
                <Link
                  key={key}
                  className={
                    "flex-1 border-b-2 py-4 text-center font-semibold " +
                    (key === mode
                      ? "border-orange-300"
                      : "border-transparent text-white/50")
                  }
                  to={"/community/" + key}
                >
                  {label}
                </Link>
              ))}
            </nav>
          ) : (
            <Link className="flex items-center gap-2 py-3" to="/community">
              <ArrowLeft size={17} />
              {mode === "topic" ? "# " + value : "返回社区"}
            </Link>
          )}
          {feed.loading
            ? "加载中…"
            : feed.error ||
              (mode === "topics" ? (
                topics
              ) : feed.value?.items.length ? (
                feed.value.items.map((i) => (
                  <Entry key={i.id} item={i} detail={detail} />
                ))
              ) : (
                <p className="py-10 text-stone-400">
                  {detail ? "内容不可见" : "暂无内容"}
                </p>
              ))}
          {detail && !!feed.value?.items.length && (
            <>
              <h3 className="mt-5 font-bold">评论</h3>
              {comments.error ||
                comments.value?.items.map((i) => (
                  <Entry key={i.id} item={i} comment />
                ))}
              {comments.value?.items.length === 0 && (
                <p className="py-4 text-stone-400">暂无评论</p>
              )}
            </>
          )}
          {next && (
            <Link className="block py-5 text-center" to={"?before=" + next}>
              查看更多
            </Link>
          )}
          <footer className="py-8 text-center text-sm text-stone-400">
            {download ? (
              <a href={download}>下载猫啤 App，发动态、参与讨论 ↗</a>
            ) : (
              "发动态、参与讨论，请使用猫啤 App"
            )}
          </footer>
        </section>
        <aside className="hidden pt-5 lg:block">
          {mode !== "topics" && (
            <>
              <h2 className="font-semibold">最近的话题</h2>
              {topics}
            </>
          )}
        </aside>
      </div>
    </main>
  );
}
