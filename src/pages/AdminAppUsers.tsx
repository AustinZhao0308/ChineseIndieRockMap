import { adminFetch } from "../lib/adminFetch";
import { useSession } from "../hooks/useSession";
import { useEffect, useState } from "react";
import { Claims } from "./Claims";
import { Search } from "lucide-react";

type AppUser = {
  id: number;
  nickname: string;
  registeredAt: string | null;
  hasPassword: boolean;
  hasApple: boolean;
  hasPhone: number;
  isPlatformAdmin: boolean;
  writer: number;
  organizations: string | null;
};

type UserPage = { users: AppUser[]; hasMore: boolean };
type Language = "zh" | "en";

const copy = {
  zh: {
    title: "用户与角色",
    search: "搜索昵称或用户 ID",
    nickname: "昵称",
    registeredAt: "注册时间",
    timezone: "北京时间",
    methods: "登录方式",
    password: "密码",
    apple: "Apple 登录",
    loading: "正在加载用户…",
    error: "暂时无法加载 用户。",
    empty: "暂无 用户。",
    noMatch: "没有找到匹配的昵称。",
    retry: "重试",
    previous: "上一页",
    next: "下一页",
    page: (page: number) => `第 ${page} 页`,
  },
  en: {
    title: "Users and roles",
    search: "Search nickname or ID",
    nickname: "Nickname",
    registeredAt: "Registered",
    timezone: "UTC+8",
    methods: "Sign-in methods",
    password: "Password",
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
      <div className="px-4" id="admin-claims">
        {person && (
          <div className="my-4 space-y-3 rounded-xl bg-white/[.035] p-4 text-sm">
            <div className="flex items-center justify-between gap-3">
              <b className="wrap-anywhere">
                {person.nickname} · #{person.id}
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
                    (!person.isPlatformAdmin && !person.hasPassword)
                  }
                  onClick={() => update(person, true)}
                >
                  {person.isPlatformAdmin ? "撤销管理员关联" : "授予平台管理员"}
                </button>
              )}
            </div>
            {!person.hasPassword && !person.isPlatformAdmin && (
              <p className="text-xs text-stone-400">
                新增管理员需先设置个人账号密码。
              </p>
            )}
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
                  {t.registeredAt}{" "}
                  <span className="whitespace-nowrap font-normal text-white/50">
                    ({t.timezone})
                  </span>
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
                <tr key={user.id} className="hover:bg-white/[0.04]">
                  <th
                    scope="row"
                    className="wrap-anywhere px-2.5 py-3 font-medium text-white sm:px-4"
                  >
                    {user.nickname}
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
                      onClick={() => {
                        say("");
                        select(user);
                        document
                          .getElementById("admin-claims")
                          ?.scrollIntoView({ block: "center" });
                      }}
                    >
                      管理身份 · #{user.id}
                    </button>
                  </th>
                  <td className="px-2.5 py-3 tabular-nums text-white/70 sm:whitespace-nowrap sm:px-4">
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
