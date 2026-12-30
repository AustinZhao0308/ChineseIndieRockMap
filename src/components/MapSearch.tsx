import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { useMemo, useRef, useState, useEffect } from "react";
import { ArrowUpRight, Search, Disc3, MapPin } from "lucide-react";
import { findGenre, genrePath } from "../genres/catalog";
import { Link } from "react-router-dom";
import type { Province } from "../data";
import { categories, kinds, searchDirectory, thumbnail, type Kind, type Hit } from "../lib/mapDirectory";
import { handleDialogKey } from "./MapDetails";

export default function MapSearch({ data, onSelect, close, covered, pending, unavailable }: {
  data: Record<string, Province>; onSelect: (hit: Hit) => void; close: () => void;
  covered: boolean; pending: string; unavailable: string;
}) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const [compact] = useState(() => !window.matchMedia("(min-width: 40rem)").matches);
  const enter = { duration: reduced ? 0 : compact ? .2 : .29, ease: [.2, .85, .22, 1] as const };
  const leave = { duration: reduced ? 0 : compact ? .13 : .16, ease: "easeIn" as const };
  // Move the full-screen search as one layer while the mobile keyboard opens.
  const stagger = (y: number, delay: number) => compact || reduced ? {} : {
    initial: { opacity: 0, y }, animate: { opacity: 1, y: 0 }, transition: { ...enter, delay }
  };
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind>();
  const [limit, setLimit] = useState(24);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const genre = (!kind || kind === "bands") && query.trim() ? findGenre(query) : undefined;
  const hits = useMemo(() => query.trim() || kind ? searchDirectory(data, query, kind) : [], [data, query, kind]);
  useEffect(() => { setLimit(24); list.current?.scrollTo(0, 0); }, [query, kind]);
  useEffect(() => {
    const previous = document.activeElement;
    if (!input.current?.closest("[inert]")) input.current?.focus({ preventScroll: true });
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }); };
  }, []);
  return <div inert={covered || !present} className="fixed inset-0 z-[55] flex justify-center sm:pt-[10dvh]"
    onClick={e => { if (present && e.target === e.currentTarget) close(); }}>
    <motion.div aria-hidden="true" className="hidden sm:block absolute inset-0 pointer-events-none bg-black/65"
      initial={compact || reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? 0 : .2 }}
      exit={{ opacity: 0, transition: leave }}/>
    <motion.section
      initial={reduced ? false : compact ? { transform: "translate3d(0, 24px, 0)", opacity: 0 } : { y: -12, scale: .96, opacity: 0 }}
      animate={compact ? { transform: "translate3d(0, 0px, 0)", opacity: 1 } : { y: 0, scale: 1, opacity: 1 }} transition={enter}
      exit={compact ? { transform: "translate3d(0, 16px, 0)", opacity: 0, transition: leave }
        : { y: -8, scale: .98, opacity: 0, transition: leave }}
      role="dialog" aria-label="地图搜索" aria-modal="true" onKeyDown={e => handleDialogKey(e, close)}
      className="relative origin-top flex w-full sm:max-w-xl flex-col bg-[#161619] text-white sm:shadow-2xl sm:h-[75dvh] sm:rounded-3xl sm:border sm:border-white/10 pt-[env(safe-area-inset-top)]">
      <div className="flex gap-3 px-4 py-4">
        <label className="flex flex-1 min-w-0 items-center gap-2 rounded-xl bg-white/[.07] px-3">
          <Search size={18} className="text-[#ff7137] shrink-0"/>
          <input ref={input} type="search" aria-label="搜索地图" placeholder="乐队、地点、城市、风格" value={query}
            onChange={e => setQuery(e.target.value)} className="w-full min-w-0 h-11 outline-none text-base"/>
        </label>
        <button onClick={close} className="text-sm px-1">取消</button>
      </div>
      <motion.div {...stagger(8, .035)} className="flex gap-x-5 gap-y-2 flex-wrap border-b border-white/10 px-5 text-sm">
        {([undefined, ...kinds] as (Kind | undefined)[]).map(k =>
          <button key={k || "all"} aria-pressed={kind === k} onClick={() => setKind(k)}
            className={`pb-3 pt-1 border-b-2 ${kind === k ? "text-white font-semibold border-[#ff6323]" : "text-white/55 border-transparent"}`}>
            {k ? categories[k] : "全部"}
          </button>)}
      </motion.div>
      <motion.div {...stagger(14, .065)} ref={list} className="overflow-y-auto overscroll-contain px-5 pb-10 [overflow-wrap:anywhere]">
        {pending && <p className="pt-4 text-xs text-white/65">{pending}加载中…</p>}
        {unavailable && <p className="pt-4 text-xs text-orange-200">{unavailable}暂时无法加载</p>}
        {!query.trim() && !kind ? <>
          {["城市", "风格"].map((section, i) => <div key={section} className="mt-6">
            <div className="mb-3 flex items-center justify-between text-sm">
              <h3 className="text-white/60">{section}</h3>
              {i === 1 && <Link to="/genres" className="inline-flex items-center gap-1 py-2 text-[#ff925e] hover:underline">
                按风格探索 <ArrowUpRight size={15}/>
              </Link>}
            </div>
            <div className="flex gap-2 flex-wrap">{(i ? ["Indie Rock", "Shoegaze", "Emo", "Math Rock", "Post-Punk"] : ["北京", "上海", "杭州", "成都", "武汉", "广州", "宁波"]).map(t =>
              <button key={t} onClick={() => setQuery(t)} className="rounded-full border border-white/15 px-4 py-2 text-sm hover:border-orange-500">{t}</button>)}</div>
          </div>)}
        </> : <>
          {genre && <Link className="flex items-center justify-between gap-3 border-b border-white/10 py-4 text-sm text-[#ff925e]"
            to={genrePath(genre)}>查看 {genre.name} 的风格谱系 <ArrowUpRight size={16}/></Link>}
          <p role="status" className="py-4 text-xs text-white/60">{query.trim()&&!/[\p{L}\p{N}]/u.test(query)?"请输入名称或关键词":hits.length ? hits.length + " 条结果" : pending ? "正在查找…" : "没有匹配的结果，试试其他名称或切换分类"}</p>
          {hits.slice(0, limit).map(hit => {
            const { item, kind } = hit;
            const name = item.name_zh || item.name;
            const Icon = kind === "bands" ? Disc3 : MapPin;
            return <button key={kind + ":" + item.dbId} onClick={() => onSelect(hit)}
              className="flex items-center w-full gap-3 py-3 text-left border-b border-white/[.07] hover:bg-white/5">
              <span className="relative grid place-items-center bg-white/5 text-white/40 rounded-lg w-12 h-12 shrink-0 overflow-hidden">
                <Icon size={19}/>
                {item.imageUrl && <img alt="" loading="lazy" decoding="async" src={thumbnail(item.imageUrl)}
                  onError={e => {
                    if (e.currentTarget.getAttribute("src") !== item.imageUrl) e.currentTarget.src = item.imageUrl;
                    else e.currentTarget.hidden = true;
                  }} className="absolute inset-0 w-full h-full object-cover"/>}
              </span>
              <span className="min-w-0 flex-1">
                <strong className="block font-semibold">{name}</strong>
                <span className="text-xs text-white/55">{[item.city_zh, categories[kind], "genre" in item ? item.genre : item.address].filter(Boolean).join(" · ")}</span>
              </span>
              <ArrowUpRight size={16} className="text-white/40 shrink-0"/>
            </button>;
          })}
          {limit < hits.length && <button onClick={() => setLimit(limit + 24)} className="w-full py-4 text-sm text-orange-300">显示更多</button>}
        </>}
      </motion.div>
    </motion.section>
  </div>;
}
