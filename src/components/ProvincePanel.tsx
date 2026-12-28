import { categories, thumbnail } from "../lib/mapDirectory";
import { useNearbyImages } from "../hooks/useNearbyImages";
import { type PointerEvent, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { X, MapPin, Building2, Users, Mic2, Coffee, DollarSign, Beer, Heart, Search } from "lucide-react";
import { motion, AnimatePresence, animate, useMotionValue, useReducedMotion } from "motion/react";
import { Province, Band, Venue, RehearsalRoom, Spot } from "../data";

interface ProvincePanelProps {
  province: Province | null;
  unavailable: string;
  pendingCategories: string;
  embedded: boolean;
  onClose: () => void;
  onBandClick: (band: Band) => void;
  onBandCheer: (band: Band) => void;
  pendingCheers: ReadonlySet<number>;
  onVenueClick: (venue: Venue) => void;
  onRehearsalRoomClick: (room: RehearsalRoom) => void;
  onSpotClick: (spot: Spot) => void;
}

const tabs = [
  { id: "bands", title: "乐队", en: "Bands", mobile: "乐队", icon: Users },
  { id: "venues", title: "场地", en: "Venues", mobile: "场地", icon: Building2 },
  { id: "rehearsalRooms", title: "排练房", en: "Rehearsal", mobile: "排练室", icon: Mic2 },
  { id: "spots", title: categories.spots, en: "Spots", mobile: categories.spots, icon: Coffee },
] as const;
type Entry = Band | Venue | RehearsalRoom | Spot;
type RowProps = Omit<ProvincePanelProps, "province" | "onClose" | "pendingCheers" | "unavailable" | "pendingCategories"> & {
  item: Entry;
  pending: boolean;
  observeImage: (image: HTMLImageElement | null) => void | (() => void);
};

const imageMask = {
  maskImage: "linear-gradient(to left, black 20%, transparent 100%)",
  WebkitMaskImage: "linear-gradient(to left, black 20%, transparent 100%)",
};

// Keep unopened rows stable while a single band's cheer is pending or updated.
const DirectoryRow = memo(function DirectoryRow({
  item, pending, embedded, observeImage, onBandClick, onBandCheer, onVenueClick, onRehearsalRoomClick, onSpotClick,
}: RowProps) {
  const [failedImage, setFailedImage] = useState<string>();
  const open = () => {
    if ("genre" in item) onBandClick(item);
    else if ("capacity" in item) onVenueClick(item);
    else if ("priceInfo" in item) onRehearsalRoomClick(item);
    else onSpotClick(item);
  };
  const band = "genre" in item ? item : null;
  const title = item.name_zh || item.name;
  const Icon = embedded ? Heart : Beer;
  const PlaceIcon = "priceInfo" in item ? Mic2 : "type" in item ? Coffee : Building2;
  const color = "priceInfo" in item ? "text-purple-400" : "type" in item ? "text-yellow-400" : "text-[#ff4e00]";
  const tag = band?.genre || ("type" in item ? item.type : "");
  return (
    <div
      data-map-row=""
      onClick={event => {
        event.currentTarget.querySelector<HTMLButtonElement>("h4 button")?.focus({ preventScroll: true });
        open();
      }}
      className="group relative overflow-hidden cursor-pointer rounded-xl border border-white/5 bg-white/5 hover:bg-white/10 hover:border-white/20 motion-safe:hover:translate-x-1 motion-safe:transition-[translate,background-color,border-color] [overflow-wrap:anywhere]"
    >
      {item.imageUrl && !item.imageUrl.includes("picsum.photos/") && failedImage !== item.imageUrl && (
        <div className="absolute inset-y-0 right-0 w-3/5 pointer-events-none opacity-35 group-hover:opacity-60 transition-opacity" style={imageMask}>
          <img key={item.imageUrl} ref={observeImage} data-photo={thumbnail(item.imageUrl)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover mix-blend-luminosity"
            referrerPolicy="no-referrer" onError={event => {
              if (event.currentTarget.getAttribute("src") !== item.imageUrl) event.currentTarget.src = item.imageUrl;
              else setFailedImage(item.imageUrl);
            }} />
        </div>
      )}
      <div className="relative p-4">
        <div className="flex justify-between items-start gap-2">
          {/* Avoid filtered text layers inside the moving WebKit scroll view. */}
          <div className="min-w-0 flex-1 text-shadow-sm">
            <h4 className="text-lg font-medium text-white">
              <button type="button" className="block max-w-full cursor-pointer text-left wrap-anywhere text-shadow-sm">{title}</button>
            </h4>
            {item.name && item.name !== title && <p className="text-xs text-gray-400 mt-1">{item.name}</p>}
          </div>
          {band ? (
            <button
              type="button"
              disabled={!band.dbId || pending}
              aria-busy={pending}
              aria-pressed={Boolean(band.viewerHasCheered)}
              aria-label={embedded
                ? `${band.viewerHasCheered ? "取消喜欢" : "喜欢"}「${title}」`
                : `${band.viewerHasCheered ? "取消" : ""}为${title}干杯`}
              onClick={event => {
                event.stopPropagation();
                onBandCheer(band);
              }}
              className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-xs transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[#ffd470] ${
                band.viewerHasCheered
                  ? 'border-[#ffb400]/60 bg-[#ffb400] text-black'
                  : 'border-[#ffb400]/25 bg-black/50 text-[#ffd470] hover:border-[#ffb400]/70 hover:bg-black/75'
              }`}
            >
              <Icon size={13} fill={band.viewerHasCheered ? 'currentColor' : 'none'} />
              {band.cheerCount || 0}
            </button>
          ) : (
            <PlaceIcon size={16} className={`mt-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity ${color}`} />
          )}
        </div>
        {"address" in item && (
          <div className="space-y-2 mt-3 text-shadow-sm">
            {item.address && <div className="flex items-start gap-2 text-xs text-gray-300">
              <MapPin size={14} className="text-gray-400 mt-0.5 shrink-0" />
              <span className="min-w-0 wrap-anywhere">{item.address}</span>
            </div>}
            {"capacity" in item && (
              <>
                {item.capacity > 0 && <div className="flex items-center gap-2 text-xs text-gray-300">
                  <Users size={14} className="text-gray-400 shrink-0" />
                  <span>可容纳 {item.capacity} 人</span>
                </div>}
                {item.intro && <p className="text-xs text-gray-400 mt-3 pt-3 border-t border-white/5 leading-relaxed">{item.intro}</p>}
              </>
            )}
            {"priceInfo" in item && item.priceInfo && (
              <div className="flex items-center gap-2 text-xs text-gray-300">
                <DollarSign size={14} className="text-gray-400 shrink-0" />
                <span>{item.priceInfo}</span>
              </div>
            )}
          </div>
        )}
        {tag && (
          <div className="mt-3">
            <span className="inline-block max-w-full px-2 py-1 bg-black/50 rounded text-[10px] text-gray-300 uppercase tracking-wider border border-white/5">{tag}</span>
          </div>
        )}
      </div>
    </div>
  );
});

// The 85dvh scroller moves as one layer, leaving 55dvh visible when folded.
// Keeping its height fixed avoids laying out every row on every drag frame.
const foldedOffset = 100 * (85 - 55) / 85;
const desktopBatch = 24;
const mobileBatch = 8;

function ProvinceSheet({ province, onClose, pendingCheers, unavailable, pendingCategories, ...actions }: ProvincePanelProps) {
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]>(() =>
    tabs.find(option => province.cities.some(city => city[option.id]?.length)) ?? tabs[0]
  );
  const [expanded, setExpanded] = useState(false);
  const reduceMotion = useReducedMotion();
  const [mobile] = useState(() => window.matchMedia("(max-width: 767px)"));
  const y = useMotionValue(mobile.matches ? `${foldedOffset}%` : "0%");
  const sheet = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const observeImage = useNearbyImages(true);
  const [query, setSearch] = useState("");
  const batchSize = mobile.matches ? mobileBatch : desktopBatch;
  const [limit, setLimit] = useState(batchSize);
  const more = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<number | null>(null);
  const setQuery = (value: string) => {
    setSearch(value);
    setLimit(batchSize);
  };
  const touchStartY = useRef<number | null>(null);
  const dragged = useRef(false);
  const drag = useRef<{
    id: number; startY: number; startX: number; offset: number; height: number; scroll: number; overrun: number; handle: boolean;
  } | null>(null);

  useEffect(() => {
    const previous = document.activeElement;
    const panel = sheet.current;
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof SVGElement && previous.isConnected && (document.activeElement === document.body || panel?.contains(document.activeElement))) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const query = mobile;
    const sync = () => y.jump(!query.matches || expanded ? "0%" : `${foldedOffset}%`);
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, [expanded, mobile, y]);

  function settle(open: boolean) {
    setExpanded(open);
    const target = open || !mobile.matches ? "0%" : `${foldedOffset}%`;
    const remaining = Math.abs(parseFloat(target) - parseFloat(y.get())) / foldedOffset;
    if (reduceMotion || remaining < .01) y.jump(target);
    else animate(y, target, { duration: .1 + .12 * remaining, ease: "easeOut" });
  }

  // While folded, spend the gesture on lifting the sheet first. Only the
  // distance beyond the upper stop scrolls rows. Expanded lists scroll natively.
  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    dragged.current = false;
    if (!mobile.matches) return;
    const handle = !!(event.target as Element).closest("[data-sheet-handle]");
    if (expanded && !handle) return;
    drag.current = {
      id: event.pointerId, startY: event.clientY, startX: event.clientX, handle,
      height: event.currentTarget.clientHeight, offset: 0, scroll: event.currentTarget.scrollTop, overrun: 0
    };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const origin = drag.current;
    if (!origin || origin.id !== event.pointerId) return;
    const dy = event.clientY - origin.startY;
    if (!dragged.current) {
      if (Math.abs(dy) < 6 || Math.abs(dy) < Math.abs(event.clientX - origin.startX)) return;
      dragged.current = true;
      y.stop();
      origin.offset = parseFloat(y.get());
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const next = origin.offset + dy * 100 / origin.height;
    y.set(`${Math.max(0, Math.min(foldedOffset, next))}%`);
    const overrun = Math.max(0, -next * origin.height / 100);
    if (!origin.handle && overrun !== origin.overrun) {
      origin.overrun = overrun;
      event.currentTarget.scrollTop = origin.scroll + overrun;
    }
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const origin = drag.current;
    if (!origin || origin.id !== event.pointerId) return;
    drag.current = null;
    if (!dragged.current) return;
    const dy = event.clientY - origin.startY;
    settle(event.type === "pointercancel" || Math.abs(dy) < 36 ? expanded : dy < 0);
  }

  const tab = activeTab.id;
  const EmptyIcon = activeTab.icon;
  const tabName = actions.embedded ? activeTab.mobile : activeTab.title;
  const emptyMessage = pendingCategories.includes(activeTab.mobile) ? `正在加载${tabName}…`
    : unavailable.includes(activeTab.mobile)
    ? tabName + "暂时无法加载"
    : query.trim() ? "没有匹配的结果" : "该省份暂无" + tabName + "信息";
  // Search the complete collection, then mount one batch at a time. Keep
  // mounted rows in place so variable-height addresses and keyboard focus
  // survive scrolling, changing a like and closing the detail dialog.
  const { groups, count, total } = useMemo(() => {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    let count = 0;
    let total = 0;
    const groups = province.cities.flatMap(city => {
      const rows: Entry[] = city[tab] ?? [];
      count += rows.length;
      const matches = terms.length ? rows.filter(item => {
        const keywords = [city.name_zh, city.name, item.name, item.name_zh,
          "genre" in item ? item.genre : item.address, "type" in item ? item.type : null].join(" ").toLowerCase();
        return terms.every(term => keywords.includes(term));
      }) : rows;
      const offset = total;
      total += matches.length;
      return matches.length ? [{ city, matches, offset }] : [];
    });
    return { groups, count, total };
  }, [province, tab, query]);

  useEffect(() => {
    if (!more.current || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && entry.target === more.current && document.activeElement !== more.current) {
        setLimit(limit + batchSize);
      }
    }, { root: sheet.current, rootMargin: batchSize === mobileBatch ? "300px 0px" : "800px 0px" });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [limit, total, tab, query, batchSize]);

  useLayoutEffect(() => {
    if (focusNext.current == null) return;
    sheet.current?.querySelectorAll<HTMLButtonElement>("[data-map-row] h4 button")[focusNext.current]?.focus();
    focusNext.current = null;
  }, [limit]);
  return (
    <motion.div
      ref={sheet}
      data-map-panel=""
      role="region"
      aria-label={province.name_zh + "音乐地图"}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        if (query) setQuery("");
        else onClose();
      }}
      style={{ y }}
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClickCapture={event => {
        if (dragged.current && event.detail) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      className={`${expanded ? "" : "max-md:[touch-action:pan-x_pinch-zoom]"} pointer-events-auto relative z-40 h-full w-full overflow-y-auto overscroll-contain rounded-t-3xl border-t border-white/10 bg-[#151619] scroll-pt-32 shadow-[0_-10px_40px_rgba(0,0,0,0.5)] scrollbar-hide md:rounded-none md:border-l md:border-t-0 md:shadow-2xl [overflow-wrap:anywhere]`}
      onScroll={event => {
        if (mobile.matches && !expanded && !drag.current && event.currentTarget.scrollTop > 10) settle(true);
      }}
      onTouchStart={event => {
        touchStartY.current = mobile.matches && expanded && event.currentTarget.scrollTop <= 0
          && event.touches.length === 1 ? event.touches[0].clientY : null;
      }}
      onTouchEnd={event => {
        if (touchStartY.current !== null && event.changedTouches[0].clientY - touchStartY.current > 50) settle(false);
        touchStartY.current = null;
      }}
      onTouchCancel={() => { touchStartY.current = null; }}
    >
      <div className="p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <div className="sticky top-0 z-10 -mx-5 -mt-3 px-5 pt-3 pb-3" style={{ backgroundColor: "var(--sheet, #151619)" }}>
          <button
            type="button"
            aria-label={expanded ? "收起列表" : "展开列表"}
            aria-expanded={expanded}
            className="block w-full touch-none py-4 -mt-3 mb-1 md:hidden"
            onTouchStart={event => event.stopPropagation()}
            data-sheet-handle=""
            onClick={() => settle(!expanded)}
          >
            <span className="block w-12 h-1.5 bg-white/20 rounded-full mx-auto cursor-pointer" />
          </button>
          <div className="flex justify-between items-center gap-3">
            <div>
              <h2 className="province-heading text-4xl font-serif text-white tracking-tight">{province.name_zh}</h2>
              <p className="text-sm text-gray-400 uppercase tracking-widest mt-1">{province.name}</p>
            </div>
            <button ref={closeButton} type="button" aria-label="关闭列表" onClick={onClose}
              className="p-2 rounded-full hover:bg-white/10 transition-colors text-gray-400 hover:text-white">
              <X size={24} />
            </button>
          </div>
        </div>

        <div className="mb-4 mt-2 flex justify-between gap-2 border-b border-white/10 overflow-x-auto scrollbar-hide">
          {tabs.map(option => (
            <button
              key={option.id}
              type="button"
              onClick={() => { setActiveTab(option); setQuery(""); }}
              aria-pressed={tab === option.id}
              className={`min-w-0 pb-3 text-sm font-medium border-b-2 transition-colors ${
                tab === option.id ? 'text-[#ff4e00] border-[#ff4e00]' : 'text-gray-400 border-transparent hover:text-gray-300'
              }`}
            >
              {actions.embedded ? option.mobile : (
                <>{option.title} <span className="block mt-1 text-[10px] uppercase tracking-wider">{option.en}</span></>
              )}
            </button>
          ))}
        </div>

        {(count > 8 || query) && (
          <label className="mb-5 flex items-center gap-2 rounded-xl border border-current/20 px-3 focus-within:border-[#ff4e00]">
            <Search size={16} className="shrink-0 opacity-60" />
            <input type="search" aria-label="搜索当前列表" placeholder={"搜索" + tabName + "或城市"}
              value={query} onChange={event => setQuery(event.target.value)}
              onFocus={() => { if (mobile.matches && !expanded) settle(true); }}
              className="min-w-0 flex-1 py-2 text-base outline-none" />
          </label>
        )}
        <div className="space-y-8">
          {groups.map(({ city, matches, offset }) => offset < limit && (
            <div key={city.name_zh} className="relative">
              <div className="flex flex-wrap items-center gap-2 mb-4 text-[#ff4e00]">
                <MapPin size={18} />
                <h3 className="text-xl font-medium text-white">{city.name_zh}</h3>
                <span className="text-xs text-gray-500 uppercase tracking-wider">{city.name}</span>
              </div>
              <div className="space-y-3 pl-6 border-l border-white/10 ml-[9px]">
                {matches.slice(0, limit - offset).map(item => (
                  <DirectoryRow key={`${tab}:${item.dbId ?? item.id}`} item={item} observeImage={observeImage}
                    pending={tab === "bands" && pendingCheers.has(item.dbId)} {...actions} />
                ))}
              </div>
            </div>
          ))}
          {total > limit && (
            <button type="button" className="w-full py-3 text-sm text-gray-400" ref={more}
              onClick={() => {
                focusNext.current = limit;
                setLimit(limit + batchSize);
              }}>
              继续加载（剩余 {total - limit} 条）
            </button>
          )}
          {!groups.length && (
            <div className="text-center py-12">
              <EmptyIcon size={32} className="mx-auto text-gray-600 mb-4" />
              <p role="status" className="text-gray-400 text-sm">{emptyMessage}</p>
            </div>
          )}
        </div>
        {!expanded && <div className="h-[30dvh] md:hidden" aria-hidden="true" />}
      </div>
    </motion.div>
  );
}

function ProvincePanel(props: ProvincePanelProps) {
  const reduceMotion = useReducedMotion();
  const mobile = window.innerWidth < 768;
  // Warm the small province-name subset on the map, before the first tap.
  useEffect(() => {
    if (mobile) document.fonts?.load('36px "Map Province Serif"').catch(() => {});
  }, [mobile]);
  // The inner sheet already translates down by foldedOffset. Only slide the
  // visible portion into view. Exit must also clear a fully expanded sheet.
  const start = mobile ? { transform: `translate3d(0, ${100 - foldedOffset}%, 0)` } : { x: "100%" };
  return (
    <AnimatePresence>
      {props.province && (
        <motion.div
          initial={reduceMotion ? false : start}
          animate={mobile ? { transform: "translate3d(0, 0%, 0)" } : { x: 0 }}
          exit={mobile ? { transform: "translate3d(0, 100%, 0)" } : { x: "100%" }}
          transition={{ duration: reduceMotion ? 0 : 0.24, ease: mobile ? [0.25, 0.55, 0.25, 1] : "easeOut" }}
          className="absolute bottom-0 right-0 z-40 w-full h-[85dvh] md:top-[3.65rem] md:h-auto md:w-[400px] pointer-events-none"
        >
          <ProvinceSheet key={props.province.name_zh} {...props} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default memo(ProvincePanel);
