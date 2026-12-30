import {
  Inbox,
  Maximize2,
  UserRoundPen,
  ListFilter,
  RefreshCw,
  Image as ImageIcon,
} from "lucide-react";
import { adminFetch } from "../lib/adminFetch";
import { useRef, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useResource } from "../hooks/useResource";
import { useSession } from "../hooks/useSession";
type Post = {
  id: number;
  title: string;
  summary: string;
  body: string;
  state: string;
  reason: string;
  updatedAt: string;
  coverImageURL?: string;
  sourceName: string;
  externalURL?: string;
  tags: string[];
  city?: string;
  featuredEventId?: number;
};
type Identity = { id: number; name: string; kind: "band" | "label" | "venue" };
type Queue = {
  posts: Post[];
  users: {
    id: number;
    name: string;
    writer: number;
    identities?: Identity[];
  }[];
  rules: { word: string; action: string }[];
  pending: {
    id: number;
    author?: string;
    parent?: number;
    created: string;
    topic: string;
    text: string;
    reason: string;
    images: { name: string }[];
  }[];
  reports: {
    id: number;
    item: number;
    parent?: number;
    text: string;
    title: string;
    reason: string;
  }[];
};
const card = "border-t border-white/10 py-6 space-y-3 break-words";
const action =
  "inline-block mr-3 rounded-full border border-white/20 px-4 py-2 text-sm hover:border-orange-300 disabled:opacity-50";
function Photo({ token, name }: { token: string; name: string }) {
  const [src, set] = useState("");
  const holder = useRef<HTMLSpanElement>(null);
  const [visible, show] = useState(false);
  useEffect(() => {
    if (!holder.current || !("IntersectionObserver" in window)) {
      show(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          show(true);
          observer.disconnect();
        }
      },
      { rootMargin: "400px" },
    );
    observer.observe(holder.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    let disposed = false,
      url = "";
    fetch("/api/moderation/image/" + name, {
      signal: controller.signal,
      headers: { Authorization: "Bearer " + token },
    })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.blob();
      })
      .then((b) => {
        if (!disposed) set((url = URL.createObjectURL(b)));
      })
      .catch(() => {
        if (!disposed) set("error");
      });
    return () => {
      disposed = true;
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [name, token, visible]);
  return src === "error" ? (
    <p>图片加载失败，请刷新后核对</p>
  ) : src ? (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      className="relative block w-fit cursor-zoom-in"
      aria-label="查看大图"
    >
      <img
        className="max-h-[min(40dvh,360px)] rounded-lg object-contain"
        alt="待审核图片"
        src={src}
      />
      <Maximize2
        size={30}
        className="absolute bottom-2 right-2 rounded-md bg-black/60 p-2 text-white"
      />
    </a>
  ) : (
    <span ref={holder} className="block min-h-44">
      加载图片…
    </span>
  );
}
export function Review({ token }: { token: string }) {
  const [tab, setTab] = useState<keyof Queue>("pending");
  const [selected, select] = useState<number>();
  const open = tab === "users";
  const identities = useResource<{ items: Identity[] }>(
    open ? "/api/moderation/identities" : null,
    token,
  );
  const [assign, setAssign] = useState<number>();

  const panel = "min-w-0 rounded-xl border border-white/10 bg-[#181513]";
  const field =
    "min-w-0 rounded-lg border border-white/10 bg-black/40 px-3 py-2.5 text-sm outline-none focus:border-orange-400/60";

  const [search, searchFor] = useState("");
  const [query, setQuery] = useState(""),
    [word, setWord] = useState(""),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => searchFor(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const users = useResource<Pick<Queue, "users">>(
    open ? "/api/moderation?scope=users&q=" + encodeURIComponent(search) : null,
    token,
  );
  const {
    value: q,
    error,
    retry,
  } = useResource<Queue>("/api/moderation?scope=queue", token);
  async function submit(
    kind: string,
    id?: number,
    version?: string,
    term?: string,
  ) {
    const reason =
      term ??
      (["return", "reject", "remove"].includes(kind)
        ? prompt("请填写处理理由")
        : "");
    if (reason === null) return;
    setBusy(true);
    try {
      const r = await adminFetch("/api/moderation", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ kind, id, reason, version }),
      });
      if (!r.ok) throw Error((await r.json()).error);
      setMsg("处理成功");
      if (["grant", "revoke", "verify", "unverify"].includes(kind)) {
        users.retry();
        setAssign(undefined);
      }
      if (kind !== "grant") retry();
      if (term) setWord("");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  const btn = (
    title: string,
    kind: string,
    id?: number,
    version?: string,
    term?: string,
  ) => (
    <button
      className={
        "shrink-0 rounded-lg px-4 py-2.5 text-sm font-semibold transition disabled:opacity-40 " +
        (["approve", "allow"].includes(kind)
          ? "bg-[#cf682c] text-white hover:bg-[#e47736]"
          : "border border-white/10 text-white/75 hover:bg-white/10")
      }
      disabled={busy || (term !== undefined && !term.trim())}
      onClick={() => void submit(kind, id, version, term)}
    >
      {title}
    </button>
  );

  const tabs = [
    ["pending", "动态与评论"],
    ["posts", "文章"],
    ["reports", "举报"],
    ["users", "身份与授权"],
    ["rules", "关键词管理"],
  ] as const;
  const list = tab === "users" || tab === "rules" ? [] : (q?.[tab] ?? []);
  const current = list.find((item) => item.id === selected) ?? list[0];
  const empty = (text: string) => (
    <div className="flex flex-col items-center gap-3 py-20 text-white/45">
      <Inbox size={30} strokeWidth={1.4} />
      {text}
    </div>
  );
  return (
    <div className="space-y-4 text-sm text-white">
      <div
        className={
          panel +
          " grid grid-cols-[auto_auto_auto] items-center justify-between gap-x-1 px-3 @2xl:flex @2xl:justify-start @2xl:gap-x-5 @2xl:px-4"
        }
      >
        {tabs.map(([id, label]) => {
          const Icon =
            id === "users" ? UserRoundPen : id === "rules" ? ListFilter : null;
          const count = q?.[id].length;
          return (
            <button
              key={id}
              aria-pressed={tab === id}
              onClick={() => {
                setTab(id);
                select(undefined);
                setMsg("");
              }}
              className={
                "flex items-center gap-1.5 whitespace-nowrap border-b-2 py-3 text-xs @sm:text-sm @2xl:py-3.5 font-medium transition " +
                (id === "users" ? "@2xl:ml-auto " : "") +
                (tab === id
                  ? "border-orange-400 text-orange-200"
                  : "border-transparent text-white/60 hover:text-white")
              }
            >
              {Icon ? <Icon size={16} /> : null}
              {label}
              {!Icon && count !== undefined && (
                <span
                  className={
                    "text-xs tabular-nums " +
                    (count ? "text-orange-300" : "text-white/40")
                  }
                >
                  {count === 50 ? "50+" : count}
                </span>
              )}
            </button>
          );
        })}
        <button
          aria-label="刷新"
          className="justify-self-end p-1 text-white/50 hover:text-white"
          disabled={busy}
          onClick={() => {
            setMsg("");
            open ? users.retry() : retry();
          }}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {msg && (
        <p role="status" className="text-orange-200">
          {msg}
        </p>
      )}
      {open ? (
        <div className={panel + " divide-y divide-white/10"}>
          <div className="p-4">
            <input
              className={field + " w-full max-w-md"}
              placeholder="搜索昵称或用户编号"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {users.error ? (
            <button className="p-4" onClick={users.retry}>
              {users.error} · 重试
            </button>
          ) : search !== query.trim() || !users.value ? (
            <p className="p-4">加载中…</p>
          ) : users.value.users.length ? (
            users.value.users.map((u) => (
              <div key={u.id} className="flex flex-wrap items-center gap-3 p-4">
                <span className="break-all mr-auto">
                  {u.name} <small className="text-white/50">#{u.id}</small>
                </span>
                {u.writer
                  ? btn("撤销作者", "revoke", u.id)
                  : btn("开通作者", "grant", u.id)}
                <button
                  className={action}
                  onClick={() => setAssign(assign === u.id ? undefined : u.id)}
                >
                  认证身份
                </button>
                {assign === u.id && (
                  <div className="w-full space-y-3">
                    {u.identities?.map((i) => (
                      <button
                        key={i.kind + i.id}
                        className={action}
                        disabled={busy}
                        onClick={() => {
                          if (confirm("移除 " + i.name + " 认证及管理权限？"))
                            submit(
                              "unverify",
                              u.id,
                              undefined,
                              i.kind + ":" + i.id,
                            );
                        }}
                      >
                        {i.name} ×
                      </button>
                    ))}
                    <select
                      className="block max-w-full rounded-lg bg-stone-900 p-3"
                      disabled={busy}
                      value=""
                      onChange={(e) => {
                        if (
                          e.target.value &&
                          confirm(
                            "确认将 " +
                              u.name +
                              " 公开认证为 " +
                              e.target.selectedOptions[0].text +
                              "？",
                          )
                        )
                          submit("verify", u.id, undefined, e.target.value);
                      }}
                    >
                      <option value="">
                        {identities.error || "仅展示认证，管理权限请在 App 用户中绑定"}
                      </option>
                      {identities.value?.items.map((i) => (
                        <option key={i.kind + i.id} value={i.kind + ":" + i.id}>
                          {i.kind === "band" ? "乐队成员" : i.kind==="venue"?"场地":"厂牌"} · {i.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ))
          ) : (
            empty("没有匹配的用户")
          )}
        </div>
      ) : error ? (
        <button onClick={retry}>{error} · 重试</button>
      ) : !q ? (
        <p>加载中…</p>
      ) : tab === "rules" ? (
        <div className={panel + " divide-y divide-white/10"}>
          <div className="flex flex-wrap gap-2 p-4">
            <input
              className={field + " grow basis-48"}
              placeholder="添加关键词"
              value={word}
              onChange={(e) => setWord(e.target.value)}
            />
            {btn("屏蔽", "block", undefined, undefined, word)}
            {btn("转人工", "review", undefined, undefined, word)}
          </div>
          {q.rules.length
            ? q.rules.map((r) => (
                <div key={r.word} className="flex items-center gap-3 p-4">
                  <span className="mr-auto break-all">{r.word}</span>
                  <span className="shrink-0 text-orange-200">
                    {r.action === "block" ? "屏蔽" : "人工复核"}
                  </span>
                  {btn("删除", "forget", undefined, undefined, r.word)}
                </div>
              ))
            : empty("暂未设置关键词")}
        </div>
      ) : !current ? (
        <div className={panel}>
          {empty(
            tab === "reports"
              ? "暂无待处理举报"
              : tab === "posts"
                ? "暂无待审文章"
                : "暂无待审动态或评论",
          )}
        </div>
      ) : (
        <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(15rem,29%)_minmax(0,1fr)]">
          <div
            className={
              panel +
              " overflow-hidden" +
              (list.length === 1 ? " hidden @3xl:block" : "")
            }
          >
            <h2 className="border-b border-white/10 px-4 py-3.5 font-semibold">
              {tab === "reports" ? "待处理" : "待审核"}
            </h2>
            <div className="max-h-44 divide-y divide-white/5 overflow-y-auto @3xl:max-h-[calc(100dvh-14rem)]">
              {list.map((item) => (
                <button
                  key={item.id}
                  aria-pressed={current.id === item.id}
                  className={
                    "block w-full border-l-2 p-4 text-left " +
                    (current.id === item.id
                      ? "border-orange-400 bg-orange-500/10"
                      : "border-transparent hover:bg-white/5")
                  }
                  onClick={() => {
                    select(item.id);
                    setMsg("");
                  }}
                >
                  <span className="flex items-center gap-2 text-xs text-white/55">
                    {"images" in item
                      ? item.parent
                        ? "评论"
                        : "动态"
                      : "body" in item
                        ? "文章"
                        : "举报"}{" "}
                    · #{item.id}
                    {"images" in item && !!item.images.length && (
                      <span className="ml-auto flex items-center gap-1">
                        <ImageIcon size={14} />
                        {item.images.length}
                      </span>
                    )}
                  </span>
                  <span className="my-1.5 block truncate font-semibold">
                    {"body" in item ? item.title : item.text || "图片动态"}
                  </span>
                  <span className="block truncate text-xs text-orange-200/85">
                    {item.reason || "待审核"}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <article key={tab + current.id} className={panel + " break-words"}>
            <header className="flex flex-wrap items-center gap-2 border-b border-white/10 px-5 py-4">
              <b>
                {"images" in current
                  ? current.author || "社区用户"
                  : "body" in current
                    ? "文章审核"
                    : "举报详情"}
              </b>
              <span className="text-xs text-white/45">
                #{current.id}{" "}
                {"images" in current &&
                  current.created &&
                  " · " +
                    new Date(
                      current.created.replace(" ", "T") + "Z",
                    ).toLocaleString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
              </span>
              {"images" in current && current.reason && (
                <span className="ml-auto rounded-md bg-orange-500/10 px-2 py-1 text-xs text-orange-200">
                  {current.reason}
                </span>
              )}
            </header>
            <div className="space-y-4 p-5 leading-relaxed">
              {"images" in current ? (
                <>
                  {current.topic && (
                    <span className="text-orange-200">#{current.topic}</span>
                  )}
                  {current.text && (
                    <p className="whitespace-pre-wrap text-base">
                      {current.text}
                    </p>
                  )}
                  <div
                    className={
                      current.images.length > 1
                        ? "grid grid-cols-2 gap-2"
                        : "empty:hidden"
                    }
                  >
                    {current.images.map((f) => (
                      <Photo token={token} key={f.name} name={f.name} />
                    ))}
                  </div>
                </>
              ) : "body" in current ? (
                <>
                  <b>
                    {current.title} · {current.sourceName}
                  </b>
                  {current.reason && (
                    <p className="text-orange-200">{current.reason}</p>
                  )}
                  <p>{current.summary}</p>
                  <p>
                    {[
                      current.city,
                      ...current.tags,
                      current.featuredEventId &&
                        "关联演出 #" + current.featuredEventId,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {current.externalURL && (
                    <a
                      href={current.externalURL}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {current.externalURL} ↗
                    </a>
                  )}
                  {current.coverImageURL && (
                    <img
                      loading="lazy"
                      className="max-h-64"
                      src={current.coverImageURL}
                      alt="封面"
                    />
                  )}
                  <div
                    className="rich-content whitespace-pre-wrap"
                    dangerouslySetInnerHTML={{ __html: current.body }}
                  />
                </>
              ) : (
                <>
                  <Link
                    className="text-orange-200"
                    to={"/community/item/" + (current.parent || current.item)}
                  >
                    {current.title || current.text || "查看原文"} ↗
                  </Link>
                  <p>举报理由 · {current.reason}</p>
                </>
              )}
            </div>
            <footer className="flex justify-end gap-2 border-t border-white/10 p-4">
              {"images" in current ? (
                <>
                  {btn("驳回", "reject", current.id)}
                  {btn("通过并发布", "allow", current.id)}
                </>
              ) : "body" in current ? (
                <>
                  {btn("退回修改", "return", current.id, current.updatedAt)}
                  {btn("通过并发布", "approve", current.id, current.updatedAt)}
                </>
              ) : (
                <>
                  {btn("下架", "remove", current.id)}
                  {btn("忽略", "dismiss", current.id)}
                </>
              )}
            </footer>
          </article>
        </div>
      )}
    </div>
  );
}
export default function Workspace({ children }: { children?: ReactNode }) {
  const { user, appToken } = useSession();
  const { value, error, retry } = useResource<{ posts: Post[] }>(
    !children && user?.canWriteArticle ? "/api/studio/posts" : null,
    appToken,
  );
  if (children && appToken && user?.canWriteArticle)
    return <div key={user.id}>{children}</div>;
  return (
    <main className="min-h-dvh bg-[#100f0e] px-5 pb-20 pt-24 text-stone-100">
      <div className="mx-auto max-w-3xl [&_h2]:my-6 [&_h2]:text-xl [&_h2]:font-bold [&_summary]:cursor-pointer">
        {!appToken || !user?.canWriteArticle ? (
          <p>请使用已开通作者权限的账号登录。</p>
        ) : (
          <>
            <Link
              to="/studio/new"
              className={action + " float-right bg-orange-300 text-black"}
            >
              写文章
            </Link>
            <h1 className="mb-8 text-3xl font-bold">我的文章</h1>
            {error ? (
              <button onClick={retry}>{error} · 重试</button>
            ) : value?.posts.length === 0 ? (
              "还没有稿件"
            ) : (
              value?.posts.map((p) => (
                <article key={p.id} className={card}>
                  <small className="text-orange-200">
                    {
                      {
                        draft: "草稿",
                        pending: "审核中",
                        returned: "退回修改",
                        published: "已发布",
                      }[p.state]
                    }
                  </small>
                  <h2>{p.title}</h2>
                  <p>{p.reason || p.summary}</p>
                  <Link className={action} to={"/studio/" + p.id + "/preview"}>
                    预览
                  </Link>
                  {["draft", "returned"].includes(p.state) && (
                    <Link className={action} to={"/studio/" + p.id + "/edit"}>
                      继续编辑
                    </Link>
                  )}
                </article>
              ))
            )}
          </>
        )}
      </div>
    </main>
  );
}
