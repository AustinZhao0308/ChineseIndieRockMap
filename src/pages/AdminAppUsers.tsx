import { Link } from "react-router-dom";
import { ResetLink } from "../components/PasswordRecovery";
import { adminFetch } from "../lib/adminFetch";
import { useSession } from "../hooks/useSession";
import { useEffect, useState } from "react";
import { Claims } from "./Claims";
import { KeyRound, Search } from "lucide-react";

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
  isOwner?:number; isPlatformAdmin: boolean;
  writer: number;
  organizations: string | null;
};

type UserPage = { users: AppUser[]; hasMore: boolean };
type Language = "zh" | "en";

const copy = {
  zh: {
    title: "用户与角色",
    search: "搜索昵称、登录名或 ID",
    nickname: "昵称",
    registeredAt: "注册时间",
    timezone: "北京时间",
    methods: "登录方式",
    password: "密码",
    reset: "重置密码",
    adminReset: "管理员请在本人的「账号与登录」中修改密码。",
    noPassword: "此账号未设置密码，无法重置。新增管理员需先设置个人账号密码。",
    noResetAccess: "当前账号无权生成重置链接。请使用平台所有者或原平台管理员账号操作。",
    apple: "Apple 登录",
    loading: "正在加载用户…",
    error: "暂时无法加载 用户。",
    empty: "暂无 用户。",
    noMatch: "没有找到匹配的用户。",
    retry: "重试",
    previous: "上一页",
    next: "下一页",
    page: (page: number) => `第 ${page} 页`,
  },
  en: {
    title: "Users and roles",
    search: "Search nickname, username or ID",
    nickname: "Nickname",
    registeredAt: "Registered",
    timezone: "UTC+8",
    methods: "Sign-in methods",
    password: "Password",
    reset: "Reset password",
    adminReset: "Admins can change their own password in Account settings.",
    noPassword: "No password to reset. An account password is required for admin access.",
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
const tagClass =
  "wrap-anywhere rounded-md bg-white/[0.07] px-2 py-1 text-xs text-white/80";
const buttonClass =
  "rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/85 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-orange-400 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

export default function AdminAppUsers({
  token,
  language,
}: {
  token: string;
  language: Language;
}) {
  const [nickname, setNickname] = useState("");
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<UserPage | "error" | null>(null);
  const [pending, setPending] = useState(true);
  const t = copy[language];
  const query = nickname.trim();

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setResult((old) => (old === "error" ? null : old));
    const timeout = window.setTimeout(() => {
      controller.abort();
      setResult("error");
      setPending(false);
    }, 20000);
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, page: String(page) });
        const response = await fetch(`/api/admin/app-users?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("App user request failed");
        const data: UserPage = await response.json();
        if (!Array.isArray(data?.users)) throw new Error("Missing users");
        if (!controller.signal.aborted) setResult(data);
      } catch {
        if (!controller.signal.aborted) setResult("error");
      } finally {
        window.clearTimeout(timeout);
        if (!controller.signal.aborted) setPending(false);
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [token, query, page, attempt]);

  const [selected, select] = useState<AppUser>();
  const { user: actor } = useSession();
  const [saving, save] = useState(false);
  const [notice, say] = useState("");
  const refresh = () => setAttempt((n) => n + 1);
  function resetRestriction(user: AppUser) {
    if (user.isPlatformAdmin || user.isOwner) return t.adminReset;
    if (!user.hasPassword) return t.noPassword;
    if (actor?.role !== "admin" || actor.personalAdmin) return t.noResetAccess;
    return "";
  }
  function openAccount(user: AppUser, reset = false) {
    say("");
    select(user);
    requestAnimationFrame(() => {
      const target = document.getElementById(reset ? "admin-reset-" + user.id : "admin-claims");
      target?.scrollIntoView({ block: reset ? "center" : "start" });
      if (reset) target?.focus({ preventScroll: true });
    });
  }
  async function update(person: AppUser, platform: boolean) {
    const revoke = platform ? person.isPlatformAdmin : !!person.writer;
    const role = platform ? "平台管理员" : "作者";
    if (
      saving ||
      !confirm(
        "确认" +
          (revoke ? "撤销" : "授予") +
          person.nickname +
          " (#" +
          person.id +
          ") 的" +
          role +
          "权限？" +
          (platform && !revoke ? "该用户将可管理全站内容及用户。" : ""),
      )
    )
      return;
    save(true);
    say("");
    const action = revoke ? "revoke" : "grant";
    try {
      const res = await adminFetch(
        platform ? "/api/admin/platform" : "/api/moderation",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(
            platform
              ? { action, userId: person.id }
              : { kind: action, id: person.id },
          ),
        },
      );
      if (!res.ok)
        throw Error(
          (await res.json().catch(() => null))?.error || "操作失败，请刷新重试",
        );
      say(role + "权限已更新");
      refresh();
    } catch (e) {
      say((e as Error).message);
    } finally {
      save(false);
    }
  }
  const data = result === "error" ? null : result;
  const person = data?.users.find((row) => row.id === selected?.id);
  const resetNote = person && resetRestriction(person);
  const accountName = person?.username && person.username !== person.nickname
    ? `${person.nickname} (@${person.username})`
    : person?.nickname ?? "";
  return (
    <section
      className="overflow-hidden rounded-xl border border-white/10 bg-[#181513]"
      aria-labelledby="app-user-list-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4">
        <h2 id="app-user-list-title" className="text-lg font-semibold">
          {t.title}
        </h2>
        <label className="relative min-w-40 flex-1 sm:max-w-64">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/50"
            aria-hidden="true"
          />
          {pending && data && (
            <span role="status" className="sr-only">
              {t.loading}
            </span>
          )}
          <input
            type="search"
            value={nickname}
            maxLength={100}
            onChange={(event) => {
              select(undefined);
              setNickname(event.target.value);
              setPage(0);
            }}
            placeholder={t.search}
            aria-label={t.search}
            className="w-full rounded-lg border border-white/10 bg-black/30 py-2 pl-9 pr-3 text-sm text-white placeholder:text-white/45 focus:border-orange-400 focus:outline-none"
          />
        </label>
      </div>
      <div
        className="px-4 scroll-mt-20 min-[960px]:scroll-mt-2"
        id="admin-claims"
      >
        {person && (
          <div className="my-4 space-y-3 rounded-xl bg-white/[.035] p-4 text-sm">
            <div className="flex items-center justify-between gap-3">
              <b className="wrap-anywhere">
                {accountName} · #{person.id}
              </b>
              <button className={buttonClass} onClick={() => select(undefined)}>
                收起
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                className={buttonClass}
                disabled={saving || pending}
                onClick={() => update(person, false)}
              >
                {person.writer ? "撤销作者" : "开通作者"}
              </button>
              {!actor?.personalAdmin && (
                <button
                  className={buttonClass}
                  disabled={
                    saving ||
                    pending ||
                    !!person.isOwner || (!person.isPlatformAdmin && !person.hasPassword)
                  }
                  onClick={() => update(person, true)}
                >
                  {person.isPlatformAdmin ? "撤销管理员关联" : "授予平台管理员"}
                </button>
              )}
            </div>
            <div
              id={"admin-reset-" + person.id}
              role="group"
              aria-label={t.reset + " · " + accountName + " #" + person.id}
              tabIndex={-1}
              className="space-y-2 border-t border-white/10 pt-3 focus:rounded-lg focus:outline-2 focus:outline-offset-4 focus:outline-orange-300/50"
            >
              <h3 className="flex items-center gap-1.5 font-medium">
                <KeyRound size={15} aria-hidden />{t.reset}
              </h3>
              {resetNote ? (
                <p className="text-xs text-stone-400">{resetNote}</p>
              ) : (
                <ResetLink
                  key={person.id}
                  id={person.id}
                  name={accountName}
                  token={token}
                  disabled={saving || pending}
                />
              )}
            </div>
            {notice && (
              <p role="status" className="text-orange-200">
                {notice}
              </p>
            )}
          </div>
        )}
        <Claims
          key={person?.id || 0}
          token={token}
          changed={refresh}
          admin
          user={person}
        />
      </div>
      {result === null && (
        <p role="status" className="p-8 text-center text-sm text-white/60">
          {t.loading}
        </p>
      )}
      {result === "error" && (
        <div className="flex flex-wrap items-center justify-center gap-3 p-8 text-sm">
          <p role="alert" className="text-red-300">
            {t.error}
          </p>
          <button
            type="button"
            className={buttonClass}
            onClick={() => setAttempt((value) => value + 1)}
          >
            {t.retry}
          </button>
        </div>
      )}
      {!pending && data?.users.length === 0 && (
        <p role="status" className="p-8 text-center text-sm text-white/60">
          {query ? t.noMatch : t.empty}
        </p>
      )}
      {data && data.users.length > 0 && (
        <div
          className="overflow-x-auto aria-busy:opacity-65"
          aria-busy={pending}
          role="region"
          aria-label={t.title}
          tabIndex={0}
        >
          <table className="w-full table-fixed text-left text-sm sm:table-auto">
            <thead className="border-b border-white/10 bg-black/20 text-xs font-medium text-white/65">
              <tr>
                <th
                  scope="col"
                  className="w-[32%] px-2.5 py-3 sm:w-auto sm:px-4"
                >
                  {t.nickname}
                </th>
                <th
                  scope="col"
                  className="w-[36%] px-2.5 py-3 sm:w-auto sm:px-4"
                >
                  {language === "zh" ? "最近活跃" : "Last active"}{" "}
                  <span className="whitespace-nowrap font-normal text-white/50">
                    ({t.timezone})
                  </span>
                </th>
                <th scope="col" className="hidden px-4 py-3 sm:table-cell">
                  {language === "zh" ? "近 7 天活跃" : "Last 7 days"}
                </th>
                <th
                  scope="col"
                  className="w-[32%] px-2.5 py-3 sm:w-auto sm:px-4"
                >
                  {t.methods}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.07]">
              {data.users.map((user) => (
                <tr
                  key={user.id}
                  className={
                    person?.id === user.id
                      ? "bg-orange-400/10"
                      : "hover:bg-white/[0.04]"
                  }
                >
                  <th
                    scope="row"
                    className="wrap-anywhere px-2.5 py-3 font-medium text-white sm:px-4"
                  >
                    <Link to={"/community/profile/" + user.id} className="hover:text-orange-200 hover:underline">{user.nickname}</Link>
                    <div className="mt-1 text-xs font-normal text-white/60">
                      {language === "zh"
                        ? `关注 ${user.followedPeople + user.followedOrgs}（个人 ${user.followedPeople} · 机构 ${user.followedOrgs}） · 粉丝 ${user.fans}`
                        : `Following ${user.followedPeople + user.followedOrgs} (${user.followedPeople} people · ${user.followedOrgs} organizations) · Followers ${user.fans}`}
                    </div>
                    {user.username && user.username !== user.nickname && (
                      <span className="ml-2 text-xs text-white/50">
                        @{user.username}
                      </span>
                    )}
                    <div className="mt-1 text-xs text-stone-400">
                      {[
                        user.isPlatformAdmin ? "管理员" : "",
                        user.writer ? "作者" : "",
                        user.organizations,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                    <button
                      type="button"
                      className="mt-1 block text-xs text-orange-200"
                      disabled={pending || saving}
                      onClick={() => openAccount(user)}
                    >
                      管理账号 · #{user.id}
                    </button>
                  </th>
                  <td className="px-2.5 py-3 tabular-nums text-white/70 sm:whitespace-nowrap sm:px-4">
                    <div className="mb-1 sm:hidden">
                      <Activity user={user} language={language} />
                    </div>
                    {user.lastSeen
                      ? dateFormats[language].format(new Date(user.lastSeen))
                      : "—"}
                    <div className="mt-1 text-xs text-white/50">
                      {t.registeredAt} ·{" "}
                      {user.registeredAt &&
                      Number.isFinite(Date.parse(user.registeredAt)) ? (
                        <time dateTime={user.registeredAt}>
                          {dateFormats[language].format(
                            new Date(user.registeredAt),
                          )}
                        </time>
                      ) : (
                        "—"
                      )}
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell">
                    <Activity user={user} language={language} />
                  </td>
                  <td className="px-2.5 py-3 sm:px-4">
                    <span className="flex flex-wrap gap-1.5">
                      {user.hasPassword && (
                        <span className={tagClass}>{t.password}</span>
                      )}
                      {user.hasApple && (
                        <span className={tagClass}>{t.apple}</span>
                      )}
                      {!!user.hasPhone && (
                        <span className={tagClass}>
                          {language === "zh" ? "手机" : "Phone"}
                        </span>
                      )}
                      {!user.hasPhone &&
                        !user.hasPassword &&
                        !user.hasApple && (
                          <span className="text-white/60">—</span>
                        )}
                    </span>
                    {!resetRestriction(user) && (
                      <button
                        type="button"
                        className="mt-1 inline-flex min-h-8 items-center gap-1 text-xs text-orange-200 hover:underline focus-visible:outline-orange-400 disabled:opacity-50"
                        disabled={pending || saving}
                        onClick={() => openAccount(user, true)}
                      >
                        <KeyRound className="hidden sm:block" size={13} aria-hidden />
                        {t.reset}<span className="sr-only"> · {user.nickname} #{user.id}</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(page > 0 || data?.hasMore) && (
        <div className="flex items-center justify-end gap-3 border-t border-white/10 p-4">
          <span className="mr-auto text-sm text-white/60">
            {t.page(page + 1)}
          </span>
          <button
            type="button"
            className={buttonClass}
            disabled={pending || page === 0}
            onClick={() => setPage((value) => value - 1)}
          >
            {t.previous}
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={pending || !data?.hasMore}
            onClick={() => setPage((value) => value + 1)}
          >
            {t.next}
          </button>
        </div>
      )}
    </section>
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
