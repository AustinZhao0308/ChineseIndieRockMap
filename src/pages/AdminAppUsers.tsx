import { useEffect, useState } from 'react';
import { Claims } from './Claims';
import { Search } from 'lucide-react';

type AppUser = {
  id: number;
  nickname: string;
  registeredAt: string | null;
  hasPassword: boolean;
  hasApple: boolean;
};

type UserPage = { users: AppUser[]; hasMore: boolean };
type Language = 'zh' | 'en';

const copy = {
  zh: {
    title: 'App 用户',
    search: '搜索昵称',
    nickname: '昵称',
    registeredAt: '注册时间',
    timezone: '北京时间',
    methods: '登录方式',
    password: '密码',
    apple: 'Apple 登录',
    loading: '正在加载用户…',
    error: '暂时无法加载 App 用户。',
    empty: '暂无 App 用户。',
    noMatch: '没有找到匹配的昵称。',
    retry: '重试',
    previous: '上一页',
    next: '下一页',
    page: (page: number) => `第 ${page} 页`,
  },
  en: {
    title: 'App users',
    search: 'Search by nickname',
    nickname: 'Nickname',
    registeredAt: 'Registered',
    timezone: 'UTC+8',
    methods: 'Sign-in methods',
    password: 'Password',
    apple: 'Apple',
    loading: 'Loading users…',
    error: 'App users could not be loaded.',
    empty: 'No App users yet.',
    noMatch: 'No matching nicknames.',
    retry: 'Retry',
    previous: 'Previous',
    next: 'Next',
    page: (page: number) => `Page ${page}`,
  },
};

const dateOptions: Intl.DateTimeFormatOptions = {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'short',
  timeStyle: 'short',
};
const dateFormats = {
  zh: new Intl.DateTimeFormat('zh-CN', dateOptions),
  en: new Intl.DateTimeFormat('en-GB', dateOptions),
};
const tagClass = 'wrap-anywhere rounded-md bg-white/[0.07] px-2 py-1 text-xs text-white/80';
const buttonClass = 'rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/85 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-orange-400 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent';

export default function AdminAppUsers({ token, language }: { token: string; language: Language }) {
  const [nickname, setNickname] = useState('');
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<UserPage | 'error' | null>(null);
  const [pending, setPending] = useState(true);
  const t = copy[language];
  const query = nickname.trim();

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setResult(old => old === 'error' ? null : old);
    const timeout = window.setTimeout(() => {
      controller.abort();
      setResult('error');
      setPending(false);
    }, 20000);
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, page: String(page) });
        const response = await fetch(`/api/admin/app-users?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('App user request failed');
        const data: UserPage = await response.json();
        if (!Array.isArray(data?.users)) throw new Error('Missing users');
        if (!controller.signal.aborted) setResult(data);
      } catch {
        if (!controller.signal.aborted) setResult('error');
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

  const [selected,select]=useState<AppUser>();
  const data = result === 'error' ? null : result;
  return (
    <section className="overflow-hidden rounded-xl border border-white/10 bg-[#181513]" aria-labelledby="app-user-list-title">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4">
        <h2 id="app-user-list-title" className="text-lg font-semibold">{t.title}</h2>
        <label className="relative min-w-40 flex-1 sm:max-w-64">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/50" aria-hidden="true" />
          {pending && data && <span role="status" className="sr-only">{t.loading}</span>}
          <input
            type="search"
            value={nickname}
            maxLength={100}
            onChange={event => {
              setNickname(event.target.value);
              setPage(0);
            }}
            placeholder={t.search}
            aria-label={t.search}
            className="w-full rounded-lg border border-white/10 bg-black/30 py-2 pl-9 pr-3 text-sm text-white placeholder:text-white/45 focus:border-orange-400 focus:outline-none"
          />
        </label>
      </div>
      <div className="px-4" id="admin-claims"><Claims key={selected?.id||0} token={token} admin user={selected} close={()=>select(undefined)}/></div>
      {result === null && <p role="status" className="p-8 text-center text-sm text-white/60">{t.loading}</p>}
      {result === 'error' && (
        <div className="flex flex-wrap items-center justify-center gap-3 p-8 text-sm">
          <p role="alert" className="text-red-300">{t.error}</p>
          <button type="button" className={buttonClass} onClick={() => setAttempt(value => value + 1)}>{t.retry}</button>
        </div>
      )}
      {!pending && data?.users.length === 0 && (
        <p role="status" className="p-8 text-center text-sm text-white/60">{query ? t.noMatch : t.empty}</p>
      )}
      {data && data.users.length > 0 && (
        <div className="overflow-x-auto aria-busy:opacity-65" aria-busy={pending} role="region" aria-label={t.title} tabIndex={0}>
          <table className="w-full table-fixed text-left text-sm sm:table-auto">
            <thead className="border-b border-white/10 bg-black/20 text-xs font-medium text-white/65">
              <tr>
                <th scope="col" className="w-[32%] px-2.5 py-3 sm:w-auto sm:px-4">{t.nickname}</th>
                <th scope="col" className="w-[36%] px-2.5 py-3 sm:w-auto sm:px-4">
                  {t.registeredAt} <span className="whitespace-nowrap font-normal text-white/50">({t.timezone})</span>
                </th>
                <th scope="col" className="w-[32%] px-2.5 py-3 sm:w-auto sm:px-4">{t.methods}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.07]">
              {data.users.map(user => (
                <tr key={user.id} className="hover:bg-white/[0.04]">
                  <th scope="row" className="wrap-anywhere px-2.5 py-3 font-medium text-white sm:px-4">{user.nickname}<button type="button" className="mt-1 block text-xs text-orange-200" onClick={()=>{select(user);document.getElementById('admin-claims')?.scrollIntoView({block:'center'})}}>管理身份 · #{user.id}</button></th>
                  <td className="px-2.5 py-3 tabular-nums text-white/70 sm:whitespace-nowrap sm:px-4">
                    {user.registeredAt && Number.isFinite(Date.parse(user.registeredAt))
                      ? <time dateTime={user.registeredAt}>{dateFormats[language].format(new Date(user.registeredAt))}</time>
                      : '—'}
                  </td>
                  <td className="px-2.5 py-3 sm:px-4">
                    <span className="flex flex-wrap gap-1.5">
                      {user.hasPassword && <span className={tagClass}>{t.password}</span>}
                      {user.hasApple && <span className={tagClass}>{t.apple}</span>}
                      {!user.hasPassword && !user.hasApple && <span className="text-white/60">—</span>}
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
          <span className="mr-auto text-sm text-white/60">{t.page(page + 1)}</span>
          <button type="button" className={buttonClass} disabled={pending || page === 0} onClick={() => setPage(value => value - 1)}>{t.previous}</button>
          <button type="button" className={buttonClass} disabled={pending || !data?.hasMore} onClick={() => setPage(value => value + 1)}>{t.next}</button>
        </div>
      )}
    </section>
  );
}
