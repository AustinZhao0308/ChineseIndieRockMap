import { Beer } from "lucide-react";
import { useEffect, useRef } from "react";

// Never animate on mount, on user hydration, or on failed requests.
function BandFollowIcon({ selected, pending, size }: {
  selected: boolean; pending: boolean; size: number;
}) {
  const icon = useRef<SVGSVGElement>(null);
  const adding = useRef(false);
  useEffect(() => {
    if (pending) {
      if (!selected) adding.current = true;
      return;
    }
    const confirmed = adding.current && selected;
    adding.current = false;
    if (!confirmed || !icon.current?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const effect = icon.current.animate([
      { transform: "none" },
      { transform: "translateY(-1px) scale(1.22)", offset: .4 },
      { transform: "none" }
    ], { duration: 310, easing: "ease-out" });
    return () => effect.cancel();
  }, [pending, selected]);
  return <Beer ref={icon} aria-hidden size={size} strokeWidth={2} />;
}

export function BandFollowButton({ selected, pending, embedded, title, count, toggle, disabled }: {
  selected: boolean; pending: boolean; embedded: boolean; title: string; count?: number;
  toggle: () => void; disabled?: boolean;
}) {
  const action = selected ? "取消关注" : "关注";
  return (
    <button
      type="button"
      disabled={disabled || pending}
      aria-busy={pending}
      aria-pressed={selected}
      aria-label={action + "「" + title + "」"}
      aria-description={count == null ? undefined : count + " 人关注"}
      title={action + (count == null ? "" : " · " + count + " 人关注")}
      onClick={event => { event.stopPropagation(); toggle(); }}
      className="cat-press inline-grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[#ffd470]"
    >
      <span className={`inline-grid place-items-center rounded-full border transition-colors ${embedded ? "h-8 w-16 text-[13px] font-semibold" : "h-9 min-w-9 grid-flow-col items-center gap-1 px-2.5 text-xs font-semibold tabular-nums"} ${
        selected ? "border-amber-300 bg-amber-300 text-stone-950" :
          "border-white/25 bg-black/50 text-white hover:border-amber-300 hover:text-amber-200"
      }`}>
        {embedded ? (selected ? "已关注" : "关注") :
          <>
            <BandFollowIcon size={17} selected={selected} pending={pending} />
            {count != null && <span>{count}</span>}
          </>}
      </span>
    </button>
  );
}
