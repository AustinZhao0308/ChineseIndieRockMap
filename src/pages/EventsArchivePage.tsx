import ProgressiveRows from "../components/ProgressiveRows";
import { useNearbyImages } from "../hooks/useNearbyImages";
import { useDeferredValue, useMemo, type CSSProperties } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, CalendarDays, ChevronDown, MapPin, Search, Tags } from "lucide-react";
import { normalizeSearch, useCatalogSearch } from "../hooks/useCatalogSearch";
import EventPoster from "../components/EventPoster";
import type { Resource } from "../hooks/useResource";

import { type ArchiveEvent, type LabelSummary, eventSearchText, getEventPath, getEventDateLabel, getEventPlaceLabel, getEventYears, getEventStatus, sortArchiveEvents, sortYearDesc, statusLabel, statusOptions } from "../lib/eventArchive";

const emptyEvents: ArchiveEvent[] = [];

export default function EventsArchivePage({ resource }: { resource: Resource<{ events: ArchiveEvent[] }> }) {
  const observeImage = useNearbyImages();
  const navigate = useNavigate();
  const location = useLocation();
  const { params, query, input, handlers, clear, update } = useCatalogSearch();
  const { value, loading, error, retry } = resource;
  const events = value?.events ?? emptyEvents;
  const status = params.get("status") || "all";
  const labelId = params.get("label") || "all";
  const year = params.get("year") || "all";

  const needle = useDeferredValue(normalizeSearch(query));
  const index = useMemo(() => sortArchiveEvents(events, year).map(event => ({
    event, years: getEventYears(event), status: getEventStatus(event), text: normalizeSearch(eventSearchText(event)),
    date: getEventDateLabel(event), place: getEventPlaceLabel(event)
  })), [events, year]);

  const labelOptions = useMemo(() => {
    const labels = new Map<number, LabelSummary>();
    events.forEach(event => {
      if (event.label) labels.set(event.label.id, event.label);
    });
    return Array.from(labels.values()).sort((a, b) => a.display_name.localeCompare(b.display_name, "zh-Hans-CN"));
  }, [events]);

  const activeLabel = labelOptions.find(label => String(label.id) === labelId);
  const yearOptions = useMemo(() => Array.from(new Set(index.flatMap(item => item.years))).sort(sortYearDesc), [index]);
  const filteredEvents = useMemo(() => index.filter(item =>
    (status === "all" || item.status === status) &&
    (labelId === "all" || String(item.event.label?.id) === labelId) &&
    (year === "all" || item.years.includes(year)) && item.text.includes(needle)
  ), [index, labelId, needle, status, year]);

  const handleBack = () => {
    if (window.history.state?.idx > 0) {
      navigate(-1);
      return;
    }
    navigate("/");
  };

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-[#0a0502] flex items-center justify-center text-[#ff4e00] font-mono route-loading">
        正在加载演出…
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-[100dvh] bg-[#0a0502] flex flex-col items-center justify-center px-6 text-center">
        <p className="text-xl text-white font-serif">演出档案加载失败</p>
        <p className="mt-3 text-sm text-white/50">{error}</p>
        <button type="button" onClick={retry} className="mt-4 text-white/80 underline">重试</button>
        <button type="button" onClick={handleBack} className="mt-8 inline-flex items-center gap-2 rounded-full border border-white/15 px-5 py-2 text-sm text-white/75 hover:bg-white/10 transition-colors">
          <ArrowLeft size={16} />
          返回
        </button>
      </div>
    );
  }

  return (
    <div className="relative min-h-[100dvh] overflow-hidden wrap-anywhere bg-[#0a0502] text-white font-sans">
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_15%_6%,rgba(255,78,0,0.14),transparent_24%),radial-gradient(circle_at_82%_14%,rgba(57,166,154,0.09),transparent_22%),linear-gradient(180deg,#17110d_0%,#0f0d0b_46%,#070605_100%)]" />
      <div className="absolute inset-0 pointer-events-none opacity-[0.22] bg-[linear-gradient(90deg,rgba(255,255,255,0.045)_1px,transparent_1px),linear-gradient(0deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:56px_56px]" />
      <div className="absolute inset-0 pointer-events-none opacity-[0.14] bg-[radial-gradient(circle_at_20px_18px,rgba(255,255,255,0.22)_1px,transparent_1.6px)] bg-[size:23px_23px]" />

      <header className="relative z-10 px-5 pt-[calc(4.25rem+env(safe-area-inset-top))] sm:px-6 md:px-10 md:pt-20 lg:px-12 xl:px-14">
        <div className="mx-auto max-w-[1500px]">
          <div className="flex flex-col gap-4 border-b border-white/10 pb-5 md:flex-row md:items-end md:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded-full border border-[#ff4e00]/35 bg-[#ff4e00]/12 px-3 py-1 text-xs text-[#ffb18a]">Events</span>
                <span className="font-mono text-xs uppercase tracking-[0.32em] text-white/40">Archive Wall</span>
              </div>
              <h1 className="mt-2 text-[clamp(2rem,4vw,3.8rem)] leading-tight font-serif tracking-normal">演出档案</h1>
            </div>
            <div className="flex min-h-11 flex-wrap items-center gap-4 text-sm">
              <span role="status" className="tabular-nums text-white/70"><span className="cat-count inline-block" key={filteredEvents.length}>{filteredEvents.length}</span> / {events.length} 场演出</span>
              {(query || status !== "all" || labelId !== "all" || year !== "all") && (
                <button type="button" onClick={() => clear(["status", "label", "year"])} className="min-h-11 text-[#ffb18a] hover:underline">清空筛选</button>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="relative z-10 px-5 pb-16 pt-6 sm:px-6 md:px-10 md:pt-7 lg:px-12 xl:px-14">
        <div className="mx-auto max-w-[1500px]">
          <section className="rounded-sm border border-white/[0.08] bg-black/20 p-3 shadow-[inset_0_0_80px_rgba(0,0,0,0.25)] md:p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.25fr)_repeat(2,minmax(0,0.65fr))_minmax(0,0.95fr)]">
              <label className="relative block">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/35" size={16} />
                <input
                  ref={input}
                  {...handlers}
                  type="search" aria-label="搜索演出、乐队、城市、场地、厂牌"
                  placeholder="演出、乐队、城市、场地、厂牌"
                  className="h-11 w-full rounded-lg border border-white/10 bg-black/45 pl-9 pr-3 text-base md:text-sm text-white outline-none placeholder:text-white/50 focus:border-[#ff4e00]/70"
                />
              </label>
              <select aria-label="演出状态" value={status} onChange={event => update({ status: event.target.value === "all" ? "" : event.target.value })} className="h-11 w-full min-w-0 rounded-lg border border-white/10 bg-black/45 px-3 text-base md:text-sm text-white outline-none focus:border-[#ff4e00]/70">
                {statusOptions.map(option => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              <select aria-label="演出年份" value={year} onChange={event => update({ year: event.target.value === "all" ? "" : event.target.value })} className="h-11 w-full min-w-0 rounded-lg border border-white/10 bg-black/45 px-3 text-base md:text-sm text-white outline-none focus:border-[#ff4e00]/70">
                <option value="all">全部年份</option>
                {yearOptions.map(option => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
              <label className="relative flex min-h-11 min-w-0 items-center rounded-lg border border-white/10 bg-black/45 py-2 pl-3 pr-8 text-base text-white focus-within:border-[#ff4e00]/70 md:text-sm">
                {/* Keep the native picker. Its selected text cannot wrap, so render it once in the same space. */}
                <span aria-hidden="true" className="min-w-0 wrap-anywhere">{labelId === "all" ? "全部厂牌" : activeLabel?.display_name || "厂牌不可用"}</span>
                <ChevronDown size={14} aria-hidden className="pointer-events-none absolute right-2" />
                <select aria-label="厂牌" value={labelId} onChange={event => update({ label: event.target.value === "all" ? "" : event.target.value })}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
                  <option value="all">全部厂牌</option>
                  {labelId !== "all" && !activeLabel && <option disabled value={labelId}>厂牌不可用</option>}
                  {labelOptions.map(label => (
                    <option key={label.id} value={label.id}>{label.display_name}</option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          <section className="relative mt-6 rounded-sm border border-white/[0.06] bg-black/[0.08] px-3 py-6 shadow-[inset_0_0_80px_rgba(0,0,0,0.34)] md:px-6 md:py-7">
            <div className="pointer-events-none absolute inset-0 opacity-[0.16] bg-[linear-gradient(180deg,transparent_0%,rgba(255,255,255,0.05)_49%,rgba(0,0,0,0.35)_50%,transparent_52%)] bg-[size:100%_148px]" />
            {filteredEvents.length === 0 ? (
              <div className="relative py-16 text-center text-white/65" role="status">{events.length ? "没有符合筛选条件的演出。" : "暂无演出记录。"}</div>
            ) : (
              <ProgressiveRows items={filteredEvents} restoreKey={location.key}>{(rows, more) => (
                <>
                  <div className="relative grid grid-cols-1 gap-y-9 sm:grid-cols-2 sm:gap-x-8 md:grid-cols-[repeat(auto-fill,minmax(170px,1fr))] md:gap-x-8 md:gap-y-10 xl:grid-cols-[repeat(auto-fill,minmax(185px,1fr))]">
                    {rows.map(({ event, date: eventDate, place, status }, index) => {
                      const rotate = ((index % 5) - 2) * 0.35;

                      return (
                        <article key={event.id} className="group mx-auto flex w-full max-w-[292px] flex-col md:max-w-[178px] xl:max-w-[190px]">
                          <Link
                            to={getEventPath(event)}
                            className="cat-poster-link relative block origin-center"
                            style={{ "--paper-angle": `${rotate}deg` } as CSSProperties}
                          >
                            <span className="absolute -top-3 left-1/2 z-20 h-6 w-20 -translate-x-1/2 bg-[#d6c6a0]/75 shadow-[0_2px_8px_rgba(0,0,0,0.25)] backdrop-blur-[1px]" />
                            <span className="absolute inset-0 translate-x-2.5 translate-y-3 rounded-sm bg-black/65 blur-[3px]" />
                            <span className="absolute inset-y-2 -right-1.5 w-1.5 rounded-r-sm bg-[#b9af9e] shadow-[2px_2px_8px_rgba(0,0,0,0.3)]" />
                            <div className="relative overflow-hidden rounded-[0.18rem] border border-white/20 bg-[#e7dfcf] p-[5px] shadow-[0_18px_36px_rgba(0,0,0,0.48)]">
                              <EventPoster observeImage={index === 0 ? undefined : observeImage} loading={index === 0 ? "eager" : "lazy"} fetchPriority={index === 0 ? "high" : "auto"} decoding="async" src={event.image_url} alt={event.title} className="aspect-[3/4] w-full rounded-[0.08rem] object-cover grayscale-[0.08] contrast-[1.04]" referrerPolicy="no-referrer" />
                            </div>
                          </Link>

                          <div className="mt-4 px-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-white/46">
                              <span className="inline-flex items-center gap-1 rounded-full bg-white/8 px-2 py-1">
                                <Tags size={12} />
                                {statusLabel(status)}
                              </span>
                              {eventDate && (
                                <span className="inline-flex min-w-0 items-center gap-1">
                                  <CalendarDays size={12} />
                                  {eventDate}
                                </span>
                              )}
                            </div>
                            <h2 className="mt-2 text-xl font-serif leading-snug text-white md:text-base">
                              <Link to={getEventPath(event)} className="hover:text-[#ffb18a] transition-colors">
                                {event.title}
                              </Link>
                            </h2>
                            <p className="mt-2 flex items-start gap-1.5 text-sm leading-6 text-white/50 md:text-xs md:leading-5">
                              <MapPin size={14} className="mt-1 shrink-0" />
                              {place}
                            </p>
                            {event.label && (
                              <Link to={`/labels/${encodeURIComponent(event.label.username)}`} className="mt-3 inline-flex max-w-full items-center gap-2 rounded-xl border border-white/10 bg-white/7 px-2.5 py-1 text-xs text-white/60 hover:bg-white/12 hover:text-white transition-colors">
                                {event.label.logo_url && <img key={event.label.logo_url} ref={observeImage} data-photo={event.label.logo_url} alt="" loading="lazy" fetchPriority="low" className="h-4 w-4 shrink-0 rounded-full bg-white object-contain" referrerPolicy="no-referrer" />}
                                <span className="min-w-0">{event.label.display_name}</span>
                              </Link>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  {more}
                </>
              )}</ProgressiveRows>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
