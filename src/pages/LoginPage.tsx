import { changeSession } from "../hooks/useSession";
import { FormEvent, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, KeyRound } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

type LoginResponse = {
  token?: string;
  error?: string;
};

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [mode, setMode] = useState<"login" | "register">(searchParams.get("mode") === "register" ? "register" : "login");
  const redirect = searchParams.get("next") || "/";
  const next = /^\/(?![\\/])/.test(redirect) ? redirect : "/";
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const requestLogin = async (path: string, signal: AbortSignal) => {
    const response = await fetch(path, {
      method: "POST", signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    return { response, data: await response.json().catch(() => ({})) as LoginResponse };
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const admin = localStorage.getItem("adminToken");
    const listener = localStorage.getItem("catbeerUserToken");
    const isCurrent = () => {
      if (controller.signal.aborted) return false;
      if (localStorage.getItem("adminToken") === admin && localStorage.getItem("catbeerUserToken") === listener) return true;
      setError("账号已在其他页面切换。请确认当前账号后重试。");
      return false;
    };
    const timeout = window.setTimeout(() => {
      controller.abort();
      setError("登录超时，请稍后重试。");
      setIsSubmitting(false);
    }, 20000);
    setError("");
    setIsSubmitting(true);

    try {
      const register = mode === "register";
      const app = await requestLogin(register ? "/api/auth/password/register" : "/api/auth/password/login", controller.signal);
      if (!isCurrent()) return;
      if (app.response.ok && app.data.token) {
        changeSession("catbeerUserToken", app.data.token);
      } else if (register) {
        setError(app.data.error || "注册失败，请稍后再试。");
        return;
      } else {
        // The website may be configured with only map accounts.
        const map = await requestLogin("/api/login", controller.signal);
        if (!isCurrent()) return;
        if (!map.response.ok || !map.data.token) {
          const statuses = [app.response.status, map.response.status];
          setError(statuses.includes(429) ? "尝试次数过多，请稍后再试。" :
            statuses.some(status => status >= 500) ? "登录服务暂时不可用，请稍后再试。" : "用户名或密码不正确，请重试。");
          return;
        }
        changeSession("adminToken", map.data.token);
      }
      navigate(next, { replace: true });
    } catch {
      if (!controller.signal.aborted) setError("网络连接失败，请稍后再试。");
    } finally {
      window.clearTimeout(timeout);
      pending.current = null;
      if (!controller.signal.aborted) setIsSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-[100dvh] overflow-hidden bg-[#0a0502] pt-[calc(4.25rem+env(safe-area-inset-top))] font-sans text-white md:pt-20">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_10%,rgba(255,78,0,0.13),transparent_26%),linear-gradient(180deg,#100b08_0%,#070504_68%,#050403_100%)]" />
      <main className="relative z-10 mx-auto flex min-h-[calc(100dvh-5rem)] w-full max-w-[440px] flex-col justify-center px-5 pb-10 md:px-8">
        <Link to="/" className="mb-5 inline-flex w-fit items-center gap-2 text-sm text-white/45 transition-colors hover:text-white">
          <ArrowLeft size={15} />
          返回地图
        </Link>

        <section className="rounded-xl border border-white/10 bg-[#0d0a08]/72 p-5 shadow-[0_32px_100px_rgba(0,0,0,0.46)] backdrop-blur-2xl">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-full bg-[#ff4e00] text-white shadow-[0_0_26px_rgba(255,78,0,0.35)]">
              <KeyRound size={20} />
            </div>
            <div>
              <h1 className="text-2xl font-serif">{mode === "register" ? "注册账号" : "登录"}</h1>
              <p className="mt-1 text-sm text-white/45">{mode === "register" ? "一个昵称与密码，通行网页地图和 App" : "使用你的昵称和密码继续"}</p>
            </div>
          </div>

          <form onSubmit={submit} className="mt-8">
            <label className="block">
              <span className="text-xs uppercase text-white/40">Nickname</span>
              <input
                value={username}
                onChange={event => setUsername(event.target.value)}
                autoCapitalize="none"
                autoComplete="username"
                placeholder="输入昵称"
                className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-black/45 px-4 text-white outline-none transition-colors placeholder:text-white/24 focus:border-[#ff4e00]/70"
              />
            </label>
            <label className="mt-4 block">
              <span className="text-xs uppercase text-white/40">Password</span>
              <input
                type="password"
                value={password}
                onChange={event => setPassword(event.target.value)}
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                placeholder={mode === "register" ? "至少 8 位密码" : "输入密码"}
                className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-black/45 px-4 text-white outline-none transition-colors placeholder:text-white/24 focus:border-[#ff4e00]/70"
              />
            </label>
            {error && <p className="mt-4 text-sm text-red-300">{error}</p>}
            <button type="submit" disabled={isSubmitting} className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-white text-sm font-semibold text-black transition-colors hover:bg-white/88 disabled:cursor-not-allowed disabled:opacity-60">
              {isSubmitting ? (mode === "register" ? "注册中..." : "登录中...") : (mode === "register" ? "注册并登录" : "登录")}
              <ArrowRight size={16} />
            </button>
          </form>
          <button
            type="button" disabled={isSubmitting}
            onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}
            className="mt-5 w-full text-center text-sm text-white/55 transition-colors hover:text-white"
          >
            {mode === "login" ? "还没有账号？注册一个" : "已有账号？去登录"}
          </button>
        </section>
      </main>
    </div>
  );
}
