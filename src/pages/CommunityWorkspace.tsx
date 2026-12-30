import {adminFetch} from '../lib/adminFetch';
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
type Queue = {
  posts: Post[];
  users: { id: number; name: string; writer: number }[];
  rules: { word: string; action: string }[];
  pending: {
    id: number;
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
    <img className="max-h-96 rounded-lg" alt="待审核图片" src={src} />
  ) : (
    <span ref={holder} className="block min-h-44">
      加载图片…
    </span>
  );
}
function Review({ token }: { token: string }) {
  const [open, toggle] = useState(false);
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
      if (kind === "grant" || kind === "revoke") users.retry();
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
      className={action}
      disabled={busy}
      onClick={() => void submit(kind, id, version, term)}
    >
      {title}
    </button>
  );
  return (
    <>
      <Link to="/admin" className="text-stone-400">
        ← 管理后台
      </Link>
      <h1 className="my-6 text-3xl font-bold">社区审核</h1>
      <p role="status" className="text-orange-200">
        {msg}
      </p>
      <details className={card} onToggle={(e) => toggle(e.currentTarget.open)}>
        <summary>作者授权</summary>
        <input
          className={action}
          placeholder="昵称或用户编号"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {users.error && (
          <button onClick={users.retry}>{users.error} · 重试</button>
        )}
        {search === query.trim() &&
          users.value?.users.map((u) => (
            <div className="flex justify-between" key={u.id}>
              {u.name} · #{u.id}
              {u.writer
                ? btn("撤销作者", "revoke", u.id)
                : btn("开通作者", "grant", u.id)}
            </div>
          ))}
      </details>
      <details className={card}>
        <summary>关键词管理</summary>
        <input
          className={action}
          placeholder="添加关键词"
          value={word}
          onChange={(e) => setWord(e.target.value)}
        />
        {btn("屏蔽", "block", undefined, undefined, word)}
        {btn("转人工", "review", undefined, undefined, word)}
        {q?.rules.map((r) => (
          <p key={r.word}>
            {r.word} · {r.action === "block" ? "屏蔽" : "人工复核"}{" "}
            {btn("删除", "forget", undefined, undefined, r.word)}
          </p>
        ))}
      </details>
      {error ? (
        <button onClick={retry}>{error} · 重试</button>
      ) : !q ? (
        "加载中…"
      ) : (
        <>
          <h2>文章 · {q.posts.length}</h2>
          {q.posts.map((p) => (
            <article className={card} key={p.id}>
              <b>
                {p.title} · {p.sourceName}
              </b>
              <p>{p.summary}</p>
              <p>
                {[
                  p.city,
                  ...p.tags,
                  p.featuredEventId && "关联演出 #" + p.featuredEventId,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {p.externalURL && (
                <a href={p.externalURL} target="_blank" rel="noreferrer">
                  {p.externalURL} ↗
                </a>
              )}
              {p.coverImageURL && (
                <img
                  loading="lazy"
                  className="max-h-64"
                  src={p.coverImageURL}
                  alt="封面"
                />
              )}
              <div
                className="rich-content whitespace-pre-wrap"
                dangerouslySetInnerHTML={{ __html: p.body }}
              />
              {btn("审核通过并发布", "approve", p.id, p.updatedAt)}
              {btn("退回修改", "return", p.id, p.updatedAt)}
            </article>
          ))}
          <h2>动态与评论 · {q.pending.length}</h2>
          {q.pending.map((p) => (
            <article className={card} key={p.id}>
              <small>
                {p.reason} · {p.topic}
              </small>
              <p>{p.text}</p>
              {p.images.map((f) => (
                <Photo token={token} key={f.name} name={f.name} />
              ))}
              {btn("通过", "allow", p.id)}
              {btn("驳回", "reject", p.id)}
            </article>
          ))}
          <h2>举报 · {q.reports.length}</h2>
          {q.reports.map((r) => (
            <article className={card} key={r.id}>
              <Link to={"/community/item/" + (r.parent || r.item)}>
                {r.title || r.text} ↗
              </Link>
              <p>举报理由 · {r.reason}</p>
              {btn("下架", "remove", r.id)}
              {btn("忽略", "dismiss", r.id)}
            </article>
          ))}
        </>
      )}
    </>
  );
}
export default function Workspace({
  moderation,
  children,
}: {
  moderation?: boolean;
  children?: ReactNode;
}) {
  const { user, adminToken, appToken } = useSession();
  const { value, error, retry } = useResource<{ posts: Post[] }>(
    !moderation && !children && user?.canWriteArticle
      ? "/api/studio/posts"
      : null,
    appToken,
  );
  if (children && appToken && user?.canWriteArticle)
    return <div key={user.id}>{children}</div>;
  return (
    <main className="min-h-dvh bg-[#100f0e] px-5 pb-20 pt-24 text-stone-100">
      <div className="mx-auto max-w-3xl [&_h2]:my-6 [&_h2]:text-xl [&_h2]:font-bold [&_summary]:cursor-pointer">
        {moderation && adminToken ? (
          <Review token={adminToken} />
        ) : !appToken || !user?.canWriteArticle ? (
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
