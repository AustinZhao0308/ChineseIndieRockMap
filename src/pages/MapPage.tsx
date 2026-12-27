import { useState, useEffect, useMemo, useCallback } from "react";
import { Beer, Heart, X } from "lucide-react";
import ChinaMap from "../components/ChinaMap";
import ProvincePanel from "../components/ProvincePanel";
import BandModal, { useBandCheers } from "../components/BandModal";
import VenueModal from "../components/VenueModal";
import RehearsalRoomModal from "../components/RehearsalRoomModal";
import SpotModal from "../components/SpotModal";
import AdBanner from "../components/AdBanner";
import FeedbackMenu from "../components/FeedbackMenu";
import { Band, Venue, RehearsalRoom, Spot } from "../data";
import { useResource } from "../hooks/useResource";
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

export default function MapPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const isEmbedded = query.get("embed") === "ios";
  const mapTheme = query.get("theme") === "light" ? "light" : "dark";
  const isLight = mapTheme === "light";
  const { data: provinceData, loading, error, updateBand, retry } = useProvinceData();
  const [selectedProvinceId, setSelectedProvinceId] = useState<string | null>(null);
  const [selectedBandId, setSelectedBandId] = useState<number | null>(null);
  const [selectedVenue, setSelectedVenue] = useState<Venue | null>(null);
  const [selectedRehearsalRoom, setSelectedRehearsalRoom] = useState<RehearsalRoom | null>(null);
  const [selectedSpot, setSelectedSpot] = useState<Spot | null>(null);
  const { value: featuredEvent } = useResource<{ slug?: string; id: number; title: string; date_str: string; location: string }>(
    isEmbedded ? null : "/api/featured_events/active"
  );
  const [isAdBannerVisible, setIsAdBannerVisible] = useState(true);
  const [cheerPromptBand, setCheerPromptBand] = useState<Band | null>(null);

  const onBandUpdated = useCallback<typeof updateBand>((id, changes) => {
    updateBand(id, changes);
    if (isEmbedded) notifyCheerSaved();
  }, [isEmbedded, updateBand]);
  const cheers = useBandCheers(onBandUpdated, setCheerPromptBand);
  const selectedProvince = selectedProvinceId ? provinceData[selectedProvinceId] : null;
  // Keep details tied to the current account's directory rather than a stale copy.
  const selectedBand = useMemo(() => {
    if (!selectedProvince || selectedBandId == null) return null;
    for (const city of selectedProvince.cities) {
      const match = city.bands.find(band => band.dbId === selectedBandId);
      if (match) return match;
    }
    return null;
  }, [selectedProvince, selectedBandId]);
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

  const handleClosePanel = useCallback(() => setSelectedProvinceId(null), []);
  const handleBandClick = useCallback((band: Band) => setSelectedBandId(band.dbId), []);
  const loginNext = `${location.pathname}${location.search}`;

  const handleCloseModal = () => {
    setSelectedBandId(null);
    setSelectedVenue(null);
    setSelectedRehearsalRoom(null);
    setSelectedSpot(null);
  };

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
        <div className="absolute left-5 top-[calc(0.85rem+env(safe-area-inset-top))] z-20 flex items-center gap-3 sm:left-6">
          <img loading="lazy" src="/brand/indie-rock-map-mark-orange.png" alt="" width={1400} height={1239} className="h-11 w-auto shrink-0 object-contain" />
          <span className="flex items-end gap-2.5 translate-y-[2px]">
            <img loading="lazy" src="/brand/indie-rock-map-title-white.png" alt="Indie Rock Map" width={2150} height={370} className="h-5 w-auto object-contain" />
            <img loading="lazy" src="/brand/catbeer-records-orange.png" alt="By Catbeer Records" width={2150} height={245} className="h-2.5 w-auto translate-y-[1px] object-contain" />
          </span>
        </div>
      )}

      {!isEmbedded && <div className="absolute left-5 right-5 z-10 pointer-events-none sm:left-6 sm:right-6 md:left-10 md:right-auto lg:left-12 xl:left-14 top-[calc(4.05rem+env(safe-area-inset-top))] md:top-[4.9rem]">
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
        onProvinceClick={setSelectedProvinceId}
        selectedProvinceId={selectedProvinceId}
        provinceData={provinceData}
        theme={mapTheme}
      />

      {/* Side Panel */}
      <ProvincePanel
        province={selectedProvince}
        onClose={handleClosePanel}
        onBandClick={handleBandClick}
        embedded={isEmbedded}
        pendingCheers={cheers.pending}
        onBandCheer={cheers.toggle}
        onVenueClick={setSelectedVenue}
        onRehearsalRoomClick={setSelectedRehearsalRoom}
        onSpotClick={setSelectedSpot}
      />

      <BandModal band={selectedBand} onClose={handleCloseModal} cheers={cheers} />

      {cheerPromptBand && (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-black/65 p-5 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-labelledby="cheer-login-title" onKeyDown={event => { if (event.key === "Escape") setCheerPromptBand(null); }} className="w-full max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere] max-w-sm rounded-2xl border border-white/10 bg-[#171313] p-6 text-white shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#ffb400] text-black">
                {isEmbedded ? <Heart size={20} fill="currentColor" /> : <Beer size={20} fill="currentColor" />}
              </div>
              <button autoFocus type="button" onClick={() => setCheerPromptBand(null)} className="rounded-full p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white" aria-label="关闭">
                <X size={20} />
              </button>
            </div>
            <h2 id="cheer-login-title" className="mt-5 text-xl font-semibold">{isEmbedded ? `喜欢「${cheerPromptBand.name_zh}」？` : `先登录，再为 ${cheerPromptBand.name_zh} 干杯`}</h2>
            <p className="mt-2 text-sm leading-6 text-white/55">{isEmbedded ? "登录后点爱心，就能在「我的」里找到这支乐队。" : "注册一个昵称和密码，即可在地图与 Catbeer 猫啤 App 使用同一账户。"}</p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button type="button" onClick={() => navigate(`/login?mode=register&next=${encodeURIComponent(loginNext)}`)} className="h-11 rounded-lg bg-white text-sm font-semibold text-black transition-colors hover:bg-white/85">注册账号</button>
              <button type="button" onClick={() => navigate(`/login?next=${encodeURIComponent(loginNext)}`)} className="h-11 rounded-lg border border-white/15 text-sm font-semibold transition-colors hover:bg-white/10">去登录</button>
            </div>
          </div>
        </div>
      )}

      {/* Venue Modal */}
      <VenueModal
        venue={selectedVenue}
        onClose={handleCloseModal}
      />

      {/* Rehearsal Room Modal */}
      <RehearsalRoomModal
        room={selectedRehearsalRoom}
        onClose={handleCloseModal}
      />

      {/* Spot Modal */}
      <SpotModal
        spot={selectedSpot}
        onClose={handleCloseModal}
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
