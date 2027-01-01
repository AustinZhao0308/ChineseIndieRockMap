import { Check, Plus } from "lucide-react";
import { useEffect, useRef } from "react";

// Reserve the larger of the two states, even when the next follower adds a digit.
export function BandFollowCaption({ selected, count = 0 }: { selected: boolean; count?: number }) {
  const digits = String(selected ? count : count + 1).length;
  return <>
    <span className="min-w-[3em] whitespace-nowrap text-center">{selected ? "已关注" : "关注"}</span>
    <span className="text-center tabular-nums opacity-75" style={{ minWidth: `${digits}ch` }}>{count}</span>
  </>;
}

// Never animate on mount, on user hydration, or on failed requests.
export function BandFollowIcon({ selected, pending, size }: {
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
  const Icon = selected ? Check : Plus;
  return <Icon ref={icon} aria-hidden size={size} strokeWidth={2.4} />;
}
