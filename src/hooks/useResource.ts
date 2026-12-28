import { useEffect, useState } from "react";

type Result<T> = { url: string; token?: string | null; value?: T; error?: string };

export type Resource<T> = ReturnType<typeof useResource<T>>;

// Results are scoped to the exact URL and session. A slow, previous request
// must never fill the new page, even during the render before cleanup.
export function useResource<T>(url: string | null, token?: string | null) {
  const [result, setResult] = useState<Result<T> | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!url) { setResult(null); return; }
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    let disposed = false;
    async function read(path: string) {
      try {
        const response = await fetch(path, { signal, headers: token ? { Authorization: `Bearer ${token}` } : undefined });
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          if (!disposed) setResult({ url: path, token, error: body?.error || (response.status === 404 ? "内容不存在或尚未公开。" : "暂时无法加载，请稍后重试。") });
          return;
        }
        const value = await response.json();
        if (value == null) throw new Error("No data");
        if (!disposed) setResult({ url: path, token, value });
      } catch {
        if (!disposed) setResult({ url: path, token, error: signal.aborted ? "加载超时，请重试。" : "加载失败，请检查网络后重试。" });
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
  }, [url, token, revision]);
  const active = result && result.url === url && result.token === token ? result : null;
  return {
    value: active?.value, error: active?.error, loading: !!url && !active,
    retry: () => { setResult(null); setRevision(value => value + 1); }
  };
}
