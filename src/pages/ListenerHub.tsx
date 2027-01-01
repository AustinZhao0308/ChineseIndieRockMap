import { ProfileCaps, ProfileWallet } from "../components/CapWallet";
import { viewArtwork } from "../components/ArtworkViewer";
import { ProfileCredits } from "../components/ProfileCredits";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { act } from "./CommunityActions";
import { Avatar, AvatarEditor } from "../components/AccountAvatar";
import { useResource } from "../hooks/useResource";
import { useSession } from "../hooks/useSession";
import { genres, genrePath } from "../genres/catalog";
import { Bell, Search, Send, Share } from "lucide-react";

const Claims = lazy(() =>
  import("./Claims").then((m) => ({ default: m.Claims })),
);
type Person = {
  id: number;
  name: string;
  avatarUrl?: string;
  writer: number;
  following: number;
  kind?: "user" | "band" | "label" | "venue";
};
type Profile = Person & {
  bio: string;
  city: string;
  genres: string[];
  fans: number;
  follows: number;
  showBands: number;
  bands: Person[];
  identities?: { kind: string; id: number; name: string }[];
};
const pill =
  "rounded-full border border-white/15 px-4 py-2 text-sm hover:border-orange-300";
const field = "w-full rounded-xl border border-white/15 bg-white/5 p-3";
export function ShareButton({
  path,
  compact,
}: {
  path: string;
  compact?: boolean;
}) {
  const [label, set] = useState("分享");
  return (
    <button
      aria-label={label}
      className="inline-flex items-center gap-2 text-sm text-white/65"
      onClick={async () => {
        const url = new URL(path, location.origin).href;
        try {
          if (navigator.share) await navigator.share({ url });
          else {
            await navigator.clipboard.writeText(url);
            set("已复制");
            window.setTimeout(() => set("分享"), 1800);
          }
        } catch (e) {
          if ((e as Error).name !== "AbortError")
            window.prompt("复制链接", url);
        }
      }}
    >
      {compact ? <Send size={18} /> : <Share size={16} />}
      {!compact && label}
      {compact && label !== "分享" && (
        <span
          role="status"
          className="absolute -translate-y-7 rounded bg-stone-800 px-2 py-1 text-xs"
        >
          已复制
        </span>
      )}
    </button>
  );
}
export function HubBar() {
  const { user, appToken, adminToken } = useSession();
  const navigate = useNavigate();
  const { mode, value } = useParams();
  const own =
    value === String(user?.id) &&
    ["profile", "originals", "replies", "shares", "authored"].includes(
      mode ?? "",
    );
  return (
    <div className="flex items-center gap-4 py-3">
      <form
        className="flex flex-1 min-w-0 items-center rounded-full border border-white/10 bg-white/[.035] px-4 focus-within:border-orange-300/60"
        onSubmit={(e) => {
          e.preventDefault();
          const q = String(new FormData(e.currentTarget).get("q")).trim();
          if (q && q !== "." && q !== "..")
            navigate("/community/search/" + encodeURIComponent(q));
        }}
      >
        <input
          maxLength={60}
          name="q"
          aria-label="搜索乐迷、机构、动态和文章"
          placeholder="搜乐迷、机构、动态"
          className="w-full min-w-0 bg-transparent py-2.5 text-sm outline-none"
        />
        <button aria-label="搜索">
          <Search size={17} />
        </button>
      </form>
      {user && appToken && !adminToken && (
        <>
          {location.pathname !== "/community/inbox" && <Link to="/community/inbox" aria-label="消息"><InboxBell /></Link>}
          {!own && (
            <Link className="text-sm" to={"/community/profile/" + user.id}>
              我的主页
            </Link>
          )}
        </>
      )}
    </div>
  );
}
function Editor({ p, done }: { p: Profile; done: () => void }) {
  const { appToken, retry, user } = useSession();
  const [photo, changePhoto] = useState(false);
  const [draft, set] = useState({ ...p, showBands: !!p.showBands }),
    [q, query] = useState(""),
    [error, err] = useState(""),
    [busy, wait] = useState(false);
  return (
    <>
      {photo && <AvatarEditor name={p.name} close={() => changePhoto(false)} />}
      <button
        aria-label="更换头像"
        className="mt-5 flex items-center gap-4 text-sm text-orange-200"
        onClick={() => changePhoto(true)}
      >
        <span className="grid size-16 place-items-center rounded-full bg-orange-200/10">
          <Avatar name={p.name} url={user?.avatarUrl} />
        </span>
        更换头像
      </button>
      <form
        className="space-y-4 py-5"
        onSubmit={async (e) => {
          e.preventDefault();
          wait(true);
          err("");
          try {
            if (typeof Intl.Segmenter === "function") {
              const segments = new Intl.Segmenter("zh", {
                granularity: "grapheme",
              });
              for (const [label, value, limit] of [
                ["昵称", draft.name, 30],
                ["城市", draft.city, 30],
                ["个人简介", draft.bio, 160],
              ] as const) {
                if (
                  Array.from(segments.segment((value ?? "").trim())).length >
                  limit
                )
                  throw Error(label + "不能超过 " + limit + " 个字符");
              }
            }
            const res = await fetch("/api/account/profile", {
              method: "POST",
              headers: {
                Authorization: "Bearer " + appToken,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                name: draft.name,
                city: draft.city,
                bio: draft.bio,
                genres: draft.genres,
                showBands: draft.showBands,
              }),
            });
            if (!res.ok) throw Error((await res.json()).error);
            retry();
            done();
          } catch (e) {
            err((e as Error).message);
          } finally {
            wait(false);
          }
        }}
      >
        <label className="block">
          昵称
          <input
            required
            maxLength={480}
            className={field}
            value={draft.name}
            onChange={(e) => set({ ...draft, name: e.target.value })}
          />
        </label>
        <label className="block">
          城市
          <input
            maxLength={480}
            className={field}
            value={draft.city}
            onChange={(e) => set({ ...draft, city: e.target.value })}
          />
        </label>
        <label className="block">
          个人简介
          <textarea
            maxLength={2560}
            className={field}
            value={draft.bio}
            onChange={(e) => set({ ...draft, bio: e.target.value })}
          />
        </label>
        <p>喜欢的风格 · {draft.genres.length}/8</p>
        <div className="flex flex-wrap gap-2">
          {draft.genres.map((g) => (
            <button
              key={g}
              type="button"
              className={pill}
              onClick={() =>
                set({ ...draft, genres: draft.genres.filter((t) => t !== g) })
              }
            >
              {g} ×
            </button>
          ))}
        </div>
        {draft.genres.length < 8 && (
          <>
            <input
              className={field}
              placeholder="搜索风格"
              value={q}
              onChange={(e) => query(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              {genres
                .filter(
                  (g) =>
                    !draft.genres.includes(g.name) &&
                    (q.trim() ||
                      [
                        "Indie Rock",
                        "Post-Punk",
                        "Shoegaze",
                        "Math Rock",
                        "Dream Pop",
                        "Emo",
                        "Punk",
                        "Indie Pop",
                      ].includes(g.name)) &&
                    (g.name + g.zh).toLowerCase().includes(q.toLowerCase()),
                )
                .slice(0, 8)
                .map((g) => (
                  <button
                    type="button"
                    key={g.slug}
                    className={pill}
                    onClick={() => {
                      set({ ...draft, genres: [...draft.genres, g.name] });
                      query("");
                    }}
                  >
                    + {g.name}
                  </button>
                ))}
            </div>
          </>
        )}
        <label className="block">
          <input
            type="checkbox"
            checked={draft.showBands}
            onChange={(e) => set({ ...draft, showBands: e.target.checked })}
          />{" "}
          在主页展示最近关注的 30 支乐队
        </label>
        <p className="text-sm text-white/55">
          头像、昵称、城市和简介会公开展示。此设置只影响主页展示，关注列表仍可查看。
        </p>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} className={pill + " bg-orange-400 text-black"}>
          {busy ? "保存中…" : "保存"}
        </button>{" "}
        <button disabled={busy} type="button" className={pill} onClick={done}>
          取消
        </button>
      </form>
    </>
  );
}
export function CommunityTabs({ label, tabs, active, render }: {
  label: string;
  tabs: string[][];
  active: string;
  render: (key: string, label: string, selected: boolean) => ReactNode;
}) {
  const index = tabs.findIndex(([key]) => key === active);
  return (
    <nav aria-label={label} className="community-tabs border-b border-current/10">
      <span aria-hidden className="community-indicator"
        style={{ width: `${100 / tabs.length}%`, transform: `translate3d(${index * 100}%, 0, 0)` }} />
      {tabs.map(([key, title]) => render(key, title, key === active))}
    </nav>
  );
}

export function ProfileHeader({ id, mode }: { id: string; mode: string }) {
  const { user, appToken, adminToken } = useSession(),
    r = useResource<Profile>("/api/community/person/" + id, appToken);
  const navigate = useNavigate();
  const [pending, wait] = useState(false),
    [error, fail] = useState("");
  const [managing, manage] = useState(false);
  const [edit, set] = useState(false);
  const p = r.value;
  if (!p) return <p>{r.error || "加载中…"}</p>;
  const self = !adminToken && p.id === user?.id;
  const tabs = [
    ["profile", "动态"],
    ["replies", "回复"],
    ["authored", "文章"],
    ["shares", "转发"],
  ];
  const active = mode === "originals" ? "profile" : mode;
  if (self && edit)
    return (
      <Editor
        p={p}
        done={() => {
          set(false);
          r.retry();
        }}
      />
    );
  return (
    <header className="space-y-4 pt-4">
      <ProfileCredits
        name={self ? user.displayName || p.name : p.name}
        avatar={
          (self ? user.avatarUrl : p.avatarUrl) ? (
            <button
              className="size-full cursor-zoom-in"
              aria-label="查看头像"
              onClick={() =>
                viewArtwork((self ? user.avatarUrl : p.avatarUrl)!)
              }
            >
              <Avatar name={p.name} url={self ? user.avatarUrl : p.avatarUrl} />
            </button>
          ) : (
            <Avatar name={p.name} />
          )
        }
        city={p.city}
        writer={!!p.writer}
        identities={p.identities}
        share={<ShareButton path={"/community/profile/" + id} />}
        managing={managing}
        toggle={
          self && appToken
            ? () => {
                if (managing) r.retry();
                manage(!managing);
              }
            : undefined
        }
      />
      {self && appToken && managing && (
        <Suspense fallback="正在加载…">
          <Claims token={appToken} />
        </Suspense>
      )}
      {self && (
        <div className="flex flex-wrap items-center gap-4 text-sm text-white/70">
          <Link to="/community/saved">我的收藏</Link>
          <Link to="/community/mine">审核记录</Link>
          <Link to="/community/blocked">屏蔽管理</Link>
          <Attendance />
        </div>
      )}
      <p className="whitespace-pre-wrap wrap-anywhere">{p.bio}</p>
      <div className="flex flex-wrap gap-3 text-orange-200">
        {p.genres.map((t) => {
          const g = genres.find((g) => g.name === t);
          return (
            g && (
              <Link key={t} to={genrePath(g)}>
                #{t}
              </Link>
            )
          );
        })}
      </div>
      <div className="flex gap-4 items-center">
        <Link to={"/community/follows/" + id}>{p.follows} 关注</Link>
        <Link to={"/community/fans/" + id}>{p.fans} 粉丝</Link>
        {!self && (
          <button
            className={"community-follow shrink-0 whitespace-nowrap rounded-full border border-white/15 px-3 py-1.5 text-[13px] hover:border-orange-300" + (p.following ? "" : " bg-orange-400 text-black")}
            disabled={pending || r.refreshing}
            aria-pressed={!!p.following}
            onClick={async () => {
              if (!appToken) {
                navigate(
                  "/login?next=" + encodeURIComponent(location.pathname),
                );
                return;
              }
              wait(true);
              fail("");
              try {
                await act(appToken, "follow", p.id, !p.following);
                r.refresh();
              } catch (e) {
                fail((e as Error).message);
              } finally {
                wait(false);
              }
            }}
          >
            {p.following ? "已关注" : "关注"}
          </button>
        )}
        {error && <small role="alert">{error}</small>}
        {r.refreshError && <button className="text-sm" onClick={r.refresh}>刷新失败，点击重试</button>}
        {self && (
          <button onClick={() => set(true)} className={pill}>
            编辑资料
          </button>
        )}
      </div>
      {self && appToken && <ProfileWallet key={appToken} token={appToken} />}
      <ProfileCaps id={p.id} token={appToken} />
      {!!p.bands.length && (
        <details>
          <summary>关注的乐队</summary>
          <div className="flex flex-wrap gap-3 py-3">
            {p.bands.map((b) => (
              <Link key={b.id} to={"/bands/" + b.id}>
                {b.name}
              </Link>
            ))}
          </div>
        </details>
      )}
      <CommunityTabs label="个人主页内容" tabs={tabs} active={active}
        render={(m, t, selected) => (
          <Link
            aria-current={selected ? "page" : undefined}
            className={"py-3 transition-colors hover:text-white " + (selected ? "" : "text-white/55")}
            key={m}
            to={"/community/" + m + "/" + id}
          >
            {t}
          </Link>
        )} />
    </header>
  );
}
export function People({ mode, id }: { mode: string; id: string }) {
  const { appToken } = useSession(),
    [offset, set] = useState(0);
  const r = useResource<{ items: Person[]; hasMore?: boolean }>(
    "/api/community/people/" +
      mode +
      "/" +
      (mode === "search" ? "0" : id) +
      (mode === "follows" ? "?includeOrganizations=1&q=" : "?q=") +
      encodeURIComponent(id) +
      "&offset=" +
      offset,
    appToken,
  );
  return (
    <section className="py-4">
      <h2 className="font-bold text-orange-200">
        {
          { fans: "粉丝", follows: "关注", likes: "赞过的人", search: "乐迷" }[
            mode
          ]
        }
      </h2>
      {r.error ||
        r.value?.items.map((p) => (
          <Link
            key={(p.kind ?? "user") + p.id}
            className="flex gap-3 items-center py-3"
            to={
              p.kind && p.kind !== "user"
                ? "/community/org" + p.kind + "/" + p.id
                : "/community/profile/" + p.id
            }
          >
            <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-white/10">
              <Avatar name={p.name} url={p.avatarUrl} />
            </span>
            <span className="min-w-0 break-words">{p.name}</span>
            {mode === "follows" && (
              <small className="ml-auto shrink-0 text-stone-400">
                {
                  {
                    band: "乐队",
                    venue: "场地",
                    label: "厂牌",
                    user: p.writer ? "作者" : "个人",
                  }[p.kind ?? "user"]
                }
              </small>
            )}
            {mode !== "follows" && !!p.writer && " · 作者"}
          </Link>
        ))}
      {r.value?.items.length === 0 && "暂无结果"}
      {offset > 0 && (
        <button className={pill} onClick={() => set(offset - 40)}>
          上一页
        </button>
      )}
      {(r.value?.hasMore ?? r.value?.items.length === 40) && (
        <button className={pill} onClick={() => set(offset + 40)}>
          下一页
        </button>
      )}
    </section>
  );
}
const actions: Record<string, string> = {
  like: "赞了你的内容",
  reply: "回复了你",
  quote: "引用了你的动态",
  mention: "提到了你",
  follow: "关注了你",
  repost: "转发了你的动态",
  public: "内容已通过审核",
  returned: "内容已退回 · 查看原因",
  "article-returned": "文章已退回",
  "article-published": "文章已发布",
};
export function Blocked() {
  const { appToken } = useSession();
  const list = useResource<Person[]>("/api/community/blocked", appToken);
  const [error, set] = useState("");
  return (
    <section className="pb-6">
      <h2 className="my-4 text-xl font-bold">屏蔽管理</h2>
      {error || list.error || (list.value?.length === 0 && "没有屏蔽的用户")}
      {list.value?.map((p) => (
        <div className="flex justify-between py-3" key={p.id}>
          {p.name}
          <button
            className={pill}
            onClick={async () => {
              try {
                await act(appToken!, "block", p.id, false);
                list.retry();
              } catch (e) {
                set((e as Error).message);
              }
            }}
          >
            解除屏蔽
          </button>
        </div>
      ))}
    </section>
  );
}
const categories = [["all","全部"],["reply","评论"],["follow","关注"],["social","互动"],["system","系统"]] as const;

function useUnread() {
  const { appToken } = useSession();
  const { value, refresh } = useResource<{counts: Record<string,number>}>(appToken ? "/api/community/unread" : null, appToken);
  useEffect(() => {
    if (!appToken) return;
    const update = () => { if (!document.hidden) refresh(); };
    const timer = window.setInterval(update, 30000);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("inbox-read", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("inbox-read", update);
    };
  }, [appToken,refresh]);
  return value?.counts ?? {};
}

export function InboxBell() {
  const unread = Object.values(useUnread()).some(n => n > 0);
  return <span className="relative"><Bell size={20} />
    {unread && <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-red-500" title="有未读消息"/>}
  </span>;
}

export function Inbox() {
  const { appToken } = useSession();
  const [params] = useSearchParams();
  const category = categories.find(([id])=>id===params.get("category"))?.[0] ?? "all";
  const counts = useUnread();
  const before = Number(params.get("before")) || 0;
  const r = useResource<{
    next?: number;
    items: {
      replyId?: number;
      id: number;
      actor: number;
      name: string;
      kind: string;
      item: number;
      excerpt: string;
      seen: number;
    }[];
  }>(`/api/community/inbox?category=${category}&before=${before}`, appToken);
  const list = r.value?.items || [];
  const [error, set] = useState("");
  return (
    <section>
      <h1 className="my-4 text-xl font-bold">消息</h1>
      <nav aria-label="消息分类" className="mb-3 flex border-b border-white/10">
        {categories.map(([id,title])=><Link key={id} to={"?category="+id} aria-current={category===id ? "page" : undefined}
          className={"flex-1 py-3 text-center text-sm "+(id===category?"font-semibold border-b-2 border-orange-400":"text-stone-400")}>
          <span className="relative">{title}{counts[id]>0 && <span className="absolute -right-2 top-0 size-1.5 rounded-full bg-red-500" aria-label="未读"/>}</span>
        </Link>)}
      </nav>
      {before > 0 && (
        <Link className={pill} to={"?category="+category}>
          最新消息
        </Link>
      )}
      {list.length > 0 && (list.some((n) => !n.seen) || (!before && (category === "all" ? Object.values(counts).some(n=>n>0) : counts[category]>0))) && (
        <button
          className={pill}
          onClick={async () => {
            try {
              const res = await fetch("/api/community/read", {
                method: "POST",
                headers: {
                  Authorization: "Bearer " + appToken,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ through: list[0].id, category }),
              });
              if (!res.ok) throw Error();
              window.dispatchEvent(new Event("inbox-read"));
              r.retry();
            } catch {
              set("未能标记已读，请重试");
            }
          }}
        >
          {before ? "本页及更早消息已读" : category==="all" ? "全部已读" : "本栏已读"}
        </button>
      )}
      {error || r.error || (!list.length && !r.loading && "暂无消息")}
      {list.map((n) => {
        const body = (
          <>
            {!n.seen && <span className="text-orange-300">● </span>}
            {n.name} {actions[n.kind]}
            <div className="truncate text-white/50">{n.excerpt}</div>
          </>
        );
        return (
          <div className="border-b border-white/10 py-4" key={n.id}>
            <Link
              onClick={() => {
                if (!n.seen)
                  void fetch("/api/community/read", {
                    method: "POST",
                    keepalive: true,
                    headers: {
                      Authorization: "Bearer " + appToken,
                      "Content-Type": "application/json",
                    },
                    body: JSON.stringify({ id: n.id }),
                  }).then(res=>{ if(res.ok) window.dispatchEvent(new Event("inbox-read")); }).catch(() => {});
              }}
              to={
                n.kind === "returned"
                  ? "/community/mine"
                  : n.kind.startsWith("article")
                    ? "/studio"
                    : n.item
                      ? "/community/item/" +
                        n.item +
                        (n.replyId ? "?focus=" + n.replyId : "")
                      : "/community/profile/" + n.actor
              }
            >
              {body}
            </Link>
          </div>
        );
      })}
      {r.value?.next && (
        <Link className="block py-5" to={"?category="+category+"&before=" + r.value.next}>
          更早消息
        </Link>
      )}
    </section>
  );
}
type AttendanceState = "want" | "seen";
type AttendanceStop = {
  id: number;
  name: string;
  label: string;
  stop: string;
  date: string;
  state: AttendanceState | null;
  allowed: AttendanceState | null;
};
const stopLabel = (s: AttendanceStop) => [s.date.slice(0, 10), s.label].filter(Boolean).join(" · ");

export function Attendance({ id }: { id?: number }) {
  const { appToken } = useSession();
  const r = useResource<{ marks: AttendanceStop[]; options: AttendanceStop[] }>(
    appToken ? "/api/community/attended" + (id ? "?event=" + id : "") : null, appToken,
  );
  const [busy, wait] = useState(false);
  const [error, setError] = useState("");
  if (!r.value) return r.error ? <button onClick={r.retry}>{r.error} · 重试</button> : null;
  const { options, marks } = r.value;
  async function update(s: AttendanceStop, enabled: boolean) {
    wait(true);
    setError("");
    try {
      const res = await fetch("/api/community/attended", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + appToken },
        body: JSON.stringify({ id, enabled, stop: s.stop, state: enabled ? s.allowed : s.state }),
      });
      if (!res.ok) {
        const detail = await res.json().catch(() => null);
        setError(detail?.error || "保存失败，请重试");
        if (res.status === 409) r.retry();
      } else r.retry();
    } catch {
      setError("保存失败，请重试");
    } finally {
      wait(false);
    }
  }
  if (id) {
    const rows = options.filter(s => s.allowed || s.state);
    if (!rows.length) return null;
    return (
      <section className="max-w-lg px-4">
        <h3 className="text-sm text-white/60">演出足迹 · 仅自己可见</h3>
        {rows.map(s => (
          <div key={s.stop} className="flex flex-wrap items-center justify-between gap-3 py-2">
            {options.length > 1 && <span className="text-sm">{stopLabel(s)}</span>}
            <div className="flex gap-2">
              {s.state && (
                <button disabled={busy} className={pill} onClick={() => update(s, false)}>
                  {s.state === "seen" ? "✓ 已看过" : "✓ 想去"} · 取消
                </button>
              )}
              {s.allowed && s.allowed !== s.state && (
                <button disabled={busy} className={pill} onClick={() => update(s, true)}>
                  {s.allowed === "seen" ? "标记看过" : "想去"}
                </button>
              )}
            </div>
          </div>
        ))}
        {error && <small role="alert">{error}</small>}
      </section>
    );
  }
  const seen = marks.filter(s => s.state === "seen");
  const want = marks.filter(s => s.state === "want").reverse();
  return (
    <details>
      <summary className="cursor-pointer">
        我的演出足迹 · 看过 {seen.length} · 想去 {want.length}{" "}
        <small className="text-white/50">仅自己可见</small>
      </summary>
      {[...want, ...seen].map(s => (
        <Link key={s.id + "/" + s.stop} className="block py-2" to={"/events/" + s.id}>
          {s.name}
          <small className="block text-white/60">{s.state === "seen" ? "看过" : "想去"} · {stopLabel(s)}</small>
        </Link>
      ))}
    </details>
  );
}
