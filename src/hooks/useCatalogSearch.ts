import { useLayoutEffect, useRef, type InputHTMLAttributes } from "react";
import { useNavigationType, useSearchParams } from "react-router-dom";

export function normalizeSearch(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function useCatalogSearch() {
  const [params, setParams] = useSearchParams();
  const navigation = useNavigationType();
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const query = params.get("q") ?? "";

  // The router may still be rendering an older query while the next
  // character arrives. Keep the caret and IME buffer in the native input.
  useLayoutEffect(() => {
    if (navigation !== "REPLACE" && input.current) input.current.value = query;
  }, [navigation, query]);

  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(window.location.search);
    const previous = next.toString();
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (next.toString() !== previous) setParams(next, { replace: true, preventScrollReset: true });
  }

  function clear(filters: string[] = []) {
    if (input.current) input.current.value = "";
    update(Object.fromEntries(["q", ...filters].map(key => [key, ""])));
  }

  const handlers: InputHTMLAttributes<HTMLInputElement> = {
    defaultValue: query,
    onCompositionStart() { composing.current = true; },
    onCompositionEnd(event) {
      composing.current = false;
      update({ q: event.currentTarget.value });
    },
    onChange(event) {
      if (!composing.current) update({ q: event.currentTarget.value });
    },
  };

  return { params, query, input, handlers, clear, update };
}
