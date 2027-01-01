import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Check, ChevronRight } from "lucide-react";
import { useResource } from "../hooks/useResource";
import type { CapBadge, CapSummary } from "../lib/caps";
import { capRequest } from "../lib/capRequest";
import { BottleCap } from "./BottleCap";
import "./CapMotion.css";

export function useCapResource<T>(path: string, token: string) {
  const resource = useResource<T>("/api/caps" + path, token);
  const { refresh } = resource;
  useEffect(() => {
    let timer: number;
    const schedule = () => {
      // Revalidate a long-running tab at midnight in Shanghai, also on return from the app.
      const ms = 86400000 - ((Date.now() + 8 * 3600000) % 86400000);
      timer = window.setTimeout(() => { refresh(); schedule(); }, ms + 1000);
    };
    schedule();
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [refresh]);
  return resource;
}

export function BindCapPhone({ className, children }: { className: string; children: string }) {
  const { pathname, search } = useLocation();
  return <Link className={className} to={"/login?mode=bind&next=" + encodeURIComponent(pathname + search)}>{children}</Link>;
}

export function CheckIn({ token, summary, refresh, compact = false }: {
  token: string; summary: CapSummary; refresh: () => void; compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [earned, setEarned] = useState<number>();
  const { verified, suspended, signed, rules, days } = summary;
  useEffect(() => {
    if (!signed) setEarned(undefined);
  }, [signed]);
  async function checkIn() {
    setNote("");
    setBusy(true);
    try {
      const data = await capRequest<{ earned: number }>(token, "checkin", {});
      setEarned(data.earned);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
      refresh();
    }
  }
  const style = "inline-flex shrink-0 items-center justify-center gap-1 rounded-full font-semibold whitespace-nowrap " +
    (compact ? "min-h-9 px-3 text-sm text-orange-200 hover:bg-orange-200/10" :
      "min-h-11 px-5 text-sm text-stone-950 bg-[#ffa153] hover:bg-orange-300") +
    " disabled:bg-white/5 disabled:text-white/60";
  const done = signed || earned !== undefined;
  return <>
    {!verified && !suspended ? <BindCapPhone className={style}>绑定手机号</BindCapPhone> :
      <button className={"cap-press " + style} disabled={busy || done || suspended} onClick={checkIn}
        data-cap-award={(earned ?? 0) > 0 || undefined} aria-live="polite">
        {suspended ? "已暂停" : busy ? "签到中…" : done
          ? <><Check size={15} aria-hidden />已签到{earned ? " +" + earned : ""}</>
          : compact ? "签到" : "签到 +" + (rules.daily + (days % 7 === 6 ? rules.bonus : 0))}
      </button>}
    {note && <small role="alert" className="w-full text-red-300">{note}</small>}
  </>;
}

export function ProfileWallet({ token }: { token: string }) {
  const { value, refresh, error } = useCapResource<CapSummary>("/summary", token);
  return <div className="cap-wallet flex min-h-14 flex-wrap items-center gap-x-1 border-y border-white/10 py-2 text-sm">
    <Link to="/shop/ledger" className="mr-auto inline-flex min-h-10 items-center gap-1.5 hover:text-orange-200">
      <BottleCap size={29} />
      {error ? "瓶盖明细" : <><span className="sr-only">瓶盖余额</span><b className="text-base tabular-nums">{value?.balance ?? "—"}</b> 瓶盖</>}
    </Link>
    {value && <CheckIn token={token} summary={value} refresh={refresh} compact />}
    <Link to="/shop" className="inline-flex min-h-10 items-center gap-1 pl-1 font-medium hover:text-orange-200">
      猫啤商店 {value && value.unread > 0 && <span className="text-xs text-orange-300" aria-label={value.unread + " 条新赠票提醒"}>{value.unread}</span>}
      <ChevronRight size={15} aria-hidden />
    </Link>
  </div>;
}

export function BadgeList({ badges }: { badges: CapBadge[] }) {
  return <ul className="grid grid-cols-2 gap-3 py-2 sm:grid-cols-3">
    {badges.map(badge => <li key={badge.id} className="cap-badge flex flex-col items-center gap-1 rounded-xl bg-white/5 px-3 py-5 text-center">
      <BottleCap size={86} image={badge.image} />
      <strong className="mt-2 text-sm wrap-anywhere">{badge.name}</strong>
      <span className="text-xs leading-5 wrap-anywhere text-white/65">{badge.description}</span>
      {badge.earnedAt && <time className="mt-auto pt-1 text-xs text-white/50" dateTime={badge.earnedAt}>
        {new Date(badge.earnedAt).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" })} 获得
      </time>}
    </li>)}
  </ul>;
}

export function ProfileCaps({ id, token }: { id: number; token: string | null }) {
  const { value } = useResource<{ badges: CapBadge[] }>("/api/caps/collection/" + id, token);
  if (!value?.badges.length) return null;
  return <details className="group">
    <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm">
      限定瓶盖 <span className="text-white/60">{value.badges.length}</span>
      <span className="flex -space-x-1 group-open:hidden">
        {value.badges.slice(0, 4).map(badge => <BottleCap key={badge.id} image={badge.image} />)}
      </span>
      <ChevronRight aria-hidden size={15} className="ml-auto text-white/60 group-open:rotate-90" />
    </summary>
    <BadgeList badges={value.badges} />
  </details>;
}
