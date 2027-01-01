import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { BandFollowCaption, BandFollowIcon } from "./BandFollowIcon";
import { AnimatePresence } from "motion/react";
import { useLocation, useNavigate } from "react-router-dom";
import type { Band } from "../data";
import { useResource } from "../hooks/useResource";
import { useSession } from "../hooks/useSession";
import type { BandUpdate } from "../lib/provinceDirectory";
import type { BandPageData } from "../lib/releases";
import MapDetails from "./MapDetails";

const BandWorks = lazy(() => import("../pages/MusicPages").then(module => ({ default: module.BandWorks })));

interface BandModalProps {
  band: Band | null;
  onNext?: () => void;
  onClose: () => void;
  onBandUpdated?: (bandId: string, updates: BandUpdate) => void;
  onRequireSignIn?: (band: Band) => void;
  follows?: ReturnType<typeof useBandFollows>;
}

// The list and details share one in-flight action per band. Changing accounts
// invalidates old responses, including a late 401 from the previous session.
export function useBandFollows(onUpdated: BandModalProps["onBandUpdated"], onRequireSignIn: (band: Band) => void) {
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
      const response = await fetch(`/api/community/organizations/band/${id}`, {
        method: "POST",
        body: JSON.stringify({ following: !band.viewerHasCheered }),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${appToken}` },
        signal: controller.signal,
      });
      if (!current()) return;
      if (response.status === 401) {
        localStorage.removeItem("catbeerUserToken");
        window.dispatchEvent(new Event("catbeeruserchange"));
        onRequireSignIn(band);
        return;
      }
      if (!response.ok) throw new Error("Unable to update follow");
      const { following, fans } = await response.json();
      if (typeof following !== "boolean" || !Number.isSafeInteger(fans) || fans < 0) {
        throw new Error("Invalid follow response");
      }
      if (current()) onUpdated?.(band.id, { viewerHasCheered: following, cheerCount: fans });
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
  const follows = useBandFollows(props.onBandUpdated, props.onRequireSignIn ?? (() => navigate(`/login?next=${next}`)));
  return <BandDetails {...props} follows={follows} />;
}

export default function BandModal(props: BandModalProps) {
  return props.follows ? <BandDetails {...props} /> : <StandaloneBandModal {...props} />;
}

function BandDetails({ band, onClose, onNext, follows }: BandModalProps) {
  const { search } = useLocation();
  const embedded = new URLSearchParams(search).get("embed") === "ios";
  const hub = useResource<BandPageData>(!embedded && band?.dbId != null ? `/api/band-hubs/${band.dbId}` : null);
  const following = Boolean(band?.viewerHasCheered);
  const title = band?.name_zh || band?.name;

  return (
    <>
      <AnimatePresence>
        {band && (
          <MapDetails
            key={onNext ? "discovery" : band.dbId ?? band.id}
            item={band}
            links={hub.value?.links}
            onNext={onNext}
            onClose={onClose}
            title="乐队介绍"
            contactHint="仅供演出邀约及商务合作"
            action={band.dbId != null && (
              <button
                type="button"
                onClick={() => follows.toggle(band)}
                disabled={follows.pending.has(band.dbId)}
                aria-busy={follows.pending.has(band.dbId)}
                aria-pressed={following}
                aria-label={`${following ? "取消关注" : "关注"}「${title}」`}
                className={`cat-press mb-1 inline-flex h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors disabled:opacity-60 ${
                  following
                    ? 'border-[#ffb400]/60 bg-[#ffb400] text-black'
                    : 'border-white/25 bg-black/35 text-white hover:border-[#ffb400]/70 hover:text-[#ffd470]'
                }`}
              >
                <BandFollowIcon key={band.dbId} size={16} selected={following} pending={follows.pending.has(band.dbId)} />
                <BandFollowCaption selected={following} count={band.cheerCount} />
              </button>
            )}
            works={!embedded && band.dbId != null && (
              <Suspense fallback={<p role="status" className="text-sm text-gray-400">正在加载作品…</p>}>
                <BandWorks bandId={band.dbId} state={hub} />
              </Suspense>
            )} />
        )}
      </AnimatePresence>
      {follows.failed && (
        <div role="alert" className="pointer-events-none fixed bottom-10 left-6 right-6 z-[90] mx-auto max-w-xs rounded-lg bg-zinc-900 p-3 text-center text-sm text-white [overflow-wrap:anywhere]">
          暂时无法更新「{follows.failed.name_zh || follows.failed.name}」，请稍后重试
        </div>
      )}
    </>
  );
}
