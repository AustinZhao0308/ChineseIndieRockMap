export class CapRequestError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

// A transport error can mean a committed redemption whose response was lost.
export async function capRequest<T>(token: string, path: string, data: object): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch("/api/caps/" + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(data), signal: controller.signal,
    });
    const result = await response.json();
    if (!response.ok) throw new CapRequestError(result?.error || "操作失败，请重试", response.status);
    return result;
  } catch (error) {
    if (error instanceof CapRequestError) throw error;
    throw new CapRequestError("暂时连不上商店，请检查网络后重试");
  } finally {
    window.clearTimeout(timer);
  }
}
