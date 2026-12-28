import { AnimatePresence } from "motion/react";
import MapSearch from "../components/MapSearch";
import { detailKey, findDetail, drawBand } from "../lib/mapDirectory";
import { getEventStatus } from "../lib/eventArchive";
import * as navImages from "../lib/navImages";
import { useRef, useState, useEffect, useMemo, useCallback } from "react";
import { Beer, Heart, Search, Shuffle, X } from "lucide-react";
import type { MapRequests } from "../hooks/useMapRequests";
import { handleDialogKey, useDialogFocus } from "../components/MapDetails";
import ChinaMap from "../components/ChinaMap";
import ProvincePanel from "../components/ProvincePanel";
import BandModal, { useBandCheers } from "../components/BandModal";
import VenueModal from "../components/VenueModal";
import RehearsalRoomModal from "../components/RehearsalRoomModal";
import SpotModal from "../components/SpotModal";
import AdBanner from "../components/AdBanner";
import FeedbackMenu from "../components/FeedbackMenu";
import type { Band, Venue, RehearsalRoom, Spot } from "../data";
import { useProvinceData } from "../hooks/useProvinceData";
import { useLocation, useNavigate } from "react-router-dom";

function notifyCheerSaved() {
  if (window.top !== window || window.location.origin !== "https://indierockmap.top" ||
      window.location.pathname !== "/" || new URLSearchParams(window.location.search).get("embed") !== "ios") return;
  const bridge = (window as typeof window & {
    webkit?: { messageHandlers?: { mapCheerChanged?: { postMessage: (status: "saved") => void } } };
  }).webkit?.messageHandlers?.mapCheerChanged;
  // Older apps have no handler. A detached WebView cannot undo a successful API write.
  try { bridge?.postMessage("saved"); } catch { /* The app also refreshes on tab exit. */ }
}

type MapSelection = {
  province: string;
  kind?: "bands" | "venues" | "rehearsalRooms" | "spots";
  id?: number | string;
  discovery?: boolean;
};

export default function MapPage({ requests }: { requests: MapRequests }) {
  const navigate = useNavigate();
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const isEmbedded = query.get("embed") === "ios";
  const mapTheme = query.get("theme") === "light" ? "light" : "dark";
  const isLight = mapTheme === "light";
  const { data: provinceData, loading, error, unavailable, pending, recovering, updateBand, retry } = useProvinceData(requests);
  // Store only public IDs. Browser Back/Forward traverses detail → province → map.
  // The app owns its navigation stack, so the iOS embed never pushes web history.
  const [embeddedSelection, setEmbeddedSelection] = useState<MapSelection | null>(null);
  const key = !isEmbedded && query.get("map");
  const direct = useMemo(() => key ? findDetail(provinceData, key) : undefined, [key, provinceData]);
  const searching = !isEmbedded && !!location.state?.mapSearch;
  const selection: MapSelection | null = isEmbedded ? embeddedSelection : location.state?.mapSelection
    ?? (direct ? { province: direct.province, kind: direct.kind, id: direct.item.dbId } : null);
  const selectedProvinceId = selection?.province ?? null;
  const select = useCallback((next: MapSelection, replace = false) => {
    if (isEmbedded) setEmbeddedSelection(next);
    else {
      const params = new URLSearchParams(location.search);
      if (next.kind && typeof next.id === "number") params.set("map", detailKey(next.kind, next.id));
      else params.delete("map");
      navigate({ pathname: location.pathname, search: params.toString(), hash: location.hash },
        { replace, state: { mapSelection: next, mapSearch: searching } });
    }
  }, [isEmbedded, navigate, searching, location.pathname, location.search, location.hash]);
  const openProvince = useCallback((province: string) => {
    select({ province }, Boolean(selectedProvinceId));
  }, [select, selectedProvinceId]);
  const openDetail = useMemo(() => {
    const open = (kind: MapSelection["kind"]) => (item: Band | Venue | RehearsalRoom | Spot) => {
      if (selectedProvinceId) select({ province: selectedProvinceId, kind, id: item.dbId ?? item.id });
    };
    return { bands: open("bands"), venues: open("venues"), rooms: open("rehearsalRooms"), spots: open("spots") };
  }, [select, selectedProvinceId]);
  const close = useCallback(() => {
    if (isEmbedded) setEmbeddedSelection(value => value?.kind ? { province: value.province } : null);
    else if (key && !location.state?.mapSelection) {
      const params = new URLSearchParams(location.search);
      params.delete("map");
      params.delete("name");
      navigate({ search: params.toString() }, { replace: true });
    } else navigate(-1);
  }, [isEmbedded, navigate, key, location.search, location.state]);
  const { featuredEvent } = requests;
  const [isAdBannerVisible, setIsAdBannerVisible] = useState(true);
  const [cheerPromptBand, setCheerPromptBand] = useState<Band | null>(null);

  const closePrompt = useDialogFocus(!!cheerPromptBand);
  const onBandUpdated = useCallback<typeof updateBand>((id, changes) => {
    updateBand(id, changes);
    if (isEmbedded) notifyCheerSaved();
  }, [isEmbedded, updateBand]);
  const cheers = useBandCheers(onBandUpdated, setCheerPromptBand);
  const selectedProvince = selectedProvinceId ? provinceData[selectedProvinceId] : null;
  const selectedItem = useMemo(() => {
    if (!selectedProvince || !selection?.kind) return null;
    for (const city of selectedProvince.cities) {
      const item = city[selection.kind]?.find(entry => (entry.dbId ?? entry.id) === selection.id);
      if (item) return item;
    }
    return null;
  }, [selectedProvince, selection]);
  const selectedBand = selection?.kind === "bands" ? selectedItem as Band : null;
  const selectedVenue = selection?.kind === "venues" ? selectedItem as Venue : null;
  const selectedRehearsalRoom = selection?.kind === "rehearsalRooms" ? selectedItem as RehearsalRoom : null;
  const selectedSpot = selection?.kind === "spots" ? selectedItem as Spot : null;
  const panelOpen = Boolean(selectedProvince);

  useEffect(() => {
    if (!isEmbedded) return;

    const bridge = (window as typeof window & {
      webkit?: {
        messageHandlers?: {
          mapPanelState?: { postMessage: (payload: { isOpen: boolean }) => void };
        };
      };
    }).webkit?.messageHandlers?.mapPanelState;

    bridge?.postMessage({ isOpen: panelOpen });
  }, [isEmbedded, panelOpen]);

  const openLogin = (register: boolean) => {
    const next = encodeURIComponent(location.pathname + location.search);
    navigate(`/login?${register ? "mode=register&" : ""}next=${next}`, { state: { fromMap: !isEmbedded } });
  };
  useEffect(() => { setCheerPromptBand(null); }, [location.key]);

  const discovery = !!selection?.discovery;
  const allBands = useMemo(() => Object.entries(provinceData).flatMap(([province, group]) =>
    group.cities.flatMap(city => (city.bands ?? []).flatMap(item => item.dbId == null ? [] : [{ province, id: item.dbId }]))
  ), [provinceData]);
  const seen = useRef(new Set<number>());
  const lastBand = useRef<number | undefined>(undefined);
  function discover() {
    const hit = drawBand(allBands, seen.current, lastBand.current);
    if (!hit) return;
    lastBand.current = hit.id;
    // A whole discovery session takes just one Back action to dismiss.
    select({ ...hit, kind: "bands", discovery: true }, discovery);
  }

  const background = isEmbedded ? (isLight ? "#fff" : "#000") : (isLight ? "#f6f3ed" : "#0a0502");
  if (loading || error) {
    return (
      <div style={{ background }} className="w-full h-[100dvh] flex flex-col items-center justify-center p-6 text-center">
        {error ? (
          <>
            <p role="alert" className={isLight ? "text-zinc-700" : "text-zinc-300"}>{error}</p>
            <button type="button" onClick={retry} className="mt-6 px-6 py-2 bg-[#ff4e00] text-white rounded-full hover:bg-[#e04400] transition-colors">
              重试
            </button>
          </>
        ) : (
          <p role="status" className={`delayed-status ${isLight ? "text-zinc-700" : "text-zinc-300"}`}>正在加载地图…</p>
        )}
      </div>
    );
  }

  return (
    <div data-ios-map={isEmbedded ? "2" : undefined} className="w-full h-[100dvh] overflow-hidden font-sans relative" style={{ background }}>
      {isEmbedded && (
        <div className="pointer-events-none absolute left-5 top-[calc(0.85rem+env(safe-area-inset-top))] z-20 flex items-center gap-3 sm:left-6">
          <img loading="lazy" srcSet={navImages.mark} src="/brand/indie-rock-map-mark-orange.png" alt="" width={1400} height={1239} className="h-11 w-auto shrink-0 object-contain" />
          <span className="flex items-end gap-2.5 translate-y-[2px]">
            <img loading="lazy" srcSet={navImages.title} src="/brand/indie-rock-map-title-white.png" alt="Indie Rock Map" width={2150} height={370} className={isLight ? "h-5 w-auto object-contain brightness-0" : "h-5 w-auto object-contain"} />
            <img loading="lazy" srcSet={navImages.records} src="/brand/catbeer-records-orange.png" alt="By Catbeer Records" width={2150} height={245} className="h-2.5 w-auto translate-y-[1px] object-contain" />
          </span>
        </div>
      )}

      {(unavailable || recovering) && (
        <div role="alert" className="absolute left-5 right-20 top-[calc(7.3rem+env(safe-area-inset-top))] z-30 flex w-fit max-w-[calc(100%-6.5rem)] items-center gap-3 rounded-xl bg-zinc-900 px-3 text-sm text-white md:top-36">
          <span>{recovering ? "重新加载中…" : unavailable + "暂时无法加载"}</span>
          <button type="button" disabled={recovering} onClick={retry} className="h-11 shrink-0 text-orange-300 disabled:opacity-50">重试</button>
        </div>
      )}
      {!isEmbedded && !panelOpen && !key && (
        <div className="contents md:block md:absolute md:z-20 md:top-20 md:left-10 md:w-96">
          <div className="flex gap-2 max-md:absolute max-md:inset-x-5 max-md:bottom-[calc(1.25rem+env(safe-area-inset-bottom))] max-md:z-20 h-13 md:h-11">
            <button aria-label="全站搜索" onClick={() => navigate(location.pathname + location.search, { state: { mapSearch: true } })}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-white/15 bg-[#191617]/95 px-4 text-sm text-white/70 hover:border-orange-400">
              <Search size={17} className="shrink-0 text-[#ff6a2b]"/>
              <span className="truncate">搜索乐队、地点<span className="hidden min-[420px]:inline">、城市、风格</span></span>
            </button>
            {allBands.length > 0 && <button type="button" onClick={discover}
              className="inline-flex shrink-0 items-center gap-2 rounded-full bg-[#ff733b] px-4 text-sm font-semibold text-black hover:bg-orange-300 active:bg-orange-500">
              <Shuffle size={17}/>随机发现
            </button>}
          </div>
          {!unavailable && !recovering && !pending.includes("乐队") && <p className={`max-md:absolute max-md:left-5 max-md:top-[calc(4.75rem+env(safe-area-inset-top))] max-md:z-20 md:mt-3 md:ml-3 text-xs pointer-events-none ${isLight ? "text-black/60" : "text-white/55"}`}>
            已收录 <strong className="text-[#ff6a2b]">{allBands.length}</strong> 支乐队 · 点击省份探索
          </p>}
        </div>
      )}
      <AnimatePresence>
        {searching && <MapSearch data={provinceData} onSelect={({ province, kind, item }) => select({ province, kind, id: item.dbId ?? item.id })}
          close={close} covered={!!selectedItem} pending={pending} unavailable={unavailable} />}
      </AnimatePresence>
      {key && !selectedItem && !pending && !unavailable && (
        <button onClick={close} className="absolute left-1/2 top-1/3 -translate-x-1/2 z-[58] rounded-xl bg-zinc-800 text-white p-4">未找到这条资料 · 返回地图</button>
      )}

      {/* Main Map */}
      <ChinaMap
        onProvinceClick={openProvince}
        selectedProvinceId={selectedProvinceId}
        provinceData={provinceData}
        theme={mapTheme}
      />

      {/* Side Panel */}
      <ProvincePanel
        province={discovery || searching || (key && !location.state?.mapSelection) ? null : selectedProvince}
        unavailable={unavailable}
        pendingCategories={pending}
        onClose={close}
        onBandClick={openDetail.bands}
        embedded={isEmbedded}
        pendingCheers={cheers.pending}
        onBandCheer={cheers.toggle}
        onVenueClick={openDetail.venues}
        onRehearsalRoomClick={openDetail.rooms}
        onSpotClick={openDetail.spots}
      />

      <BandModal band={selectedBand}
        onNext={discovery && allBands.length > 1 ? discover : undefined} onClose={close} cheers={cheers} />

      {cheerPromptBand && (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-black/65 p-5 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-labelledby="cheer-login-title" onKeyDown={event => handleDialogKey(event, () => setCheerPromptBand(null))} className="w-full max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere] max-w-sm rounded-2xl border border-white/10 bg-[#171313] p-6 text-white shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#ffb400] text-black">
                {isEmbedded ? <Heart size={20} fill="currentColor" /> : <Beer size={20} fill="currentColor" />}
              </div>
              <button ref={closePrompt} type="button" onClick={() => setCheerPromptBand(null)} className="rounded-full p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white" aria-label="关闭">
                <X size={20} />
              </button>
            </div>
            <h2 id="cheer-login-title" className="mt-5 text-xl font-semibold">{isEmbedded ? `喜欢「${cheerPromptBand.name_zh || cheerPromptBand.name}」？` : `先登录，再为 ${cheerPromptBand.name_zh || cheerPromptBand.name} 干杯`}</h2>
            <p className="mt-2 text-sm leading-6 text-white/55">{isEmbedded ? "登录后点爱心，就能在「我的」里找到这支乐队。" : "地图和猫啤 App 共用账号。登录后可回到这里继续。"}</p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button type="button" onClick={() => openLogin(true)} className="h-11 rounded-lg bg-white text-sm font-semibold text-black transition-colors hover:bg-white/85">注册账号</button>
              <button type="button" onClick={() => openLogin(false)} className="h-11 rounded-lg border border-white/15 text-sm font-semibold transition-colors hover:bg-white/10">去登录</button>
            </div>
          </div>
        </div>
      )}

      {/* Venue Modal */}
      <VenueModal
        venue={selectedVenue}
        onClose={close}
      />

      {/* Rehearsal Room Modal */}
      <RehearsalRoomModal
        room={selectedRehearsalRoom}
        onClose={close}
      />

      {/* Spot Modal */}
      <SpotModal
        spot={selectedSpot}
        onClose={close}
      />

      <div className={`pointer-events-none absolute inset-x-5 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 transition-opacity duration-150 md:inset-x-6 md:bottom-6 ${panelOpen ? "max-md:invisible max-md:opacity-0" : ""}`}>
        {!isEmbedded && featuredEvent && !["ended", "cancelled"].includes(getEventStatus(featuredEvent)) && isAdBannerVisible && (
          <AdBanner event={featuredEvent} onClose={() => setIsAdBannerVisible(false)} />
        )}
      </div>
      <div className={`absolute right-5 z-30 transition-opacity duration-150 md:right-6 ${isEmbedded ? "bottom-6" : "top-[calc(4rem+env(safe-area-inset-top))] md:top-auto md:bottom-6"} ${panelOpen ? "invisible opacity-0" : ""}`}>
        <FeedbackMenu showSubmissionLink={!isEmbedded} />
      </div>
    </div>
  );
}
