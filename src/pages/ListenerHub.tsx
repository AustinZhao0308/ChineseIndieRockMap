import { viewArtwork } from "../components/ArtworkViewer";
import { ProfileCredits } from "../components/ProfileCredits";
import {lazy,Suspense} from "react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Avatar } from "../components/AccountAvatar";
import { useResource } from "../hooks/useResource";
import { useSession } from "../hooks/useSession";
import { genres, genrePath } from "../genres/catalog";
import { Bell, Search, Send, Share } from "lucide-react";

const Claims=lazy(()=>import("./Claims").then(m=>({default:m.Claims})))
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
export function ShareButton({ path, compact }: { path: string; compact?: boolean }) {
  const [label, set] = useState("分享");
  return (
    <button
      aria-label={label} className="inline-flex items-center gap-2 text-sm text-white/65"
      onClick={async () => {
        const url = new URL(path, location.origin).href;
        try {
          if (navigator.share) await navigator.share({ url });
          else {
            await navigator.clipboard.writeText(url);
            set("已复制");
            window.setTimeout(()=>set("分享"),1800);
          }
        } catch (e) {
          if ((e as Error).name !== "AbortError")
            window.prompt("复制链接", url);
        }
      }}
    >
      {compact ? <Send size={18}/> : <Share size={16} />}
      {!compact && label}
      {compact && label !== "分享" && <span role="status" className="absolute -translate-y-7 rounded bg-stone-800 px-2 py-1 text-xs">已复制</span>}
    </button>
  );
}
export function HubBar() {
  const { user, appToken, adminToken } = useSession();
  const navigate = useNavigate();
  const {mode, value} = useParams();
  const own = value === String(user?.id) && ["profile","originals","replies","shares","authored"].includes(mode ?? "");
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
          aria-label="搜索乐迷、动态和文章" placeholder="搜索乐迷、动态和文章"
          className="w-full min-w-0 bg-transparent py-2.5 text-sm outline-none"
        />
        <button aria-label="搜索">
          <Search size={17} />
        </button>
      </form>
      {user && appToken && !adminToken && (
        <>
          <Link to="/community/inbox" aria-label="消息">
            <Bell size={19} />
          </Link>
          {!own && <Link className="text-sm" to={"/community/profile/" + user.id}>
            我的主页
          </Link>}
        </>
      )}
    </div>
  );
}
function Editor({ p, done }: { p: Profile; done: () => void }) {
  const { appToken, retry } = useSession();
  const [draft, set] = useState({ ...p, showBands: !!p.showBands }),
    [q, query] = useState(""),
    [error, err] = useState(""),
    [busy, wait] = useState(false);
  return (
    <form
      className="space-y-4 py-5"
      onSubmit={async (e) => {
        e.preventDefault();
        wait(true);
        err("");
        try {
          if (typeof Intl.Segmenter === "function") {
            const segments = new Intl.Segmenter("zh", { granularity: "grapheme" });
            for (const [label, value, limit] of [
              ["昵称", draft.name, 30], ["城市", draft.city, 30], ["个人简介", draft.bio, 160],
            ] as const) {
              if (Array.from(segments.segment((value ?? "").trim())).length > limit)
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
        在主页公开最近喜欢的 30 支乐队
      </label>
      <p className="text-sm text-white/55">
        以上资料会公开展示，点击导航栏头像可更换照片。
      </p>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className={pill + " bg-orange-400 text-black"}>
        {busy ? "保存中…" : "保存"}
      </button>{" "}
      <button disabled={busy} type="button" className={pill} onClick={done}>
        取消
      </button>
    </form>
  );
}
export function ProfileHeader({ id, mode }: { id: string; mode: string }) {
  const { user, appToken, adminToken } = useSession(),
    r = useResource<Profile>("/api/community/person/" + id, appToken);
  const [managing,manage]=useState(false)
  const [edit, set] = useState(false);
  const p = r.value;
  if (!p) return <p>{r.error || "加载中…"}</p>;
  const self = !adminToken && p.id === user?.id;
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
        avatar={(self ? user.avatarUrl : p.avatarUrl) ?
          <button className="size-full cursor-zoom-in" aria-label="查看头像" onClick={()=>viewArtwork((self ? user.avatarUrl : p.avatarUrl)!)}>
            <Avatar name={p.name} url={self ? user.avatarUrl : p.avatarUrl} />
          </button> : <Avatar name={p.name}/> }
        city={p.city}
        writer={!!p.writer}
        identities={p.identities}
        share={<ShareButton path={"/community/profile/" + id} />}
        managing={managing}
        toggle={self && appToken ? () => {
          if (managing) r.retry();
          manage(!managing);
        } : undefined}
      />
      {self && appToken && managing && (
        <Suspense fallback="正在加载…"><Claims token={appToken}/></Suspense>
      )}
      {self && <Attendance />}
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
        {self && (
          <button onClick={() => set(true)} className={pill}>
            编辑资料
          </button>
        )}
      </div>
      {!!p.bands.length && (
        <details>
          <summary>喜欢的乐队</summary>
          <div className="flex flex-wrap gap-3 py-3">
            {p.bands.map((b) => (
              <Link key={b.id} to={"/bands/" + b.id}>
                {b.name}
              </Link>
            ))}
          </div>
        </details>
      )}
      <nav className="grid grid-cols-4 text-center border-b border-white/10">
        {[
          ["profile", "动态"],
          ["replies", "回复"],
          ["authored", "文章"],
          ["shares", "转发"],
        ].map(([m, t]) => (
          <Link
            className={
              "py-3 " +
              (m === (mode === "originals" ? "profile" : mode) ? "border-b-2 border-orange-400" : "text-white/55")
            }
            key={m}
            to={"/community/" + m + "/" + id}
          >
            {t}
          </Link>
        ))}
      </nav>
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
            to={p.kind && p.kind !== "user" ? "/community/org" + p.kind + "/" + p.id : "/community/profile/" + p.id}
          >
            <span className="grid size-9 place-items-center rounded-full bg-white/10">
              <Avatar name={p.name} url={p.avatarUrl} />
            </span>
            <span className="min-w-0 break-words">{p.name}</span>
            {mode === "follows" && <small className="ml-auto shrink-0 text-stone-400">
              {{band:"乐队", venue:"场地", label:"厂牌", user:p.writer ? "作者" : "个人"}[p.kind ?? "user"]}
            </small>}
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
  returned: "内容已退回，请在 App 查看",
  "article-returned": "文章已退回",
  "article-published": "文章已发布",
};
export function Inbox() {
  const { appToken } = useSession();
  const r = useResource<{
    items: {
      id: number;
      actor: number;
      name: string;
      kind: string;
      item: number;
      excerpt: string;
      seen: number;
    }[];
  }>("/api/community/inbox", appToken);
  const list = r.value?.items || [];
  const [error, set] = useState("");
  return (
    <section>
      <h1 className="my-4 text-xl font-bold">消息</h1>
      {list.some((n) => !n.seen) && (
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
                body: JSON.stringify({ through: list[0].id }),
              });
              if (!res.ok) throw Error();
              r.retry();
            } catch {
              set("未能标记已读，请重试");
            }
          }}
        >
          全部已读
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
            {n.kind === "returned" ? (
              body
            ) : (
              <Link
                to={
                  n.kind.startsWith("article")
                    ? "/studio"
                    : n.item
                      ? "/community/item/" + n.item
                      : "/community/profile/" + n.actor
                }
              >
                {body}
              </Link>
            )}
          </div>
        );
      })}
    </section>
  );
}
export function Attendance({ id }: { id?: number }) {
  const { appToken, adminToken } = useSession();
  const r = useResource<{ items: Person[] }>(
    appToken && !adminToken ? "/api/community/attended" : null,
    appToken,
  );
  const [busy, wait] = useState(false),
    [error, set] = useState("");
  if (!r.value) return <small>{r.error}</small>;
  const seen = r.value.items.some((p) => p.id === id);
  return id ? (
    <>
      <button
        disabled={busy}
        className={pill}
        onClick={async () => {
          wait(true);
          set("");
          try {
            const res = await fetch("/api/community/attended", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer " + appToken,
              },
              body: JSON.stringify({ id, enabled: !seen }),
            });
            if (!res.ok) throw Error();
            r.retry();
          } catch {
            set("保存失败，请重试");
          } finally {
            wait(false);
          }
        }}
      >
        {seen ? "✓ 已看过" : "标记看过"} · 仅自己可见
      </button>
      {error}
    </>
  ) : (
    <details>
      <summary>
        我的演出足迹 · {r.value.items.length}{" "}
        <small className="text-white/50">仅自己可见</small>
      </summary>
      {r.value.items.map((p) => (
        <Link key={p.id} className="block py-2" to={"/events/" + p.id}>
          {p.name}
        </Link>
      ))}
    </details>
  );
}
