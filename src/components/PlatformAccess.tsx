import { useState } from "react";
import { Link } from "react-router-dom";
import { useSession } from "../hooks/useSession";

export function PlatformAccess({ link = false }: { link?: boolean }) {
  const { appToken, retry, user } = useSession();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const input =
    "w-full rounded-lg bg-black/30 p-3 border border-white/10 focus:border-orange-300";
  return (
    <form
      className="grid gap-3 text-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!appToken || busy) return;
        const form = e.currentTarget;
        const fields = new FormData(form);
        setBusy(true);
        setMessage("");
        try {
          const res = await fetch("/api/account/platform", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + appToken,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              action: link ? "link" : "enter",
              username: fields.get("username"),
              password: fields.get("password"),
            }),
          });
          const data = await res.json().catch(() => null);
          if (!res.ok)
            throw Error(
              data?.error ||
                (res.status === 429
                  ? "尝试过多，请稍后再试"
                  : "验证失败，请刷新后重试"),
            );
          if (localStorage.getItem("catbeerUserToken") !== appToken) return;
          form.reset();
          if (link) {
            retry();
            return;
          }
          if (data?.token) {
            localStorage.setItem("adminToken", data.token);
            window.dispatchEvent(new Event("authchange"));
          }
        } catch (e) {
          setMessage((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {link ? (
        <>
          <p className="text-stone-400">
            将原管理员身份关联至 {user?.displayName} · #{user?.id}
            。关联后可从个人账号进入后台。
          </p>
          <input
            autoComplete="username"
            required
            className={input}
            name="username"
            placeholder="原管理员用户名"
          />
        </>
      ) : (
        <p className="text-stone-400">
          {user?.displayName} · 请验证
          {user?.personalAdmin ? "个人账号" : "原管理员"}密码后继续
        </p>
      )}
      <input
        autoComplete="current-password"
        required
        type="password"
        className={input}
        name="password"
        placeholder={user?.personalAdmin ? "个人账号密码" : "管理员密码"}
      />
      {message && (
        <p role="alert" className="text-orange-200">
          {message}
        </p>
      )}
      <button
        disabled={busy}
        className="rounded-lg bg-orange-300 py-3 font-semibold text-stone-950 disabled:opacity-50"
      >
        {busy ? "正在验证…" : link ? "确认关联" : "进入管理后台"}
      </button>
      {!link && (
        <Link to="/" className="text-center text-stone-400">
          返回网站
        </Link>
      )}
    </form>
  );
}
