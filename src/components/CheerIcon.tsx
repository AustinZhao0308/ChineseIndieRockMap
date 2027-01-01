import { Beer, Heart } from "lucide-react";
import { useEffect, useRef } from "react";

// Never raise a toast on mount, on user hydration, or on failed requests.
export function CheerIcon({ selected, pending, embedded, size }: {
  selected: boolean; pending: boolean; embedded: boolean; size: number;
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
      { transform: embedded ? "scale(1.22)" : "translateY(-2px) rotate(-17deg) scale(1.17)", offset: .4 },
      { transform: "none" }
    ], { duration: 310, easing: "ease-out" });
    return () => effect.cancel();
  }, [pending, selected, embedded]);
  const Icon = embedded ? Heart : Beer;
  return <Icon ref={icon} aria-hidden size={size} fill={selected ? "currentColor" : "none"} />;
}
