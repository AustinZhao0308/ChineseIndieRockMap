import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { BandFollowButton } from "./BandFollowIcon";
import { Check } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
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
  const [notice, setNotice] = useState<{name: string; following: boolean} | null>(null);
  const [failed, setFailed] = useState<Band | null>(null);

  useEffect(() => {
    const active = requests.current;
    setPending(current => current.size ? new Set<number>() : current);
    setFailed(null);
    setNotice(null);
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

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 1800);
    return () => window.clearTimeout(timer);
  }, [notice]);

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
    setNotice(null);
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
      if (current()) {
        onUpdated?.(band.id, { viewerHasCheered: following, cheerCount: fans });
        setFailed(null);
        setNotice({ name: band.name_zh || band.name, following });
      }
    } catch {
      if (current()) { setNotice(null); setFailed(band); }
    } finally {
      window.clearTimeout(timeout);
      if (requests.current.get(id) === controller) {
        requests.current.delete(id);
        setPending(new Set(requests.current.keys()));
      }
    }
  }, [appToken, onUpdated, onRequireSignIn]);

  return { pending, toggle, failed, notice };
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
  const reduce = useReducedMotion();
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
              <BandFollowButton key={band.dbId} title={title} selected={following}
                pending={follows.pending.has(band.dbId)} count={band.cheerCount}
                embedded={embedded} toggle={() => follows.toggle(band)} />
            )}
            works={!embedded && band.dbId != null && (
              <Suspense fallback={<p role="status" className="text-sm text-gray-400">正在加载作品…</p>}>
                <BandWorks bandId={band.dbId} state={hub} />
              </Suspense>
            )} />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {follows.notice && (
          <motion.div role="status" initial={{ opacity: 0, y: reduce ? 0 : 6 }} animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }} transition={{ duration: 0.16 }}
            className="pointer-events-none fixed inset-x-0 bottom-[max(5rem,env(safe-area-inset-bottom))] z-[90] mx-auto flex w-fit max-w-[85vw] items-center gap-2 rounded-full border border-white/15 bg-stone-900/95 px-4 py-2.5 text-sm text-white shadow-xl">
            <Check aria-hidden size={16} className="shrink-0 text-amber-300" />
            <span className="shrink-0">{follows.notice.following ? "已关注" : "已取消关注"}</span>
            <span className="truncate text-stone-300">{follows.notice.name}</span>
          </motion.div>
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
