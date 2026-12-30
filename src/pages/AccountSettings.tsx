import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { changeSession, useSession } from "../hooks/useSession";

export default function AccountSettings() {
  const { appToken, user, retry } = useSession();
  const [busy, wait] = useState(false),
    [note, set] = useState(""),
    [closing, ask] = useState(false);
  if (!appToken) return <Navigate to="/login?next=/account" replace />;
  const field = "mt-2 w-full rounded-xl border border-white/15 bg-white/5 p-3";
  const setup = !user?.username;
  async function request(path: string, body?: object) {
    const response = await fetch("/api/" + path, {
      method: body ? "POST" : "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + appToken,
      },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) {
      const message = String(data.error ?? "");
      if(message.includes("incorrect")) throw Error("当前密码不正确");
      if(message.includes("already in use")) throw Error("这个登录用户名已被使用");
      if(message.includes("Nickname")) throw Error("用户名只能使用 2–24 个字母、汉字、数字、下划线或短横线");
      throw Error(message || "操作失败，请重试");
    }
    return data;
  }
  return (
    <main className="mx-auto max-w-lg space-y-6 px-5 pt-24 pb-16 text-white">
      <h1 className="text-2xl font-bold">账号与登录</h1>
      {user && (
        <>
          <Link
            className="block text-orange-200"
            to={"/community/profile/" + user.id}
          >
            {user.displayName} · 个人主页 ↗
          </Link>
          <div className="flex items-center justify-between">
            手机号
            {user.hasPhoneIdentity ? (
              "已绑定"
            ) : user.phoneEnabled ? (
              <Link
                className="text-orange-200"
                to="/login?mode=bind&next=/account"
              >
                绑定手机
              </Link>
            ) : (
              "未绑定"
            )}
          </div>
          <form
            className="space-y-4 border-y border-white/10 py-5"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget,
                values = new FormData(form);
              const password = String(values.get("password"));
              if (password !== values.get("repeat")) {
                set("两次输入的密码不一致");
                return;
              }
              wait(true);
              set("");
              try {
                if (setup)
                  await request("auth/credentials", {
                    username: values.get("username"),
                    password,
                  });
                else
                  await request("auth/password/change", {
                    currentPassword: values.get("current"),
                    newPassword: password,
                  });
                form.reset();
                set("密码已保存，其他设备需要重新登录");
                retry();
              } catch (e) {
                set((e as Error).message);
              } finally {
                wait(false);
              }
            }}
          >
            <h2 className="font-semibold">
              {setup ? "设置登录密码" : "修改密码 · " + user.username}
            </h2>
            {setup ? (
              <label className="block">
                登录用户名
                <input
                  autoComplete="username"
                  className={field}
                  name="username"
                  required
                  placeholder="2–24 个字母、汉字、数字、下划线或短横线"
                />
              </label>
            ) : (
              <label className="block">
                当前密码
                <input
                  autoComplete="current-password"
                  className={field}
                  name="current"
                  type="password"
                  required
                />
              </label>
            )}
            <label className="block">
              新密码
              <input
                autoComplete="new-password"
                className={field}
                name="password"
                type="password"
                placeholder="至少 8 个字符"
                minLength={8}
                required
              />
            </label>
            <label className="block">
              确认新密码
              <input
                autoComplete="new-password"
                className={field}
                name="repeat"
                type="password"
                required
              />
            </label>
            <button
              disabled={busy}
              className="rounded-full bg-orange-400 px-5 py-2 text-black"
            >
              保存密码
            </button>
          </form>
          {note && (
            <p role="status" className="text-sm text-orange-200">
              {note}
            </p>
          )}
          <details onToggle={(e) => ask(e.currentTarget.open)}>
            <summary className="cursor-pointer text-sm text-red-300">
              注销账号
            </summary>
            {closing && (
              <form
                className="mt-4 space-y-3 text-sm leading-6"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!confirm("永久注销当前账号？此操作无法撤销。")) return;
                  wait(true);
                  try {
                    await request("account");
                    changeSession();
                  } catch (e) {
                    set((e as Error).message);
                  } finally {
                    wait(false);
                  }
                }}
              >
                <p>
                  请先在
                  <Link to="/label-workspace" className="text-orange-200">
                    身份管理
                  </Link>
                  确认组织有人接手。个人资料、收藏、关注和草稿将移除，个人内容将下架。以机构署名发布的内容会保留。
                </p>
                <label className="block">
                  输入“确认注销”继续
                  <input
                    className={field}
                    required
                    pattern="确认注销"
                    autoComplete="off"
                  />
                </label>
                <button disabled={busy} className="text-red-300">
                  永久注销账号
                </button>
              </form>
            )}
          </details>
        </>
      )}
    </main>
  );
}
