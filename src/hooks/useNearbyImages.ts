import { useCallback, useRef } from "react";

// A native lazy image can be requested several screens ahead.
// Keep the full-size uploads outside the request queue until a row is close.
export function useNearbyImages(inPanel = false) {
  const observer = useRef<IntersectionObserver | null>(null);
  return useCallback((image: HTMLImageElement | null) => {
    if (!image) return;
    if (typeof IntersectionObserver !== "function") {
      image.src = image.dataset.photo!;
      return;
    }
    observer.current ??= new IntersectionObserver((entries, instance) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || !entry.target.isConnected) continue;
        const target = entry.target as HTMLImageElement;
        target.src = target.dataset.photo!;
        instance.unobserve(target);
      }
    }, {
      root: inPanel ? image.closest("[data-sheet-scroll]") : null,
      rootMargin: inPanel ? "280px 0px" : "120px 0px",
    });
    const instance = observer.current;
    instance.observe(image);
    return () => instance.unobserve(image);
  }, [inPanel]);
}
