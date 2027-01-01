import { Link, useSearchParams } from "react-router-dom";
import { ResetLink } from "../components/PasswordRecovery";
import { adminFetch } from "../lib/adminFetch";
import { useSession } from "../hooks/useSession";
import { useEffect, useRef, useState } from "react";
import { useResource } from "../hooks/useResource";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { Avatar } from "../components/AccountAvatar";
import {
  Review,
  Bindings,
  type ClaimsData,
  useAdminAction,
} from "./AdminIdentities";
import {
  KeyRound,
  Search,
  X,
  ArrowUpRight,
  RefreshCw,
  ChevronRight,
  Users,
  ClipboardCheck,
  ShieldCheck,
} from "lucide-react";

type AppUser = {
  id: number;
  nickname: string;
  followedPeople: number;
  followedOrgs: number;
  fans: number;
  lastSeen: number | null;
  username: string | null;
  activity: { days: number; web: number; ios: number };
  registeredAt: string | null;
  hasPassword: boolean;
  hasApple: boolean;
  hasPhone: number;
  isOwner?: number;
  isPlatformAdmin: boolean;
  writer: number;
  avatarUrl?: string;
  identities: ClaimsData["bound"];
};

type UserPage = { total: number; users: AppUser[]; hasMore: boolean };
type Language = "zh" | "en";

const copy = {
  zh: {
    title: "用户与角色",
    search: "搜索昵称、登录名、ID 或绑定名称",
    nickname: "昵称",
    registeredAt: "注册时间",
    timezone: "北京时间",
    methods: "登录方式",
    password: "密码",
    reset: "重置密码",
    adminReset: "管理员请在本人的「账号与登录」中修改密码。",
    noPassword: "此账号未设置密码，无法重置。新增管理员需先设置个人账号密码。",
    noResetAccess:
      "当前账号无权生成重置链接。请使用平台所有者或原平台管理员账号操作。",
    apple: "Apple 登录",
    loading: "正在加载用户…",
    error: "暂时无法加载用户。",
    empty: "暂无用户。",
    noMatch: "没有找到匹配的用户。",
    retry: "重试",
    previous: "上一页",
    next: "下一页",
    page: (page: number) => `第 ${page} 页`,
  },
  en: {
    title: "Users and roles",
    search: "Search name, ID or affiliation",
    nickname: "Nickname",
    registeredAt: "Registered",
    timezone: "UTC+8",
    methods: "Sign-in methods",
    password: "Password",
    reset: "Reset password",
    adminReset: "Admins can change their own password in Account settings.",
    noPassword:
      "No password to reset. An account password is required for admin access.",
    noResetAccess: "Contact the platform owner to issue a password reset link.",
    apple: "Apple",
    loading: "Loading users…",
    error: "Users could not be loaded.",
    empty: "No Users yet.",
    noMatch: "No matching nicknames.",
    retry: "Retry",
    previous: "Previous",
    next: "Next",
    page: (page: number) => `Page ${page}`,
  },
};

const dateOptions: Intl.DateTimeFormatOptions = {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "short",
};
const dateFormats = {
  zh: new Intl.DateTimeFormat("zh-CN", dateOptions),
  en: new Intl.DateTimeFormat("en-GB", dateOptions),
};
const buttonClass =
  "rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/85 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-orange-400 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

function UserName({ u }: { u: AppUser }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-orange-300/10 font-semibold text-orange-200">
        <Avatar name={u.nickname} url={u.avatarUrl} />
      </span>
      <span className="min-w-0">
        <b className="block truncate text-[15px] text-white">{u.nickname}</b>
        <span className="mt-1 block truncate text-xs text-stone-400">
          #{u.id}
          {u.username && u.username !== u.nickname && " · @" + u.username}
        </span>
      </span>
    </span>
  );
}
function Roles({ u, en }: { u: AppUser; en: boolean }) {
  return (
    <span className="flex flex-wrap gap-1 text-xs">
      {!!(u.isOwner || u.isPlatformAdmin) && (
        <span className="inline-flex items-center gap-1 rounded bg-orange-400/10 px-2 py-1 text-orange-200">
          <ShieldCheck size={13} />
          {u.isOwner ? (en ? "Owner" : "所有者") : en ? "Admin" : "管理员"}
        </span>
      )}
      {!!u.writer && (
        <span className="rounded bg-sky-400/10 px-2 py-1 text-sky-200">
          {en ? "Author" : "作者"}
        </span>
      )}
      {!u.writer && !u.isPlatformAdmin && !u.isOwner && (
        <span className="py-1 text-stone-400">{en ? "User" : "普通用户"}</span>
      )}
    </span>
  );
}
const tabClass =
  "flex items-center justify-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-1 py-3 font-medium text-stone-400 hover:text-white aria-pressed:border-orange-400 aria-pressed:text-orange-200";
const searchClass =
  "w-full min-w-0 rounded-lg border border-white/10 bg-black/30 py-2.5 pl-9 pr-3 text-sm placeholder:text-white/40 focus:border-orange-400 focus:outline-none";
function stamp(value: number | string | null, language: Language) {
  if (!value) return "—";
  const date = new Date(value);
  return isNaN(date.getTime()) ? "—" : dateFormats[language].format(date);
}

export default function AdminAppUsers({
  token,
  language,
}: {
  token: string;
  language: Language;
}) {
  const t = copy[language],
    en = language === "en";
  const [params, setParams] = useSearchParams();
  const review = params.get("view") === "claims";
  const selected = Number(params.get("member"));
  const [q, search] = useState(""),
    [filter, choose] = useState(""),
    [page, go] = useState(0);
  const [query, setQuery] = useState("");
  const [queueSearch, find] = useState(""),
    [kind, setKind] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(q.trim());
      go(0);
    }, 200);
    return () => clearTimeout(timer);
  }, [q]);
  const users = useResource<UserPage>(
    "/api/admin/app-users?" +
      new URLSearchParams({ q: query, page: String(page), filter }),
    token,
  );
  const claims = useResource<ClaimsData>("/api/admin/claims", token);
  function refresh() {
    users.refresh();
    claims.refresh();
  }
  const action = useAdminAction(token, refresh);
  const data = users.value,
    queue = claims.value?.pending ?? [];
  const pendingCounts = new Map<number, number>();
  for (const c of queue) pendingCounts.set(c.userId, (pendingCounts.get(c.userId) ?? 0) + 1);
  const searchTerm = queueSearch.trim().toLowerCase();
  const matches = !review ? [] : queue.filter(
    (c) =>
      (!kind || kind === c.kind) &&
      [c.nickname, c.name, c.city, "#" + c.userId]
        .join(" ")
        .toLowerCase()
        .includes(searchTerm),
  );
  function param(key: string, value?: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true, preventScrollReset: true });
  }
  const loading = users.loading || users.refreshing || claims.refreshing;
  const error = review
    ? claims.error || claims.refreshError
    : users.error || users.refreshError;
  const open = (id: number) => param("member", String(id));
  const columns =
    "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 @[36rem]:grid-cols-[1.15fr_.85fr_1.1fr_1fr_auto] @[36rem]:px-5";
  return (
    <section className="rounded-2xl border border-white/10 bg-[#181513] text-sm text-stone-100">
      <div className="flex items-center gap-5 border-b border-white/10 px-4 pt-1 sm:px-5">
        <button
          className={tabClass}
          aria-pressed={!review}
          onClick={() => param("view")}
        >
          <Users size={16} />
          {en ? "Users" : "用户列表"}{" "}
          <span className="text-xs tabular-nums">{data?.total}</span>
        </button>
        <button
          className={tabClass}
          aria-pressed={review}
          onClick={() => param("view", "claims")}
        >
          <ClipboardCheck size={16} />
          {en ? "Claims" : "认领审核"}
          {claims.value && (
            <span
              className={
                "rounded-full px-1.5 text-xs tabular-nums " +
                (queue.length
                  ? "bg-orange-400 text-stone-950"
                  : "text-stone-400")
              }
            >
              {queue.length}
            </span>
          )}
          {claims.error && " !"}
        </button>
        <button
          className="ml-auto p-2 text-stone-400 hover:text-white"
          aria-label={en ? "Refresh" : "刷新"}
          disabled={loading || action.busy}
          onClick={refresh}
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 p-4 sm:px-5">
        <label className="relative min-w-0 flex-1 basis-56 sm:max-w-[26rem]">
          <Search size={16} className="absolute left-3 top-3 text-stone-400" />
          <input
            type="search"
            className={searchClass}
            maxLength={100}
            value={review ? queueSearch : q}
            onChange={(e) => (review ? find : search)(e.target.value)}
            placeholder={review ? "搜索申请人、用户 ID 或认领对象" : t.search}
            aria-label={review ? "搜索认领申请" : t.search}
          />
        </label>
        <select
          className="rounded-lg border border-white/10 bg-[#221f1c] px-3 py-2.5 text-sm"
          value={review ? kind : filter}
          aria-label={review ? "认领类型" : "用户筛选"}
          onChange={(e) => {
            if (review) setKind(e.target.value);
            else {
              choose(e.target.value);
              go(0);
            }
          }}
        >
          {(review
            ? [
                ["", "全部类型"],
                ["band", "乐队"],
                ["venue", "场地"],
                ["label", "厂牌"],
              ]
            : [
                ["", en ? "All users" : "全部用户"],
                ["admin", en ? "Admins" : "管理员"],
                ["writer", en ? "Authors" : "作者"],
                ["manager", en ? "Managers" : "有管理身份"],
                ["unbound", en ? "Unbound" : "未绑定身份"],
              ]
          ).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <span className="ml-auto text-xs text-stone-400">
          {review ? "待处理 " + matches.length + " 条" : t.timezone}
        </span>
      </div>
      {error && (
        <div role="alert" className="p-5 text-orange-200">
          {error} <button onClick={refresh}>{t.retry}</button>
        </div>
      )}
      {review ? (
        <div className="space-y-3 px-4 pb-5 sm:px-5">
          {action.notice}
          {claims.loading ? (
            <p>正在加载申请…</p>
          ) : !error && !matches.length ? (
            <p className="py-14 text-center text-stone-400">
              {queue.length ? "没有匹配的申请" : "暂无待审核的认领申请"}
            </p>
          ) : null}
          {matches.map((c) => (
            <Review
              key={c.id}
              claim={c}
              open={open}
              busy={action.busy || !!claims.refreshing || !!error}
              send={action.send}
            />
          ))}
        </div>
      ) : (
        <>
          {users.loading ? (
            <p role="status" className="py-12 text-center text-stone-400">
              {t.loading}
            </p>
          ) : data && !data.users.length ? (
            <p className="py-12 text-center text-stone-400">
              {query || filter ? t.noMatch : t.empty}
            </p>
          ) : null}
          {!!data?.users.length && (
            <div
              className={
                columns +
                " hidden border-y border-white/10 bg-black/15 py-3 text-xs text-stone-400 @[36rem]:grid"
              }
            >
              <span>{en ? "Account" : "用户"}</span>
              <span>{en ? "Roles" : "平台角色"}</span>
              <span>{en ? "Affiliations" : "绑定身份"}</span>
              <span>{en ? "Activity · 7 days" : "最近活跃 · 近 7 天"}</span>
              <span className="invisible">{en ? "Manage" : "管理"}　</span>
            </div>
          )}
          {data?.users.map((u) => {
            const ids = u.identities ?? [],
              n = pendingCounts.get(u.id) ?? 0;
            return (
              <button
                key={u.id}
                className={
                  columns +
                  " w-full border-b border-white/[.07] py-4 text-left last:border-0 hover:bg-white/[.035] focus-visible:outline-orange-300"
                }
                onClick={() => open(u.id)}
              >
                <UserName u={u} />
                <div className="col-start-1 row-start-2 flex flex-wrap gap-1 @[36rem]:col-auto @[36rem]:row-auto">
                  <Roles u={u} en={en} />
                  {n > 0 && (
                    <span className="rounded bg-amber-400/10 px-2 py-1 text-xs text-amber-300">
                      {en ? "Pending" : "待审"} {n}
                    </span>
                  )}
                </div>
                <span className="col-span-2 row-start-3 min-w-0 text-[13px] text-stone-300 @[36rem]:col-span-1 @[36rem]:row-auto">
                  {ids.slice(0, 2).map((i, k) => (
                    <span key={k} className="block truncate">
                      <span className="mr-2 text-xs text-stone-500">
                        {
                          {
                            band: en ? "Band" : "乐队",
                            venue: en ? "Venue" : "场地",
                            label: en ? "Label" : "厂牌",
                          }[i.kind]
                        }
                      </span>
                      {i.name}
                    </span>
                  ))}
                  {ids.length > 2 && (
                    <small className="text-stone-400">+{ids.length - 2}</small>
                  )}
                  {!ids.length && (
                    <span className="text-xs text-stone-500">
                      {en ? "Unbound" : "未绑定"}
                    </span>
                  )}
                </span>
                <div className="col-span-2 row-start-4 flex flex-wrap items-center gap-3 text-xs @[36rem]:col-span-1 @[36rem]:row-auto @[36rem]:block">
                  <div className="tabular-nums text-stone-300 @[36rem]:mb-1">
                    {u.lastSeen
                      ? stamp(u.lastSeen, language)
                      : en
                        ? "No visits"
                        : "暂无访问记录"}
                  </div>
                  <Activity user={u} language={language} />
                </div>
                <span className="col-start-2 row-start-1 flex items-center gap-1 text-orange-200 @[36rem]:col-auto @[36rem]:row-auto">
                  {en ? "Manage" : "管理"}
                  <ChevronRight size={14} />
                </span>
              </button>
            );
          })}
          {(page > 0 || data?.hasMore) && (
            <div className="flex items-center gap-2 p-4">
              <span className="mr-auto text-stone-400">{t.page(page + 1)}</span>
              <button
                className={buttonClass}
                disabled={page === 0 || loading}
                onClick={() => go(page - 1)}
              >
                {t.previous}
              </button>
              <button
                className={buttonClass}
                disabled={!data?.hasMore || loading}
                onClick={() => go(page + 1)}
              >
                {t.next}
              </button>
            </div>
          )}
        </>
      )}
      {selected > 0 && (
        <Member
          key={selected}
          id={selected}
          token={token}
          language={language}
          close={() => param("member")}
          changed={refresh}
        />
      )}
    </section>
  );
}

function Member({
  id,
  token,
  language,
  close,
  changed,
}: {
  id: number;
  token: string;
  language: Language;
  close: () => void;
  changed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useBodyScrollLock(true);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const [tab, setTab] = useState(0);
  const account = useResource<UserPage>(
    "/api/admin/app-users?q=%23" + id,
    token,
  );
  const claims = useResource<ClaimsData>("/api/admin/claims?user=" + id, token);
  const { user: actor } = useSession();
  const u = account.value?.users.find((u) => u.id === id),
    t = copy[language],
    en = language === "en";
  const refresh = () => {
    changed();
    account.refresh();
    claims.refresh();
  };
  const action = useAdminAction(token, refresh);
  const error =
    account.error ||
    claims.error ||
    account.refreshError ||
    claims.refreshError;
  const busy =
    action.busy || !!account.refreshing || !!claims.refreshing || !!error;
  const owner = actor?.role === "admin" && !actor.personalAdmin;
  const resetNote = !u
    ? ""
    : u.isOwner || u.isPlatformAdmin
      ? t.adminReset
      : !u.hasPassword
        ? t.noPassword
        : !owner
          ? t.noResetAccess
          : "";
  function role(platform: boolean) {
    if (!u || busy) return;
    const revoke = platform ? u.isPlatformAdmin : !!u.writer,
      name = platform ? "平台管理员" : "作者";
    if (
      !confirm(
        "确认" +
          (revoke ? "撤销" : "授予") +
          u.nickname +
          " #" +
          id +
          " 的" +
          name +
          "权限？" +
          (platform && !revoke ? "该用户将可管理全站内容和用户。" : ""),
      )
    )
      return;
    const op = revoke ? "revoke" : "grant";
    void action.send(
      platform ? { action: op, userId: id } : { kind: op, id },
      platform ? "/api/admin/platform" : "/api/moderation",
      name + "权限已更新",
    );
  }
  return (
    <dialog
      ref={dialog}
      aria-label="管理用户"
      onCancel={(e) => {
        e.preventDefault();
        if (!action.busy) close();
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-[34rem] overflow-hidden border-l border-white/10 bg-[#191715] text-sm text-stone-100 shadow-2xl backdrop:bg-black/65"
    >
      <div className="flex h-full flex-col">
        <header className="border-b border-white/10 px-5 pt-5">
          <div className="flex items-center justify-between">
            <strong>管理用户</strong>
            <button
              aria-label="关闭"
              className="p-2 hover:text-orange-300"
              disabled={action.busy}
              onClick={close}
            >
              <X size={19} />
            </button>
          </div>
          {u && (
            <div className="my-4 flex items-center gap-3">
              <UserName u={u} />
              <Link
                className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs text-orange-200"
                to={"/community/profile/" + id}
              >
                个人主页
                <ArrowUpRight size={14} />
              </Link>
            </div>
          )}
          <div className="flex gap-5">
            {(en
              ? ["Identities", "Roles", "Login"]
              : ["身份与绑定", "平台角色", "登录与安全"]
            ).map((name, i) => (
              <button
                className={tabClass}
                key={i}
                disabled={action.busy}
                aria-pressed={tab === i}
                onClick={() => {
                  setTab(i);
                  action.clear();
                }}
              >
                {name}
              </button>
            ))}
          </div>
        </header>
        {action.notice}
        <div
          key={tab}
          className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-5 pb-12"
        >
          {error && (
            <p role="alert">
              {error} <button onClick={refresh}>{t.retry}</button>
            </p>
          )}
          {!u && !error && <p>{account.loading ? t.loading : t.noMatch}</p>}
          {u &&
            tab === 0 &&
            (claims.value ? (
              <Bindings
                user={u}
                data={claims.value}
                busy={busy}
                send={action.send}
              />
            ) : (
              !error && "正在加载身份…"
            ))}
          {u && tab === 1 && (
            <>
              <Roles u={u} en={en} />
              <div className="space-y-3 border-t border-white/10 pt-4">
                <strong>作者</strong>
                <p className="text-stone-400">
                  可以撰写并提交文章，不授予后台权限。
                </p>
                <button
                  disabled={busy}
                  className={buttonClass}
                  onClick={() => role(false)}
                >
                  {u.writer ? "撤销作者" : "开通作者"}
                </button>
              </div>
              <div className="space-y-3 border-t border-white/10 pt-4">
                <strong>平台管理员</strong>
                <p className="text-stone-400">
                  可管理全站内容、用户和身份认领。
                </p>
                {u.isOwner ? (
                  "所有者权限不可撤销"
                ) : !owner ? (
                  "当前账号无权分配管理员权限"
                ) : !u.hasPassword && !u.isPlatformAdmin ? (
                  t.noPassword
                ) : (
                  <button
                    disabled={busy}
                    className={buttonClass}
                    onClick={() => role(true)}
                  >
                    {u.isPlatformAdmin ? "撤销管理员关联" : "授予平台管理员"}
                  </button>
                )}
              </div>
            </>
          )}
          {u && tab === 2 && (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-4 text-stone-400 [&_dd]:text-right [&_dd]:text-white">
                <dt>{t.methods}</dt>
                <dd>
                  {[
                    u.hasPassword && t.password,
                    u.hasApple && t.apple,
                    !!u.hasPhone && (en ? "Phone" : "手机"),
                  ]
                    .filter(Boolean)
                    .join(" · ") || "—"}
                </dd>
                <dt>
                  {t.registeredAt} · {t.timezone}
                </dt>
                <dd>{stamp(u.registeredAt, language)}</dd>
                <dt>{en ? "Last active" : "最近活跃"}</dt>
                <dd>{stamp(u.lastSeen, language)}</dd>
                <dt>近 7 天活跃</dt>
                <dd>
                  <Activity user={u} language={language} />
                </dd>
                <dt>关注 / 粉丝</dt>
                <dd>
                  个人 {u.followedPeople} · 机构 {u.followedOrgs} / {u.fans}
                </dd>
              </dl>
              <div className="space-y-3 border-t border-white/10 pt-4">
                <h3 className="flex items-center gap-2 font-semibold">
                  <KeyRound size={16} />
                  {t.reset}
                </h3>
                {resetNote ? (
                  <p className="text-stone-400">{resetNote}</p>
                ) : (
                  <ResetLink
                    token={token}
                    id={id}
                    name={u.nickname}
                    disabled={busy}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
function Activity({ user, language }: { user: AppUser; language: Language }) {
  const { days, web, ios } = user.activity;
  return (
    <div className="text-xs tabular-nums">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {days
            ? days + " / 7 " + (language === "zh" ? "天" : "days")
            : language === "zh"
              ? "暂无记录"
              : "No data"}
        </span>
        <span aria-hidden className="flex gap-0.5">
          {Array.from({ length: 7 }, (_, i) => (
            <span
              key={i}
              className={
                "h-2.5 w-1.5 rounded-sm " +
                (i < days ? "bg-orange-400" : "bg-white/10")
              }
            />
          ))}
        </span>
      </div>
      {days > 0 && (
        <div className="mt-1 text-white/50">
          {language === "zh" ? "网页" : "Web"} {web} · iOS {ios}
        </div>
      )}
    </div>
  );
}
