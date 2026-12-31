import { useCallback, useEffect, useState } from "react";

type Result<T> = {
  url: string; token?: string | null; searchBody?: string; value?: T; error?: string;
  refreshing?: boolean; refreshError?: string;
};

export type Resource<T> = ReturnType<typeof useResource<T>>;

// Results are scoped to the exact URL and session. A slow, previous request
// must never fill the new page, even during the render before cleanup.
export function useResource<T>(url: string | null, token?: string | null, searchBody?: string) {
  const [result, setResult] = useState<Result<T> | null>(null);
  const [revision, setRevision] = useState(0);
  // Keep keyed rows mounted during a background refresh of this exact resource.
  const refresh = useCallback(() => {
    setResult(old => old && old.url === url && old.token === token && old.searchBody === searchBody && old.value !== undefined
      ? { ...old, refreshing: true, refreshError: undefined } : null);
    setRevision(value => value + 1);
  }, [url, token, searchBody]);
  useEffect(() => {
    if (!url) { setResult(null); return; }
    setResult(old => old && old.url === url && old.token === token && old.searchBody === searchBody ? old : null);
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    let disposed = false;
    function fail(path: string, error: string, transient: boolean) {
      if (disposed) return;
      setResult(old => transient && old?.refreshing && old.url === path && old.token === token && old.searchBody === searchBody
        ? { ...old, refreshing: false, refreshError: error }
        : { url: path, token, searchBody, error });
    }
    async function read(path: string) {
      try {
        const headers = new Headers();
        if (token) headers.set("Authorization", `Bearer ${token}`);
        // Private read-only searches must not place redemption codes in URL logs.
        if (searchBody) headers.set("Content-Type", "application/json");
        const response = await fetch(path, { signal, headers, method: searchBody ? "POST" : "GET", body: searchBody });
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          fail(path, body?.error || (response.status === 404 ? "内容不存在或尚未公开。" : "暂时无法加载，请稍后重试。"),
            response.status >= 500 || response.status === 408 || response.status === 429);
          return;
        }
        const value = await response.json();
        if (value == null) throw new Error("No data");
        if (!disposed) setResult({ url: path, token, searchBody, value });
      } catch {
        fail(path, signal.aborted ? "加载超时，请重试。" : "加载失败，请检查网络后重试。", true);
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void read(url);
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [url, token, revision, searchBody]);
  const active = result && result.url === url && result.token === token && result.searchBody === searchBody ? result : null;
  return {
    value: active?.value, error: active?.error, loading: !!url && !active,
    refresh, refreshing: !!active?.refreshing, refreshError: active?.refreshError,
    retry: () => { setResult(null); setRevision(value => value + 1); }
  };
}
