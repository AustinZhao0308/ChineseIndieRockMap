import { useLayoutEffect, useRef } from "react";

// The selected link owns the real marker, including before data arrives or
// after a resize. Only animate the gap between two mounted sibling controls.
export function useSelectionMarker() {
  const marker = useRef<HTMLSpanElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const line = marker.current;
    const from = previous.current;
    previous.current = line?.parentElement ?? null;
    if (!line || !from?.isConnected || from === line.parentElement || !line.animate ||
        matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const a = from.getBoundingClientRect(), b = line.getBoundingClientRect();
    if (!a.width || !b.width) return;
    const dx = a.left + a.width / 2 - b.left - b.width / 2;
    const ratio = Math.min(a.width, parseFloat(getComputedStyle(line).maxWidth) || a.width) / b.width;
    line.animate([{ transform: `translateX(${dx}px) scaleX(${ratio})` }, { transform: "none" }],
      { duration: 220, easing: "cubic-bezier(.22,1,.36,1)" });
  });
  return marker;
}
