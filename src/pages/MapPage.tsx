import * as navImages from "../lib/navImages";
import { useState, useEffect, useMemo, useCallback } from "react";
import { Beer, Heart, X } from "lucide-react";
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
  const selection: MapSelection | null = isEmbedded ? embeddedSelection : location.state?.mapSelection;
  const selectedProvinceId = selection?.province ?? null;
  const select = useCallback((next: MapSelection, replace = false) => {
    if (isEmbedded) setEmbeddedSelection(next);
    else navigate(location.pathname + location.search + location.hash, { replace, state: { mapSelection: next } });
  }, [isEmbedded, navigate, location.pathname, location.search, location.hash]);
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
    else navigate(-1);
  }, [isEmbedded, navigate]);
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

  const totalBands = useMemo(() => {
    return Object.values(provinceData).reduce((provinceTotal, province) => {
      return provinceTotal + province.cities.reduce((cityTotal, city) => {
        return cityTotal + (city.bands?.length || 0);
      }, 0);
    }, 0);
  }, [provinceData]);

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
        <div role="alert" className="absolute left-5 right-20 top-[calc(4rem+env(safe-area-inset-top))] z-20 flex w-fit max-w-[calc(100%-6.5rem)] items-center gap-3 rounded-xl bg-zinc-900 px-3 text-sm text-white md:top-20">
          <span>{recovering ? "重新加载中…" : unavailable + "暂时无法加载"}</span>
          <button type="button" disabled={recovering} onClick={retry} className="h-11 shrink-0 text-orange-300 disabled:opacity-50">重试</button>
        </div>
      )}
      {!isEmbedded && !unavailable && !recovering && !pending.includes("乐队") && <div className="absolute left-5 right-5 z-10 pointer-events-none sm:left-6 sm:right-6 md:left-10 md:right-auto lg:left-12 xl:left-14 top-[calc(4.05rem+env(safe-area-inset-top))] md:top-[4.9rem]">
        <div className={`inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-2 text-[11px] backdrop-blur-xl md:px-4 md:text-xs ${isLight ? 'border-black/10 bg-white/72 text-black/58' : 'border-white/[0.08] bg-black/28 text-white/58'}`}>
          <span>
            已收录 <span className="font-semibold text-[#ff6a2b]">{totalBands}</span> 支乐队
          </span>
          <span className={`hidden md:inline ${isLight ? 'text-black/28' : 'text-white/28'}`}>·</span>
          <span className="hidden md:inline">点击高亮省份探索当地音乐现场</span>
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff4e00] shadow-[0_0_14px_rgba(255,78,0,0.72)]" />
        </div>
      </div>}

      {/* Main Map */}
      <ChinaMap
        onProvinceClick={openProvince}
        selectedProvinceId={selectedProvinceId}
        provinceData={provinceData}
        theme={mapTheme}
      />

      {/* Side Panel */}
      <ProvincePanel
        province={selectedProvince}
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

      <BandModal band={selectedBand} onClose={close} cheers={cheers} />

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

      <div className={`pointer-events-none absolute inset-x-4 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] z-30 transition-opacity duration-150 md:inset-x-6 md:bottom-6 ${panelOpen ? "max-md:invisible max-md:opacity-0" : ""}`}>
        {!isEmbedded && featuredEvent && isAdBannerVisible && (
          <AdBanner event={featuredEvent} onClose={() => setIsAdBannerVisible(false)} />
        )}
      </div>
      <div className={`absolute right-5 z-30 transition-opacity duration-150 md:right-6 ${isEmbedded ? "bottom-6" : "top-[calc(4rem+env(safe-area-inset-top))] md:top-auto md:bottom-6"} ${panelOpen ? "invisible opacity-0" : ""}`}>
        <FeedbackMenu showSubmissionLink={!isEmbedded} />
      </div>
    </div>
  );
}
