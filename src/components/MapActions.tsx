import { useEffect, useState } from "react";
import { ArrowUpRight, Copy, MapPin, Share2, Ticket, Music, BookHeart } from "lucide-react";
import { Link } from "react-router-dom";
import type { Band, Venue } from "../data";
import { useResource } from "../hooks/useResource";
import { copyText } from "../lib/copyText";
import { detailKey } from "../lib/mapDirectory";
import { getEventDateLabel, getEventPath, getEventStatus, relatedEvent, getEventYear, statusLabel, type ArchiveEvent } from "../lib/eventArchive";

const action = "inline-flex items-center justify-center gap-2 px-4 min-h-11 rounded-full text-sm font-medium border border-white/15 text-white hover:bg-white/10";
const primary = "inline-flex items-center justify-center gap-2 px-4 min-h-11 rounded-full text-sm font-semibold bg-[#ff733b] text-black hover:bg-orange-300";

export function ShareDetail({ item }: { item: Band | Venue }) {
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (feedback !== "链接已复制") return;
    const timer = window.setTimeout(() => setFeedback(""), 2200);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  const copy = async () => {
    const url = new URL("/", window.location.origin);
    url.searchParams.set("map", detailKey("genre" in item ? "bands" : "venues", item.dbId));
    setFeedback(await copyText(url.href) ? "链接已复制" : url.href);
  };
  return <div className="absolute top-4 right-16 flex items-center gap-2 z-50 max-w-[75%]">
    {feedback && <span role="status" className="bg-black/85 text-white text-xs rounded-xl px-3 py-2 select-all">{feedback}</span>}
    <button onClick={copy} aria-label="分享" title="复制分享链接" className="rounded-full bg-black/65 text-white p-3 hover:bg-[#ff4e00]"><Share2 size={16}/></button>
  </div>;
}

export function MapActions({ item }: { item: Band | Venue }) {
  const [feedback, setFeedback] = useState("");
  const band = "genre" in item;
  const address = !band && item.address?.trim();
  if (band && !item.neteaseUrl && !item.xiaohongshuUrl) return null;
  return <section>
    {address && <p className="flex gap-2 mb-4 text-white select-all">
      <MapPin size={18} className="mt-1 text-[#ff733b] shrink-0"/>{address}
    </p>}
    <div className="flex flex-wrap gap-2">
      {band && item.neteaseUrl && <a className={primary} href={item.neteaseUrl} target="_blank" rel="noopener noreferrer">
        <Music size={16}/>网易云试听</a>}
      {band && item.xiaohongshuUrl && <a className={action} href={item.xiaohongshuUrl} target="_blank" rel="noopener noreferrer">
        <BookHeart size={16}/>小红书</a>}
      {address && <>
        <a className={primary} href={`https://uri.amap.com/search?keyword=${encodeURIComponent(address)}&city=${encodeURIComponent(item.city_zh)}&callnative=1`}
          target="_blank" rel="noopener noreferrer"><ArrowUpRight size={16}/>高德地图</a>
        <button className={action} onClick={async () => setFeedback(await copyText(address) ? "地址已复制" : "请长按地址复制")}>
          <Copy size={15}/>复制地址</button>
      </>}
      {!band && /^https?:\/\//i.test(item.ticketUrl?.trim()) && <a className={address ? action : primary}
        href={item.ticketUrl.trim()} target="_blank" rel="noopener noreferrer"><Ticket size={16}/>购票信息</a>}
    </div>
    {feedback && <p className="mt-2 text-sm text-orange-200 select-all" role="status">{feedback}</p>}
  </section>;
}

export function RelatedShows({ item }: { item: Band | Venue }) {
  const state = useResource<{ events: ArchiveEvent[] }>("/api/events/archive");
  if (state.error) return <button onClick={state.retry} className="text-sm text-orange-200">重新加载相关演出</button>;
  const events = state.value?.events?.map(event => relatedEvent(event, "genre" in item ? "band" : "venue", item.id))
    .filter(Boolean);
  if (!events?.length) return null;
  return <section>
    <h3 className="text-sm text-white/60 mb-2">相关演出</h3>
    {events.map(event => <Link key={event.id} to={getEventPath(event)}
      className="flex items-center gap-2 py-3 border-b border-white/10 text-white hover:text-orange-300">
      <span className="flex-1 min-w-0">
        <span className="block text-xs text-white/60 mb-1">{statusLabel(getEventStatus(event))} · {[getEventYear(event), getEventDateLabel(event)].filter(Boolean).join(" / ")}</span>
        {event.title}
      </span>
      <ArrowUpRight size={16} className="shrink-0"/>
    </Link>)}
  </section>;
}
