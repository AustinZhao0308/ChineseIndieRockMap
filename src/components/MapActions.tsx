import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronDown, Copy, MapPin, Share2, Ticket, Music, BookHeart } from "lucide-react";
import { Link } from "react-router-dom";
import type { Band, Venue } from "../data";
import { useResource } from "../hooks/useResource";
import { copyText } from "../lib/copyText";
import { mapShareUrl } from "../lib/shareUrl";
import { linkPlatforms, orderBandLinks, type CatalogLink } from "../lib/releases";
import EventPoster from "./EventPoster";
import { sortArchiveEvents, getEventDateLabel, getEventPath, getEventStatus, relatedEvent, getEventYear, statusLabel, type ArchiveEvent } from "../lib/eventArchive";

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
    const url = mapShareUrl("genre" in item ? "bands" : "venues", item.dbId, item.name_zh || item.name);
    setFeedback(await copyText(url) ? "链接已复制" : url);
  };
  return <div className="absolute top-4 right-16 flex items-center gap-2 z-50 max-w-[75%]">
    {feedback && <span role="status" className="bg-black/85 text-white text-xs rounded-xl px-3 py-2 select-all">{feedback}</span>}
    <button onClick={copy} aria-label="分享" title="复制分享链接" className="rounded-full bg-black/65 text-white p-3 hover:bg-[#ff4e00]"><Share2 size={16}/></button>
  </div>;
}

function BandPlatforms({ band, links }: { band: Band; links?: CatalogLink[] }) {
  const [expanded, setExpanded] = useState(false);
  // Keep the directory actions usable while the full profile loads, or if it fails.
  const { primary: listen, ordered } = orderBandLinks(links ?? [
    { platform: "netease", url: band.neteaseUrl || "", label: "" },
    { platform: "xiaohongshu", url: band.xiaohongshuUrl || "", label: "" },
  ]);
  if (!ordered.length) return null;
  const button = (link: CatalogLink) => {
    const Icon = link === listen ? Music : link.platform === "xiaohongshu" ? BookHeart : ArrowUpRight;
    return <a key={link.url} className={`${link === listen ? primary : action} max-w-full py-1 max-sm:px-3`}
      href={link.url} target="_blank" rel="noopener noreferrer">
      <Icon size={16} className="shrink-0" aria-hidden/>
      <span className="min-w-0">{link.label || (link.platform === "netease" ? "网易云试听" : linkPlatforms[link.platform])}</span>
    </a>;
  };
  const collapse = ordered.length > 3;
  return <section className="flex flex-wrap gap-2" aria-label="乐队平台链接">
    {(collapse ? ordered.slice(0, 2) : ordered).map(button)}
    {collapse && <button type="button" className={`${action} max-sm:gap-1 max-sm:px-2`}
      aria-expanded={expanded} aria-label={expanded ? "收起其他平台" : `展开其他 ${ordered.length - 2} 个平台`}
      onClick={() => setExpanded(!expanded)}>
      {expanded ? "收起" : "更多"}<ChevronDown size={14} aria-hidden className={expanded ? "rotate-180" : ""}/>
    </button>}
    {collapse && expanded && <div className="flex w-full flex-wrap gap-2">{ordered.slice(2).map(button)}</div>}
  </section>;
}

export function MapActions({ item, links }: { item: Band | Venue; links?: CatalogLink[] }) {
  const [feedback, setFeedback] = useState("");
  if ("genre" in item) return <BandPlatforms band={item} links={links}/>;
  const address = item.address?.trim();
  return <section>
    {address && <p className="flex gap-2 mb-4 text-white select-all">
      <MapPin size={18} className="mt-1 text-[#ff733b] shrink-0"/>{address}
    </p>}
    <div className="flex flex-wrap gap-2">
      {address && <>
        <a className={primary} href={`https://uri.amap.com/search?keyword=${encodeURIComponent(address)}&city=${encodeURIComponent(item.city_zh)}&callnative=1`}
          target="_blank" rel="noopener noreferrer"><ArrowUpRight size={16}/>高德地图</a>
        <button className={action} onClick={async () => setFeedback(await copyText(address) ? "地址已复制" : "请长按地址复制")}>
          <Copy size={15}/>复制地址</button>
      </>}
      {/^https?:\/\//i.test(item.ticketUrl?.trim()) && <a className={address ? action : primary}
        href={item.ticketUrl.trim()} target="_blank" rel="noopener noreferrer"><Ticket size={16}/>购票信息</a>}
    </div>
    {feedback && <p className="mt-2 text-sm text-orange-200 select-all" role="status">{feedback}</p>}
  </section>;
}

const posterLimit = 3;

export function RelatedShows({ kind, id }: { kind: "band" | "venue"; id: string | number }) {
  const [expanded, setExpanded] = useState(false);
  const state = useResource<{ events: ArchiveEvent[] }>("/api/events/archive");
  if (state.error) return <button onClick={state.retry} className="text-sm text-orange-200">重新加载相关演出</button>;
  const events = sortArchiveEvents((state.value?.events ?? [])
    .map(event => relatedEvent(event, kind, id))
    .filter((event): event is ArchiveEvent => event !== null));
  if (!events.length) return null;
  const visible = expanded ? events : events.slice(0, posterLimit);
  return <section aria-label="相关演出">
    <div className="flex items-center justify-between gap-2 mb-3">
      <h3 className="text-sm font-medium text-white/65">相关演出</h3>
      {events.length > posterLimit && <button type="button" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="inline-flex items-center gap-1 text-sm text-orange-200 py-2 -my-1 hover:text-orange-100">
        {expanded ? "收起" : `查看全部 ${events.length} 场`}
        <ChevronDown size={15} aria-hidden className={expanded ? "rotate-180" : ""}/>
      </button>}
    </div>
    <div className="grid grid-cols-3 gap-2 sm:gap-3">
      {visible.map(event => {
        const poster = (event.stops?.length === 1 && event.stops[0].poster_url) || event.image_url;
        const status = getEventStatus(event);
        return <Link key={event.id} to={getEventPath(event)} title={event.title}
          className="group min-w-0 rounded-lg text-white hover:text-orange-200">
          <EventPoster src={poster} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
            className="aspect-[3/4] w-full rounded-lg bg-black/30 object-contain ring-1 ring-white/10 group-hover:ring-orange-200/60"/>
          <span className="mt-2 line-clamp-2 text-xs font-medium sm:text-sm">{event.title}</span>
          <span className="mt-1 block text-[11px] text-white/60 sm:text-xs">
            {status && status !== "ended" && <span className="mr-1 text-orange-200">{statusLabel(status)}</span>}
            {[getEventYear(event), getEventDateLabel(event)].filter(Boolean).join(" / ")}
          </span>
        </Link>;
      })}
    </div>
  </section>;
}
