import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { adminFetch } from "../lib/adminFetch";

const btn =
  "rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10 disabled:opacity-40";
const input =
  "w-full rounded-lg border border-white/15 bg-black/30 p-3 text-sm";
export function ResetLink({
  token,
  id,
  name,
  disabled,
}: {
  token: string;
  id: number;
  name: string;
  disabled: boolean;
}) {
  const [link, setLink] = useState<{ url: string; expires: number }>(),
    [manualCopy, setManualCopy] = useState(false),
    [message, say] = useState(""),
    [busy, setBusy] = useState(false);
  function expire() {
    setLink(undefined);
    setManualCopy(false);
    say("链接已过期，请重新生成。");
  }
  useEffect(() => {
    if (!link) return;
    const timer = window.setTimeout(expire, Math.max(0, link.expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [link]);

  async function change(action: "issue" | "cancel") {
    if (busy || disabled) return;
    if (
      action === "issue" &&
      !confirm(
        "确认已核实 " +
          name +
          " #" +
          id +
          " 的身份？新链接将替代旧链接，仅可私发给本人。",
      )
    )
      return;
    setBusy(true);
    setManualCopy(false);
    say("");
    try {
      const r = await adminFetch("/api/admin/password-reset", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action, userId: id }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || "操作失败");
      setLink(result.code ? {
        url: location.origin + "/login#reset=" + result.code,
        expires: result.expires,
      } : undefined);
      say(
        result.code
          ? "15 分钟内有效，仅限一次。修改成功后所有设备需重新登录。"
          : "已撤销链接",
      );
    } catch (e) {
      say((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!link && (
        <p className="w-full text-xs leading-5 text-stone-400">
          核实身份后，将一次性链接私发给本人，由本人在 15 分钟内设置新密码。
        </p>
      )}
      <button type="button" disabled={busy || disabled} className={btn} onClick={() => change("issue")}>
        {busy ? "处理中…" : link ? "重新生成" : "生成密码重置链接"}
      </button>
      {link && (
        <>
          <button
            type="button"
            disabled={busy || disabled}
            className={btn + " text-orange-200"}
            onClick={async () => {
              if (Date.now() >= link.expires) return expire();
              try {
                await navigator.clipboard.writeText(link.url);
                setManualCopy(false);
                say("已复制，请仅私发给本人。");
              } catch {
                setManualCopy(true);
                say("请选中链接手动复制");
              }
            }}
          >
            复制重置链接
          </button>
          <span className="text-xs tabular-nums text-orange-200">
            {new Date(link.expires).toLocaleTimeString("zh-CN", { hour12: false })} 失效
          </span>
          {manualCopy && (
            <input
              aria-label="一次性重置链接"
              readOnly
              className={input}
              value={link.url}
              onFocus={(e) => e.currentTarget.select()}
            />
          )}
        </>
      )}
      <button
        type="button"
        disabled={busy || disabled}
        className="text-xs text-stone-400 hover:text-white"
        onClick={() => change("cancel")}
      >
        撤销重置链接
      </button>
      <span role="status" className="text-xs text-stone-400">
        {message}
      </span>
    </div>
  );
}
export function RecoverPassword({ code }: { code: string }) {
  const [done, finish] = useState(false),
    [busy, setBusy] = useState(false),
    [message, say] = useState("");
  return (
    <main className="min-h-dvh bg-[#0a0502] px-5 pt-32 text-white">
      <section className="mx-auto max-w-sm space-y-5 rounded-xl border border-white/10 bg-[#181513] p-6">
        <h1 className="text-xl font-semibold">
          {done ? "密码已更新" : "设置新密码"}
        </h1>
        {done ? (
          <p>请使用新密码重新登录。</p>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const password = data.get("password");
              if (password !== data.get("repeat"))
                return say("两次输入的密码不一致");
              setBusy(true);
              say("");
              try {
                const r = await fetch("/api/auth/password/reset", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ code, password }),
                });
                const result = await r.json();
                if (result.ok) finish(true);
                else say(result.error || "无法重置密码");
              } catch {
                say("暂时无法重置，请重试");
              } finally {
                setBusy(false);
              }
            }}
          >
            <input
              className={input}
              name="password"
              type="password"
              autoComplete="new-password"
              placeholder="新密码，至少 8 个字符"
              required
              minLength={8}
            />
            <input
              className={input}
              name="repeat"
              type="password"
              autoComplete="new-password"
              placeholder="再次输入新密码"
              required
            />
            {message && (
              <p role="alert" className="text-orange-200">
                {message}
              </p>
            )}
            <button className={btn + " bg-orange-700"} disabled={busy}>
              确认修改并退出所有设备
            </button>
          </form>
        )}
        <Link
          replace
          className="inline-block text-sm text-stone-400"
          to="/login"
        >
          返回登录
        </Link>
      </section>
    </main>
  );
}
