import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Headphones, Music, BookHeart, Beer, Heart } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useLocation, useNavigate } from "react-router-dom";
import type { Band } from "../data";
import { useSession } from "../hooks/useSession";
import type { BandUpdate } from "../lib/provinceDirectory";
import MapDetails from "./MapDetails";

const BandWorks = lazy(() => import("../pages/MusicPages").then(module => ({ default: module.BandWorks })));

interface BandModalProps {
  band: Band | null;
  onClose: () => void;
  onBandUpdated?: (bandId: string, updates: BandUpdate) => void;
  onRequireSignIn?: (band: Band) => void;
  cheers?: ReturnType<typeof useBandCheers>;
}

// The list and details share one in-flight action per band. Changing accounts
// invalidates old responses, including a late 401 from the previous session.
export function useBandCheers(onUpdated: BandModalProps["onBandUpdated"], onRequireSignIn: (band: Band) => void) {
  const { appToken } = useSession();
  const requests = useRef(new Map<number, AbortController>());
  const [pending, setPending] = useState<ReadonlySet<number>>(new Set());
  const [failed, setFailed] = useState<Band | null>(null);

  useEffect(() => {
    const active = requests.current;
    setPending(current => current.size ? new Set<number>() : current);
    setFailed(null);
    return () => {
      active.forEach(controller => controller.abort());
      active.clear();
    };
  }, [appToken]);

  useEffect(() => {
    if (!failed) return;
    const timer = window.setTimeout(() => setFailed(null), 4000);
    return () => window.clearTimeout(timer);
  }, [failed]);

  const toggle = useCallback(async (band: Band) => {
    const id = band.dbId;
    if (!id || requests.current.has(id)) return;
    if (!appToken) {
      onRequireSignIn(band);
      return;
    }
    if (localStorage.getItem("catbeerUserToken") !== appToken) return;
    const controller = new AbortController();
    const current = () => requests.current.get(id) === controller && localStorage.getItem("catbeerUserToken") === appToken;
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    requests.current.set(id, controller);
    setPending(new Set(requests.current.keys()));
    setFailed(null);
    try {
      const response = await fetch(`/api/bands/${id}/cheers`, {
        method: band.viewerHasCheered ? "DELETE" : "POST",
        headers: { Authorization: `Bearer ${appToken}` },
        signal: controller.signal,
      });
      if (!current()) return;
      if (response.status === 401) {
        localStorage.removeItem("catbeerUserToken");
        window.dispatchEvent(new Event("catbeeruserchange"));
        onRequireSignIn(band);
        return;
      }
      if (!response.ok) throw new Error("Unable to update cheer");
      const { cheered, cheerCount } = await response.json();
      if (typeof cheered !== "boolean" || !Number.isSafeInteger(cheerCount) || cheerCount < 0) {
        throw new Error("Invalid cheer response");
      }
      if (current()) onUpdated?.(band.id, { viewerHasCheered: cheered, cheerCount });
    } catch {
      if (current()) setFailed(band);
    } finally {
      window.clearTimeout(timeout);
      if (requests.current.get(id) === controller) {
        requests.current.delete(id);
        setPending(new Set(requests.current.keys()));
      }
    }
  }, [appToken, onUpdated, onRequireSignIn]);

  return { pending, toggle, failed };
}

function StandaloneBandModal(props: BandModalProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const next = encodeURIComponent(location.pathname + location.search);
  const cheers = useBandCheers(props.onBandUpdated, props.onRequireSignIn ?? (() => navigate(`/login?next=${next}`)));
  return <BandDetails {...props} cheers={cheers} />;
}

export default function BandModal(props: BandModalProps) {
  return props.cheers ? <BandDetails {...props} /> : <StandaloneBandModal {...props} />;
}

function BandDetails({ band, onClose, cheers }: BandModalProps) {
  const { search } = useLocation();
  const embedded = new URLSearchParams(search).get("embed") === "ios";
  const Icon = embedded ? Heart : Beer;
  const hasCheered = Boolean(band?.viewerHasCheered);
  const title = band?.name_zh || band?.name;

  return (
    <>
      <AnimatePresence>
        {band && (
          <MapDetails
            key={band.dbId ?? band.id}
            item={band}
            onClose={onClose}
            title="乐队介绍"
            contactHint="仅供演出邀约及商务合作"
            badge={
              <span className="inline-block max-w-full mr-1 px-3 py-1 bg-[#ff4e00]/20 text-[#ff4e00] border border-[#ff4e00]/30 rounded-full text-xs font-medium uppercase tracking-widest mb-3">
                {band.genre}
              </span>
            }
            action={band.dbId != null && (
              <button
                type="button"
                onClick={() => cheers.toggle(band)}
                disabled={cheers.pending.has(band.dbId)}
                aria-pressed={hasCheered}
                aria-label={embedded ? `${hasCheered ? "取消喜欢" : "喜欢"}「${title}」` : `${hasCheered ? "取消" : ""}为${title}干杯`}
                className={`mb-1 inline-flex h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors disabled:opacity-60 ${
                  hasCheered
                    ? 'border-[#ffb400]/60 bg-[#ffb400] text-black'
                    : 'border-white/25 bg-black/35 text-white hover:border-[#ffb400]/70 hover:text-[#ffd470]'
                }`}
              >
                <Icon size={17} fill={hasCheered ? 'currentColor' : 'none'} />
                <span>{band.cheerCount || 0}</span>
              </button>
            )}
            works={!embedded && band.dbId != null && (
              <Suspense fallback={<p role="status" className="text-sm text-gray-400">正在加载作品…</p>}>
                <BandWorks bandId={band.dbId} />
              </Suspense>
            )}
          >
            {(band.neteaseUrl || band.xiaohongshuUrl) && <div>
              <h3 className="text-sm text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                <Headphones size={16} /> 作品与动态
              </h3>
              <div className="flex flex-col gap-4">
                {band.neteaseUrl && (
                  <a href={band.neteaseUrl} target="_blank" rel="noopener noreferrer"
                    className="group flex items-center gap-4 bg-[#C20C0C]/10 hover:bg-[#C20C0C]/20 rounded-xl p-4 border border-[#C20C0C]/30 transition-colors">
                    <div className="w-12 h-12 rounded-full bg-[#C20C0C] flex items-center justify-center text-white shadow-[0_0_15px_rgba(194,12,12,0.4)] group-hover:scale-110 transition-transform shrink-0">
                      <Music size={20} />
                    </div>
                    <div className="flex flex-col">
                      <span className="text-white font-medium text-sm mb-0.5">网易云音乐</span>
                      <span className="text-xs text-gray-400 group-hover:text-gray-300 transition-colors">主页试听</span>
                    </div>
                  </a>
                )}
                {band.xiaohongshuUrl && (
                  <a href={band.xiaohongshuUrl} target="_blank" rel="noopener noreferrer"
                    className="group flex items-center gap-4 bg-[#ff2442]/10 hover:bg-[#ff2442]/20 rounded-xl p-4 border border-[#ff2442]/30 transition-colors">
                    <div className="w-12 h-12 rounded-full bg-[#ff2442] flex items-center justify-center text-white shadow-[0_0_15px_rgba(255,36,66,0.4)] group-hover:scale-110 transition-transform shrink-0">
                      <BookHeart size={20} />
                    </div>
                    <div className="flex flex-col">
                      <span className="text-white font-medium text-sm mb-0.5">小红书</span>
                      <span className="text-xs text-gray-400 group-hover:text-gray-300 transition-colors">查看动态</span>
                    </div>
                  </a>
                )}
              </div>
            </div>}
          </MapDetails>
        )}
      </AnimatePresence>
      {cheers.failed && (
        <div role="alert" className="pointer-events-none fixed bottom-10 left-6 right-6 z-[90] mx-auto max-w-xs rounded-lg bg-zinc-900 p-3 text-center text-sm text-white [overflow-wrap:anywhere]">
          暂时无法更新「{cheers.failed.name_zh || cheers.failed.name}」，请稍后重试
        </div>
      )}
    </>
  );
}
