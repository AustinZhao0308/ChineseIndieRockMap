import { useState, useEffect } from "react";
import { adminFetch } from "../lib/adminFetch";
import { changeSession } from "../hooks/useSession";
type Device = {
  id: number;
  client: string;
  created: number;
  seen: number;
  current: number;
};
export default function AdminSessions({ token }: { token: string }) {
  const [rows, setRows] = useState<Device[]>([]);
  const [error, setError] = useState("");
  const [version, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin/sessions", {
      headers: { Authorization: "Bearer " + token },
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!controller.signal.aborted) setRows(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("无法读取登录记录");
      });
    return () => controller.abort();
  }, [token, version]);
  async function revoke(id: number | "all") {
    if (
      !confirm(
        id === "all"
          ? "退出这个管理员账号的所有登录，包括当前设备？"
          : "退出这次登录？",
      )
    )
      return;
    setError("");
    try {
      const r = await adminFetch("/api/admin/sessions/revoke", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id }),
      });
      if (!r.ok) {
        setError((await r.json()).error);
        return;
      }
      if (id === "all" || rows.some((row) => row.current && row.id === id)) {
        if (localStorage.getItem("adminToken") === token) changeSession();
      } else refresh((n) => n + 1);
    } catch {
      setError("操作失败，请重试");
    }
  }
  return (
    <section className="p-5">
      <div className="flex justify-between gap-3">
        <h2 className="font-semibold">我的登录设备</h2>
        <button className="text-orange-300" onClick={() => revoke("all")}>
          全部退出
        </button>
      </div>
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {rows.map((row) => (
        <div
          key={row.id}
          className="py-5 flex items-center justify-between border-b border-white/10"
        >
          <div>
            {row.client === "legacy" ? "旧版登录" : row.client}
            {row.current ? " · 当前设备" : ""}
            <div className="text-sm text-white/60">
              登录于 {new Date(row.created).toLocaleString()}
              <br />
              最近活跃 {new Date(row.seen).toLocaleString()}
            </div>
          </div>
          <button onClick={() => revoke(row.id)}>退出</button>
        </div>
      ))}
    </section>
  );
}
