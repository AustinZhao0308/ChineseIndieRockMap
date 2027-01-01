import { viewArtwork } from "../components/ArtworkViewer";
import { Attendance } from "./ListenerHub";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, Copy, ExternalLink, MapPin, PenLine, QrCode, Ticket, Users } from "lucide-react";
import { bandTags } from "../genres/catalog";
import { Band, Venue } from "../data";
import EventPoster from "../components/EventPoster";
import { statusLabel, eventTimeZone, getEventStatus, hasSharedVenue, getEventPlaceLabel, isPastEventStop, stopTime } from "../lib/eventArchive";
import { copyText } from "../lib/copyText";
import type { Resource } from "../hooks/useResource";
import { useSession } from "../hooks/useSession";

type EventTicket = {
  label: string;
  url: string;
};

type EventRecapPhoto = {
  title?: string;
  caption?: string;
  image_url: string;
};

type EventRecapVideo = {
  title?: string;
  url?: string;
};

type EventStop = {
  id?: string;
  label: string;
  start_at?: string;
  venue_id?: string;
  poster_url?:string;
  guestBands?: Band[];
  price_text?: string;
  tickets?: EventTicket[];
  recap_photos?: EventRecapPhoto[];
  recap_video?: EventRecapVideo;
  venue?: Venue;
};

type EventLineupDay = {
  stopId?:string;
  day: string;
  bandIds?: string[];
  bands?: Band[];
};

type EventQrCode = {
  title: string;
  image_url: string;
};

export type EventDetail = {
  id: number;
  label_account_id?: number;
  slug?: string;
  title: string;
  date_str: string;
  location: string;
  address: string;
  description: string;
  image_url?: string;
  ticket_url?: string;
  organizer?: string;
  status?: string;
  is_active?: number;
  stops: EventStop[];
  lineup: EventLineupDay[];
  qr_codes?: EventQrCode[];
};

const fallbackColors = {
  a: "245, 98, 63",
  b: "57, 166, 154",
  c: "251, 204, 126"
};

const stopTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
    timeZone: eventTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
});
const formatStopTime = (value?: string) => {
  if (typeof value !== "string" || !value.trim()) return "";
  if (/^\d{4}-\d\d-\d\d$/.test(value.trim())) return value.trim();
  const time = stopTime(value);
  return Number.isNaN(time) ? value : stopTimeFormatter.format(time);
};

const ticketLabel = (ticket: EventTicket) => {
  if (ticket.url?.startsWith("weixin://")) return ticket.label || "微信小程序打开";
  return ticket.label || "购票";
};

const stopKey = (stop: EventStop, index: number) => `${index}-${stop.id || stop.label || "stop"}`;

const validLink = (url?: string) => typeof url === "string" && /^https?:\/\//i.test(url);
function validTickets(tickets?: EventTicket[]) {
  const seen = new Set<string>();
  return Array.isArray(tickets) ? tickets.filter(ticket => {
    const url = ticket?.url;
    if (typeof url !== "string" || (!validLink(url) && !url.startsWith("weixin://")) || seen.has(url)) return false;
    seen.add(url);
    return true;
  }) : [];
}

function eventStops(event: EventDetail): EventStop[] {
  if (event.stops?.length) return event.stops;
  if (!event.location && !event.address && !event.date_str && !event.ticket_url) return [];
  // CSV-era events predate structured stops. Keep free-form dates as written.
  return [{ label: event.location }];
}

const getBilibiliEmbedUrl = (url?: string) => {
  if (!url) return "";
  const playerOptions = "page=1&autoplay=0&high_quality=1&quality=80";
  const bvMatch = url.match(/\/video\/(BV[a-zA-Z0-9]+)/i) || url.match(/[?&]bvid=(BV[a-zA-Z0-9]+)/i);
  if (bvMatch?.[1]) {
    return `https://player.bilibili.com/player.html?bvid=${bvMatch[1]}&${playerOptions}`;
  }

  try {
    const parsed = new URL(url);
    const aid = parsed.searchParams.get("aid");
    const cid = parsed.searchParams.get("cid");
    if (aid && cid) {
      return `https://player.bilibili.com/player.html?aid=${aid}&cid=${cid}&${playerOptions}`;
    }
  } catch (err) {
    return "";
  }

  return "";
};

export default function EventPage({ resource }: { resource: Resource<EventDetail> }) {
  const { value, error, loading, retry } = resource;

  if (loading) return <div className="route-loading" role="status">正在加载演出…</div>;
  if (!value) return <div className="grid min-h-[100svh] place-content-center gap-4 text-center">
    <p role="alert">{error}</p>
    <button type="button" onClick={retry} className="underline">重试</button>
    <Link to="/events">返回演出档案</Link>
  </div>;
  return <EventContent event={value} />;
}

function EventContent({ event }: { event: EventDetail }) {
  const navigate = useNavigate();
  const location = useLocation();
  const posterRef = useRef<HTMLImageElement | null>(null);
  const { user: storedUser, adminToken } = useSession();
  const [updates, setUpdates] = useState<Record<string, Partial<Band>>>({});
  const [colors, setColors] = useState(fallbackColors);
  const [selection, setSelection] = useState<{ band: Band } | { venue: Venue } | null>(null);
  const selectedBand = selection && "band" in selection ? selection.band : null;
  const selectedVenue = selection && "venue" in selection ? selection.venue : null;
  const [dialogs, setDialogs] = useState<typeof import("../components/EventDialogs") | null>();
  const needsDialog = !!selection;
  const cancelLoad = () => {
    setSelection(null);
    setDialogs(undefined);
  };

  useEffect(() => {
    if (!needsDialog || dialogs) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancelLoad();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [needsDialog, dialogs]);

  useEffect(() => {
    if (!needsDialog || dialogs !== undefined) return;
    let active = true;
    import("../components/EventDialogs").then(
      module => { if (active) setDialogs(module); },
      () => { if (active) setDialogs(null); }
    );
    return () => { active = false; };
  }, [needsDialog, dialogs]);

  const [ticketMessage, setTicketMessage] = useState("");
  const [activeRecapKey, setActiveRecapKey] = useState("");

  const canEdit = !!adminToken && (storedUser?.role === "admin" || (storedUser?.role === "label" && Number(storedUser.accountId) === Number(event?.label_account_id)));
  const hasPoster = !!event.image_url?.trim();
  const stops = useMemo(() => eventStops(event), [event]);
  const status = getEventStatus(event);
  const multiple = stops.length > 1;
  const sharedVenue = hasSharedVenue(event);
  const primaryStop = stops[0];
  const primaryVenueName = primaryStop?.venue?.name_zh || primaryStop?.venue?.name || primaryStop?.venue_id || event.location;
  const heroMeta = multiple ? getEventPlaceLabel(event)
    : [primaryStop?.venue?.city_zh, primaryVenueName].filter(Boolean).join(" · ");
  const showTime = formatStopTime(primaryStop?.start_at) || event.date_str;
  const selling = !["ended", "cancelled", "postponed", "sold_out"].includes(status);
  const recapStops = useMemo(() => {
    if (status !== "ended") return [];
    return stops.flatMap((stop, index) => {
      const photos = Array.isArray(stop.recap_photos)
        ? stop.recap_photos.filter(photo => typeof photo?.image_url === "string" && photo.image_url.trim()) : [];
      return photos.length || validLink(stop.recap_video?.url) ? [{ key: stopKey(stop, index), stop, photos }] : [];
    });
  }, [status, stops]);
  const activeRecap = recapStops.find(item => item.key === activeRecapKey) || recapStops[0];
  const activeRecapStop = activeRecap?.stop;
  const hasActiveRecapPhoto = !!activeRecap?.photos.length;
  const hasActiveRecapVideo = validLink(activeRecapStop?.recap_video?.url);
  const videoSrc = hasActiveRecapVideo ? getBilibiliEmbedUrl(activeRecapStop.recap_video.url) : "";
  // Deep links can arrive before the asynchronous event response creates its anchors.
  useLayoutEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [location.hash, location.key]);

  const recapMediaGridClass = hasActiveRecapPhoto && hasActiveRecapVideo
    ? "grid gap-5 lg:grid-cols-2 lg:items-start"
    : "grid gap-5 max-w-5xl";
  const performers = (stop: EventStop) => Array.from(new Set([
    ...event?.lineup?.filter(g=>!g.stopId||g.stopId===stop.id).flatMap(g=>g.bands||[])||[],
    ...stop.guestBands||[]
  ].map(b=>b.name_zh||b.name))).join(' / ');
  const lineupBands = useMemo(() => {
    const bandMap = new Map<string, { band: Band; notes: Set<string> }>();

    event?.lineup?.forEach(day => {
      day.bands?.forEach(band => {
        const entry = bandMap.get(band.id) || { band, notes: new Set<string>() };
        if (multiple && day.day && day.day !== '全站阵容' && day.day !== '主要阵容') entry.notes.add(day.day);
        bandMap.set(band.id, entry);
      });
    });

    event?.stops?.forEach(stop => {
      stop.guestBands?.forEach(band => {
        const entry = bandMap.get(band.id) || { band, notes: new Set<string>() };
        if (multiple && stop.label) entry.notes.add(stop.label);
        bandMap.set(band.id, entry);
      });
    });

    return Array.from(bandMap.values()).map(entry => ({
      ...entry,
      band: { ...entry.band, genre: bandTags(entry.band.dbId, entry.band.genre).join(" / ") },
      notes: Array.from(entry.notes)
    }));
  }, [event, multiple]);

  useEffect(() => {
    if (!ticketMessage) return;
    const timer = window.setTimeout(() => setTicketMessage(""), 3200);
    return () => window.clearTimeout(timer);
  }, [ticketMessage]);

  const extractPosterColors = () => {
    const img = posterRef.current;
    if (!img) return;

    try {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      canvas.width = 18;
      canvas.height = 18;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const buckets: number[][] = [];

      for (let i = 0; i < data.length; i += 16) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const brightness = (r + g + b) / 3;
        const saturation = Math.max(r, g, b) - Math.min(r, g, b);
        if (brightness > 35 && brightness < 235 && saturation > 18) {
          buckets.push([r, g, b]);
        }
      }

      if (!buckets.length) return;
      const ranked = buckets
        .sort((left, right) => {
          const leftScore = Math.max(...left) - Math.min(...left) + (left[0] + left[1] + left[2]) / 10;
          const rightScore = Math.max(...right) - Math.min(...right) + (right[0] + right[1] + right[2]) / 10;
          return rightScore - leftScore;
        })
        .slice(0, 3);

      setColors({
        a: ranked[0]?.join(", ") || fallbackColors.a,
        b: ranked[1]?.join(", ") || fallbackColors.b,
        c: ranked[2]?.join(", ") || fallbackColors.c
      });
    } catch (err) {
      setColors(fallbackColors);
    }
  };

  const handleTicket = async (ticket: EventTicket) => {
    if (!ticket.url) return;
    if (ticket.url.startsWith("weixin://")) {
      window.location.href = ticket.url;
      const copied = await copyText(ticket.url);
      setTicketMessage(copied ? "已尝试打开微信，并复制了小程序链接" : "已尝试打开微信，请从购票页手动复制链接");
      return;
    }
    window.open(ticket.url, "_blank", "noopener,noreferrer");
  };

  const ticketButtons = (stop: EventStop) => {
    if (!selling || isPastEventStop(stop.start_at)) return null;
    const tickets = validTickets(stop.tickets);
    if (!tickets.length && !multiple && validLink(event.ticket_url)) {
      tickets.push({ label: "购票", url: event.ticket_url });
    }
    if (!tickets.length) return null;
    return (
      <div className="mt-6 flex flex-wrap gap-3">
        {tickets.map((ticket, index) => (
          <div key={`${ticket.label}-${index}`} className="flex max-w-full overflow-hidden rounded-3xl border border-white/12 bg-white text-black">
            <button type="button" onClick={() => handleTicket(ticket)} className="min-h-11 min-w-0 px-5 py-2 text-sm font-semibold hover:bg-black/5 transition-colors">
              {ticketLabel(ticket)}
            </button>
            <button type="button" onClick={async () => setTicketMessage(await copyText(ticket.url) ? "购票链接已复制" : "复制失败，请手动复制链接")}
              className="min-w-11 shrink-0 border-l border-black/10 px-3 hover:bg-black/5 transition-colors" aria-label="复制购票链接">
              <Copy size={16} />
            </button>
          </div>
        ))}
      </div>
    );
  };

  const handleBack = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate("/events", { replace: true });
  };

  return (
    <div
      className="min-h-[100svh] bg-[#080705] text-white font-sans overflow-hidden wrap-anywhere"
      style={{
        ["--glow-a" as string]: colors.a,
        ["--glow-b" as string]: colors.b,
        ["--glow-c" as string]: colors.c
      }}
    >
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_20%,rgba(var(--glow-a),0.34),transparent_34%),radial-gradient(circle_at_82%_10%,rgba(var(--glow-b),0.25),transparent_30%),radial-gradient(circle_at_65%_92%,rgba(var(--glow-c),0.24),transparent_38%),linear-gradient(180deg,rgba(8,7,5,0.18),#080705_78%)]" />
      </div>

      <header className="fixed left-0 right-0 top-[calc(3.25rem+env(safe-area-inset-top))] z-40 px-5 py-3 sm:px-6 md:top-[3.65rem] md:px-10 md:py-4 lg:px-12 xl:px-14 flex items-center justify-between pointer-events-none">
        <button type="button" onClick={handleBack} className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/30 px-4 py-2 text-sm text-white/85 backdrop-blur-xl hover:bg-white/10 transition-colors">
          <ArrowLeft size={16} />
          返回
        </button>
        {canEdit && (
          <Link to={`${storedUser?.role === "label" ? "/label-workspace" : "/admin"}?tab=events&edit=${encodeURIComponent(event.slug || String(event.id))}`} className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-sm text-white/85 backdrop-blur-xl hover:bg-white/15 transition-colors">
            <PenLine size={16} />
            编辑
          </Link>
        )}
      </header>

      <main className="relative z-10 flex flex-col">
        <section className={"order-0 px-4 pt-32 pb-8 md:px-10 md:pt-36 md:pb-16 flex items-center" + (hasPoster ? " min-h-[100svh]" : "")}>
          <div className={"mx-auto w-full max-w-7xl grid grid-cols-1 gap-8 md:items-center" + (hasPoster ? " md:grid-cols-[minmax(0,0.86fr)_minmax(0,1.14fr)]" : "")}>
            {hasPoster && <div className="relative mx-auto grid aspect-[3/4] w-full max-w-[min(420px,51svh)] place-items-center md:max-w-[min(520px,55.5svh)]">
              <div className="absolute -inset-5 rounded-[2rem] bg-[linear-gradient(135deg,rgba(var(--glow-a),0.42),rgba(var(--glow-b),0.18))] blur-2xl opacity-80" />
              <EventPoster
                ref={posterRef}
                role="button" tabIndex={0} aria-label="放大演出海报" style={{cursor:"zoom-in"}}
                onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();e.currentTarget.click()}}}
                onClick={()=>viewArtwork(event.image_url!,0,event.title)}
                fetchPriority="high"
                src={event.image_url}
                alt={event.title}
                onLoad={extractPosterColors}
                className="cat-zoom-target absolute inset-0 block h-full w-full rounded-[1.35rem] object-contain shadow-[0_30px_100px_rgba(0,0,0,0.65)] border border-white/12 bg-black/30"
                referrerPolicy="no-referrer"
              />
            </div>}

            <div className={hasPoster ? "min-w-0 md:pl-6" : "min-w-0"}>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs text-white/80 backdrop-blur-xl">
                <Ticket size={14} />
                {statusLabel(status)}
              </div>
              <h1 className="mt-5 max-w-3xl text-balance text-[clamp(2.1rem,5.5vw,4.6rem)] leading-[1.18] font-serif tracking-normal text-white">
                {event.title}
              </h1>
              {(event.organizer || heroMeta) && <p className="mt-5 max-w-xl text-base md:text-lg leading-8 text-white/75">
                {[event.organizer && event.organizer + " 呈现", heroMeta].filter(Boolean).join(" · ")}
              </p>}
              {!multiple && showTime && <p className="mt-3 text-lg tabular-nums text-white/90">{showTime}</p>}
              <div className="mt-5 flex flex-wrap gap-3">
                {!!stops.length && <Link replace to={{ search: location.search, hash: multiple ? "#stop-0" : "#show-details" }}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/20 px-4 text-sm hover:bg-white/10">
                  <CalendarDays size={16} />{multiple ? "查看场次" : "演出信息"}
                </Link>}
                {activeRecap && <Link replace to={{ search: location.search, hash: "#recap" }}
                  className="inline-flex min-h-11 items-center rounded-full border border-white/20 px-4 text-sm hover:bg-white/10">演出回顾</Link>}
              </div>
              {multiple && <div className="mt-8 hidden gap-3 md:grid md:grid-cols-2">
                {stops.map((stop, index) => (
                  <Link replace
                    key={`${stop.label}-${index}`}
                    to={{ search: location.search, hash: "#stop-" + index }}
                    className="rounded-2xl border border-white/12 bg-white/[0.07] p-4 backdrop-blur-2xl hover:bg-white/[0.11] transition-colors"
                  >
                    <p className="text-sm text-white/65">{stop.label || "第 " + (index + 1) + " 场"}</p>
                    <p className="mt-2 text-xl font-medium text-white">{formatStopTime(stop.start_at)}</p>
                    {!sharedVenue && <p className="mt-1 text-sm text-white/62">{stop.venue?.name_zh || stop.venue?.name || stop.venue_id}</p>}
                    {!!performers(stop) && (
                      <p className="mt-2 text-xs text-white/52">{performers(stop)}</p>
                    )}
                  </Link>
                ))}
              </div>}
            </div>
          </div>
        </section>

        {!!stops.length && <section className="order-2 px-4 pb-10 md:px-10 md:pb-16">
          <div className="mx-auto max-w-7xl border-t border-white/10 pt-10 md:pt-14">
            <div className="flex flex-wrap items-end justify-between gap-5">
              <div>
                <p className="text-sm text-white/45 font-mono uppercase tracking-wider">{multiple ? 'Stops' : 'Details'}</p>
                <h2 className="mt-2 text-3xl md:text-5xl font-serif">{multiple ? (sharedVenue ? '演出场次' : '巡演站点') : '演出信息'}</h2>
              </div>
            </div>

            {multiple ? (
              <div className="mt-8 grid gap-5 md:grid-cols-2">
                {stops.map((stop, index) => (
                  <article id={`stop-${index}`} key={`${stop.label}-${index}`} className="scroll-mt-32 rounded-3xl border border-white/12 bg-white/[0.07] p-5 md:p-6 backdrop-blur-2xl">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-sm text-white/55">{stop.venue?.city_zh}</p>
                      <h3 className="mt-1 text-2xl md:text-3xl font-serif">{stop.label || "第 " + (index + 1) + " 场"}</h3>
                    </div>
                    {stop.start_at && <div className="rounded-full bg-white/10 px-3 py-1 text-sm tabular-nums text-white/80">
                      {formatStopTime(stop.start_at)}
                    </div>}
                  </div>

                  <div className="mt-6 space-y-4 text-sm text-white/68">
                    <div className="flex gap-3">
                      <MapPin size={18} className="mt-0.5 text-white/55 shrink-0" />
                      <div>
                        <button
                          type="button"
                          disabled={!stop.venue}
                          onClick={() => stop.venue && setSelection({ venue: stop.venue })}
                          className="text-left text-white font-medium hover:text-[rgb(var(--glow-c))] disabled:hover:text-white"
                        >
                          {stop.venue?.name_zh || stop.venue?.name || stop.venue_id || "场地待公布"}
                        </button>
                        <p className="mt-1">{stop.venue?.address || '地址待公布'}</p>
                      </div>
                    </div>
                    {stop.poster_url?.startsWith("/uploads/") && stop.poster_url!==event.image_url && <button type="button" onClick={()=>viewArtwork(stop.poster_url!,0,stop.label)} className="inline-flex items-center gap-3 text-sm"><img loading="lazy" src={stop.poster_url} className="w-12 rounded" alt={stop.label}/>查看本场海报</button>}
                    {stop.price_text && <div className="flex gap-3">
                      <Ticket size={18} className="mt-0.5 text-white/55 shrink-0" />
                      <p>{stop.price_text}</p>
                    </div>}
                    {!!performers(stop) && (
                      <div className="flex gap-3">
                        <Users size={18} className="mt-0.5 text-white/55 shrink-0" />
                        <p>{performers(stop)}</p>
                      </div>
                    )}
                  </div>

                  {ticketButtons(stop)}
                  </article>
                ))}
              </div>
            ) : primaryStop && (
              <article id="show-details" className="mt-8 scroll-mt-32 rounded-3xl border border-white/12 bg-white/[0.07] p-5 md:p-7">
                {primaryStop.venue?.city_zh && <p className="text-sm text-white/55">{primaryStop.venue.city_zh}</p>}
                <h3 className="mt-1 text-2xl md:text-3xl font-serif">
                  {primaryStop.venue ? (
                    <button type="button" onClick={() => setSelection({ venue: primaryStop.venue })}
                      className="inline-flex min-h-11 items-center gap-2 text-left hover:underline">
                      {primaryVenueName}<ChevronRight size={20} className="shrink-0" />
                    </button>
                  ) : primaryVenueName || "地点待公布"}
                </h3>
                <p className="mt-3 text-sm leading-7 text-white/65">{primaryStop.venue?.address || event.address || "地址待公布"}</p>
                <div className="mt-6 grid gap-4 text-sm text-white/75 md:grid-cols-2">
                  {showTime && (
                    <div className="flex gap-3">
                      <CalendarDays size={18} className="mt-0.5 text-white/55 shrink-0" />
                      <p>{showTime}</p>
                    </div>
                  )}
                  {primaryStop.price_text && (
                    <div className="flex gap-3">
                      <Ticket size={18} className="mt-0.5 text-white/55 shrink-0" />
                      <p>{primaryStop.price_text}</p>
                    </div>
                  )}
                </div>

                {ticketButtons(primaryStop)}
              </article>
            )}
          </div>
        </section>}

        {!!recapStops.length && activeRecapStop && (
          <section id="recap" className="scroll-mt-32 order-1 px-4 pb-10 md:px-10 md:pb-16">
            <div className="mx-auto max-w-7xl border-t border-white/10 pt-10 md:pt-14">
              <div>
                <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
                  <div>
                  <p className="text-sm text-white/45 font-mono uppercase tracking-wider">Recap</p>
                  <h2 className="mt-2 text-3xl md:text-5xl font-serif">演出回顾</h2>
                  <p className="mt-5 max-w-sm text-sm leading-7 text-white/55">
                    {multiple ? '选择场次查看现场记录。' : '现场记录'}
                  </p>
                  </div>

                  {multiple && <div className="flex min-w-0 gap-2 overflow-x-auto pb-1 lg:flex-wrap lg:justify-end lg:pb-0">
                    {recapStops.map(({ stop, key }) => {
                      const isActive = key === activeRecap.key;
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => setActiveRecapKey(key)}
                          className={`cat-press min-w-[8.5rem] rounded-2xl border px-4 py-3 text-left transition-colors md:min-w-[10rem] ${
                            isActive
                              ? "border-white/25 bg-white/16 text-white"
                              : "border-white/10 bg-white/[0.06] text-white/62 hover:bg-white/[0.1]"
                          }`}
                        >
                          <span className="block text-sm font-medium">{stop.label}</span>
                          <span className="mt-1 block text-xs text-white/45">
                            {[formatStopTime(stop.start_at), stop.venue?.name_zh || stop.venue?.name].filter(Boolean).join(" · ")}
                          </span>
                        </button>
                      );
                    })}
                  </div>}
                </div>

                <div className="mt-9">
                  <div className="cat-count mb-5" key={activeRecap.key}>
                    <p className="text-sm text-white/50">{activeRecapStop.venue?.name_zh || activeRecapStop.venue?.name}</p>
                    {multiple && <h3 className="mt-1 text-2xl md:text-4xl font-serif">{activeRecapStop.label}回顾</h3>}
                  </div>

                  <div className={recapMediaGridClass}>
                    <RecapGallery photos={activeRecap.photos} stopLabel={activeRecapStop.label} stopKey={activeRecap.key} />

                    {hasActiveRecapVideo && (
                      <div className="relative">
                        <div className="absolute -inset-4 rounded-[2rem] bg-[linear-gradient(135deg,rgba(var(--glow-b),0.28),rgba(var(--glow-c),0.12))] blur-2xl opacity-60" />
                        <div className="relative aspect-video overflow-hidden rounded-[1.6rem] border border-white/12 bg-white/[0.06] shadow-[0_30px_90px_rgba(0,0,0,0.45)]">
                          {videoSrc ? (
                            <iframe loading="lazy"
                              src={videoSrc}
                              title={activeRecapStop.recap_video.title || `${activeRecapStop.label} B站回顾`}
                              className="h-full w-full"
                              allow="encrypted-media; picture-in-picture"
                              allowFullScreen
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="grid h-full place-items-center px-6 text-center text-sm text-white/55">
                              当前视频链接暂不支持内嵌播放
                            </div>
                          )}
                          <a
                            href={activeRecapStop.recap_video.url}
                            target="_blank"
                            rel="noreferrer"
                            className="absolute right-3 top-3 rounded-full border border-white/15 bg-black/35 p-2 text-white/70 backdrop-blur-xl transition-colors hover:bg-white/15 hover:text-white"
                            aria-label="打开回顾视频"
                          >
                            <ExternalLink size={17} className="text-white/45" />
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {!!lineupBands.length && <section className="order-3 px-4 pb-10 md:px-10 md:pb-16">
          <div className="mx-auto max-w-7xl grid gap-8 lg:grid-cols-[0.9fr_1.1fr] border-t border-white/10 pt-10 md:pt-14">
            <div>
              <p className="text-sm text-white/45 font-mono uppercase tracking-wider">Lineup</p>
              <h2 className="mt-2 text-3xl md:text-5xl font-serif">演出阵容</h2>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {lineupBands.map(({ band, notes}) => (
                <button
                  key={band.id}
                  type="button"
                  onClick={() => setSelection({ band })}
                  className="group text-left rounded-3xl border border-white/12 bg-white/[0.07] p-4 backdrop-blur-2xl hover:bg-white/[0.11] transition-colors"
                >
                  <div className="flex items-center gap-4">
                    {band.imageUrl ? <img
                      src={band.imageUrl} loading="lazy" decoding="async"
                      alt={band.name_zh}
                      className="h-16 w-16 shrink-0 rounded-2xl object-cover grayscale group-hover:grayscale-0 transition"
                      referrerPolicy="no-referrer"
                    /> : <Users className="h-16 w-16 shrink-0 rounded-2xl bg-white/5 p-4 text-white/45" />}
                    <div>
                      <p className="text-lg font-medium text-white">{band.name_zh || band.name}</p>
                      <p className="mt-1 text-sm text-white/55">{band.genre}</p>
                      {notes.length > 0 ? (
                        <p className="mt-2 text-xs text-white/45">{notes.join(' / ')}</p>
                      ) : multiple ? (
                        <p className="mt-2 text-xs text-white/45">全站阵容</p>
                      ) : null}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>}

        {!!event.description?.trim() && <section className="order-4 px-4 pb-20 md:px-10 md:pb-24">
          <div className="mx-auto max-w-7xl grid gap-8 lg:grid-cols-[0.9fr_1.1fr] border-t border-white/10 pt-10 md:pt-14">
            <div>
              <p className="text-sm text-white/45 font-mono uppercase tracking-wider">Story</p>
              <h2 className="mt-2 text-3xl md:text-5xl font-serif">演出介绍</h2>
            </div>
            <div className="whitespace-pre-wrap text-base md:text-lg leading-9 text-white/72">
              {event.description}
            </div>
          </div>
        </section>}

        {!!event.qr_codes?.length && (
          <section className="order-5 px-4 pb-20 md:px-10 md:pb-24">
            <div className="mx-auto max-w-7xl grid gap-8 lg:grid-cols-[0.9fr_1.1fr] border-t border-white/10 pt-10 md:pt-14">
              <div>
                <p className="text-sm text-white/45 font-mono uppercase tracking-wider">QR Codes</p>
                <h2 className="mt-2 text-3xl md:text-5xl font-serif">二维码</h2>
                <div className="mt-7 flex items-center gap-3 text-white/55">
                  <QrCode size={18} />
                  <span>微信 / 关注 / 联系</span>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-x-3 gap-y-6 sm:gap-x-5 md:grid-cols-2 md:gap-8 xl:grid-cols-3">
                {event.qr_codes.map((qrCode, index) => (
                  <div key={`${qrCode.title}-${index}`} className="group text-center">
                    <div className="relative mx-auto w-full max-w-24 sm:max-w-32 md:max-w-52">
                      <div className="absolute -inset-2 rounded-3xl bg-[linear-gradient(135deg,rgba(var(--glow-a),0.3),rgba(var(--glow-b),0.14))] blur-xl opacity-70 transition-opacity group-hover:opacity-100 md:-inset-4 md:rounded-[2rem] md:blur-2xl" />
                      <div className="relative aspect-square rounded-2xl border border-white/12 bg-white p-1.5 shadow-[0_18px_52px_rgba(0,0,0,0.42)] sm:p-2 md:rounded-[1.35rem] md:p-3 md:shadow-[0_24px_80px_rgba(0,0,0,0.5)]">
                        <img
                          src={qrCode.image_url} loading="lazy" decoding="async"
                          alt={qrCode.title}
                          className="h-full w-full object-contain"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    </div>
                    <p className="mt-2 text-xs font-medium leading-snug text-white/85 md:mt-5 md:text-base md:text-white">{qrCode.title}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
        <div className="mx-auto"><Attendance id={event.id}/></div>
        <Link className="mx-auto py-6 text-orange-200" to={"/community/event/"+event.id}>演出讨论 ↗</Link>
      </main>

      {ticketMessage && <p role="status" className="fixed inset-x-4 bottom-8 z-40 mx-auto w-fit max-w-[90vw] rounded-xl border border-white/20 bg-black px-5 py-3 text-sm text-white">{ticketMessage}</p>}
      {dialogs ? <>
        <dialogs.BandModal
          band={selectedBand ? { ...selectedBand, ...updates[selectedBand.id] } : null}
          onBandUpdated={(id, patch) => setUpdates(previous => ({ ...previous, [id]: patch }))}
          onClose={() => setSelection(null)}
        />
        <dialogs.VenueModal venue={selectedVenue} onClose={() => setSelection(null)} />
      </> : needsDialog && (
        <div className="fixed inset-x-4 bottom-8 z-40 mx-auto flex w-fit items-center gap-4 rounded-xl border border-white/20 bg-black px-5 py-2 text-sm text-white">
          <span role="status">{dialogs === null ? "详情暂时无法加载" : "正在加载详情…"}</span>
          {dialogs === null && <button type="button" className="py-2 underline" onClick={() => setDialogs(undefined)}>重试</button>}
          <button type="button" className="py-2" onClick={cancelLoad}>取消</button>
        </div>
      )}
    </div>
  );
}

function RecapGallery({ photos, stopLabel, stopKey }: {
  photos: EventRecapPhoto[]; stopLabel: string; stopKey: string;
}) {
  const [indexes, setIndexes] = useState<Record<string, number>>({});
  const [failedImage, setFailedImage] = useState<string>();
  const count = photos.length;
  if (!count) return null;
  const index = Math.min(indexes[stopKey] ?? 0, count - 1);
  const photo = photos[index];
  function select(next: number) {
    setFailedImage(undefined);
    setIndexes(previous => ({ ...previous, [stopKey]: (next + count) % count }));
  }
  return (
    <figure className="min-w-0">
      <div className="relative grid aspect-video place-items-center overflow-hidden rounded-2xl border border-white/10 bg-black/40">
        {photo.image_url === failedImage ? (
          <div className="text-center text-white/70">
            照片加载失败
            <button type="button" className="ml-3 min-h-11 underline" onClick={() => setFailedImage(undefined)}>重试</button>
          </div>
        ) : (
          <img key={photo.image_url} role="button" tabIndex={0} style={{cursor:"zoom-in"}} onClick={()=>viewArtwork(photos.map(p=>p.image_url),index,stopLabel)}
            onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.click()}} src={photo.image_url} alt={photo.title || stopLabel + "回顾照片"}
            loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-contain"
            referrerPolicy="no-referrer" onError={() => setFailedImage(photo.image_url)} />
        )}
      </div>
      {count > 1 && (
        <div className="mt-3 flex items-center justify-center gap-3">
          <button type="button" onClick={() => select(index - 1)} aria-label="上一张回顾照片"
            className="grid size-11 place-items-center rounded-full border border-white/20 hover:bg-white/10">
            <ChevronLeft size={20} />
          </button>
          <select aria-label="选择回顾照片" value={index} onChange={event => select(Number(event.target.value))}
            className="min-h-11 rounded-full border border-white/15 bg-stone-900 px-3 text-sm tabular-nums text-white/85">
            {photos.map((_, i) => <option key={i} value={i}>{i + 1} / {count}</option>)}
          </select>
          <button type="button" onClick={() => select(index + 1)} aria-label="下一张回顾照片"
            className="grid size-11 place-items-center rounded-full border border-white/20 hover:bg-white/10">
            <ChevronRight size={20} />
          </button>
        </div>
      )}
      <figcaption aria-live="polite" className="mt-3">
        {photo.title && <p className="text-base font-medium text-white md:text-lg">{photo.title}</p>}
        {photo.caption && <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-white/75">{photo.caption}</p>}
      </figcaption>
    </figure>
  );
}
