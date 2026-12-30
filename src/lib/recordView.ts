export function recordView(event?: "article") {
  const token = localStorage.getItem("catbeerUserToken");
  if (!crypto.randomUUID) return;
  const key = "catbeerVisitor";
  const today = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  const existing = localStorage.getItem(key);
  const device = existing?.startsWith(today)
    ? existing.slice(10)
    : crypto.randomUUID();
  if (!token && existing !== today + device)
    localStorage.setItem(key, today + device);
  void fetch("/api/metrics/view", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify({ source: "web", device, event }),
  }).catch(() => {});
}
