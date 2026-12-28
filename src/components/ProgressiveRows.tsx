import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const batchSize = 40;
// Match useRouteScroll: a deep browser Back needs the previous rows in
// the first render. Retain just a count per public history entry.
const rowCounts = new Map<string, number>();
function rememberCount(key: string, limit: number) {
  rowCounts.set(key, limit);
  if (rowCounts.size > 80) rowCounts.delete(rowCounts.keys().next().value!);
}

// Filter and validate against the full collection. Only mount rows being
// browsed. A filter key resets the window, without remounting the search box.
export default function ProgressiveRows<T>({ items, children, restoreKey, english = false }: {
  items: T[];
  children: (rows: T[], more: ReactNode) => ReactNode;
  restoreKey?: string;
  english?: boolean;
}) {
  // A standalone album player leaves this document. Keep the two numbers
  // on the history entry in case the browser evicts the entire page.
  const [restored] = useState<{ key: string; limit: number; y: number } | undefined>(() =>
    restoreKey && !rowCounts.has(restoreKey) && history.state?.catalog?.key === restoreKey ? history.state.catalog : undefined
  );
  const [page, setPage] = useState<{ key?: string; limit: number } | undefined>(restored);
  const limit = page && page.key === restoreKey ? page.limit : (restoreKey ? rowCounts.get(restoreKey) : undefined) ?? batchSize;
  useLayoutEffect(() => {
    if (!restored) return;
    rememberCount(restored.key, restored.limit);
    window.scrollTo(0, restored.y);
  }, [restored]);

  useEffect(() => {
    if (!restoreKey) return;
    const save = () => {
      try {
        const catalog = { key: restoreKey, limit, y: window.scrollY };
        history.replaceState({ ...history.state, catalog }, "");
      } catch { /* An inactive document may no longer update history. */ }
    };
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, [restoreKey, limit]);

  const append = useCallback(() => {
    const nextLimit = limit + batchSize;
    if (restoreKey) rememberCount(restoreKey, nextLimit);
    setPage({ key: restoreKey, limit: nextLimit });
  }, [restoreKey, limit]);
  const next = useRef<HTMLButtonElement>(null);
  const more = limit < items.length;

  useEffect(() => {
    const button = next.current;
    if (!button || !more || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) append();
    }, { rootMargin: "240px 0px" });
    observer.observe(button);
    return () => observer.disconnect();
  }, [more, append]);

  return children(items.slice(0, limit), more ? (
    <button type="button" ref={next} onClick={append}
      className="min-h-11 w-full py-2 text-center text-sm text-orange-200 hover:underline">
      {english ? "Show more" : "显示更多"} · {limit}/{items.length}
    </button>
  ) : null);
}
