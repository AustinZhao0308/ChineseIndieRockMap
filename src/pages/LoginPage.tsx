import { RecoverPassword } from "../components/PasswordRecovery";
import PhoneForm from "./PhoneForm";
import { changeSession, useSession } from "../hooks/useSession";
import { FormEvent, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, KeyRound } from "lucide-react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";

type LoginResponse = {
  token?: string;
  error?: string;
};

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [mode, setMode] = useState<"login" | "register">(searchParams.get("mode") === "register" ? "register" : "login");
  const redirect = searchParams.get("next") || "/";
  const next = /^\/(?![\\/])/.test(redirect) ? redirect : "/";
  // The legacy entry remains available for administrators and shared accounts.
  const workspace = searchParams.get("mode")==="legacy";
  // The previous entry already contains the province and selected public
  // item. Return to it without issuing a like on the listener's behalf.
  const fromMap = location.state?.fromMap === true && /^\/(?:\?|$)/.test(next) && window.history.state?.idx > 0;
  const {appToken,adminToken,user}=useSession();
  const [available,setAvailable]=useState(false);
  const [phone,setPhone]=useState(false);
  const binding=!workspace && !!appToken && searchParams.get("mode")==="bind";
  useEffect(()=>{
    if(workspace||appToken||adminToken)return;
    const c=new AbortController();
    fetch("/api/auth/phone/status",{signal:c.signal}).then(r=>r.json()).then(v=>setAvailable(v.enabled===true)).catch(()=>{});
    return ()=>c.abort();
  },[workspace,appToken,adminToken]);
  const showPhone=!workspace && !appToken && !adminToken && available;
  const register = !workspace && mode === "register";
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const requestLogin = async (path: string, signal: AbortSignal) => {
    const response = await fetch(path, {
      method: "POST", signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: username.trim(), password })
    });
    return { response, data: await response.json().catch(() => ({})) as LoginResponse };
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    // Older admin accounts can still use the map endpoint with a password only.
    if ((!workspace && !username.trim()) || !password || (workspace && !password.trim())) {
      setError(workspace ? "请输入密码。" : "请输入用户名和密码。");
      return;
    }
    if (register) {
      if (!/^[\p{L}\p{N}_-]{2,24}$/u.test(username.trim().toLocaleLowerCase("zh-CN"))) {
        setError("用户名需为 2–24 个字符，可用文字、数字、下划线或连字符。");
        return;
      }
      if (password.length < 8) {
        setError("密码至少需要 8 位。");
        return;
      }
    }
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
      const app = workspace ? null : await requestLogin(register ? "/api/auth/password/register" : "/api/auth/password/login", controller.signal);
      if (!isCurrent()) return;
      if (app?.response.ok && app.data.token) {
        changeSession("catbeerUserToken", app.data.token);
      } else if (register && app) {
        setError(app.response.status === 409 || (app.response.status === 400 && app.data.error === "This nickname is already in use.") ? "用户名已被使用，请换一个。" :
          app.response.status === 429 ? "尝试次数过多，请稍后再试。" :
          app.response.status >= 500 ? "注册服务暂时不可用，请稍后再试。" :
          "注册失败，请检查用户名和密码后重试。");
        return;
      } else {
        // The website may be configured with only map accounts.
        const map = await requestLogin("/api/login", controller.signal);
        if (!isCurrent()) return;
        if (!map.response.ok || !map.data.token) {
          const statuses = [app?.response.status ?? 0, map.response.status];
          setError(statuses.includes(429) ? "尝试次数过多，请稍后再试。" :
            statuses.some(status => status >= 500) ? "登录服务暂时不可用，请稍后再试。" : "用户名或密码不正确，请重试。");
          return;
        }
        changeSession("adminToken", map.data.token);
      }
      if (fromMap) navigate(-1);
      else navigate(next, { replace: true });
    } catch {
      if (!controller.signal.aborted) setError("网络连接失败，请稍后再试。");
    } finally {
      window.clearTimeout(timeout);
      pending.current = null;
      if (!controller.signal.aborted) setIsSubmitting(false);
    }
  };

  const reset = new URLSearchParams(location.hash.slice(1)).get("reset");
  if(reset) return <RecoverPassword key={reset} code={reset}/>;
  return (
    <div className="relative min-h-[100dvh] overflow-hidden bg-[#0a0502] pt-[calc(4.25rem+env(safe-area-inset-top))] font-sans text-white md:pt-20">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_10%,rgba(255,78,0,0.13),transparent_26%),linear-gradient(180deg,#100b08_0%,#070504_68%,#050403_100%)]" />
      <main className="relative z-10 mx-auto flex min-h-[calc(100dvh-5rem)] w-full max-w-[440px] flex-col justify-center px-5 pb-10 md:px-8">
        <button type="button" onClick={() => fromMap ? navigate(-1) : navigate("/")}
          className="mb-3 inline-flex min-h-11 w-fit items-center gap-2 text-sm text-white/65 transition-colors hover:text-white">
          <ArrowLeft size={15} /> 返回地图
        </button>

        <section className="rounded-xl border border-white/10 bg-[#0d0a08]/72 p-5 shadow-[0_32px_100px_rgba(0,0,0,0.46)] backdrop-blur-2xl">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-full bg-[#ff4e00] text-white shadow-[0_0_26px_rgba(255,78,0,0.35)]">
              <KeyRound size={20} />
            </div>
            <div>
              <h1 className="text-2xl font-serif">{binding?"绑定手机号":phone&&showPhone?"手机号登录":register ? "注册账号" : "登录"}</h1>
              <p className="mt-1 text-sm text-white/60">{workspace ? "请使用管理员或厂牌账号登录。" : register ? "注册后可在地图和猫啤 App 登录。" : "地图与猫啤 App 共用账号。"}</p>
            </div>
          </div>

          {showPhone && <button className="mt-5 text-orange-300 text-sm" disabled={isSubmitting} onClick={()=>{setPhone(!phone);setMode("login");setError("")}}>{phone?"使用账号密码":"使用手机号登录"}</button>}
          {binding && !user?.phoneEnabled ? <p className="mt-5">当前暂不可绑定手机号。</p> : binding && user?.hasPhoneIdentity ? <p className="mt-5">已绑定手机号</p> : binding || (phone&&showPhone) ?
            <PhoneForm key={appToken||"login"} binding={binding} done={()=>fromMap?navigate(-1):navigate(next,{replace:true})}/> : <>
          <form onSubmit={submit} className="mt-8">
            <label className="block">
              <span className="text-xs text-white/65">用户名</span>
              <input
                value={username}
                disabled={isSubmitting}
                onChange={event => { setUsername(event.target.value); setError(""); }}
                autoCapitalize="none"
                autoComplete="username"
                placeholder={register ? "输入 2–24 个字符" : "输入用户名"}
                className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-black/45 px-4 text-white outline-none transition-colors placeholder:text-white/45 focus:border-[#ff4e00]/70"
              />
            </label>
            <label className="mt-4 block">
              <span className="text-xs text-white/65">密码</span>
              <input
                type="password"
                value={password}
                disabled={isSubmitting}
                onChange={event => { setPassword(event.target.value); setError(""); }}
                autoComplete={register ? "new-password" : "current-password"}
                placeholder={register ? "至少 8 位密码" : "输入密码"}
                className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-black/45 px-4 text-white outline-none transition-colors placeholder:text-white/45 focus:border-[#ff4e00]/70"
              />
            </label>
            {error && <p role="alert" className="mt-4 text-sm text-red-300">{error}</p>}
            <button type="submit" disabled={isSubmitting} className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-white text-sm font-semibold text-black transition-colors hover:bg-white/88 disabled:cursor-not-allowed disabled:opacity-60">
              {isSubmitting ? (register ? "注册中..." : "登录中...") : (register ? "注册并登录" : "登录")}
              <ArrowRight size={16} />
            </button>
          </form>
          {!workspace && (
            <button
              type="button" disabled={isSubmitting}
              onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}
              className="mt-5 w-full text-center text-sm text-white/55 transition-colors hover:text-white"
            >
              {mode === "login" ? "还没有账号？注册一个" : "已有账号？去登录"}
            </button>
          )}
          {!register && <div className="mt-4 text-center">
            <Link aria-disabled={isSubmitting} onClick={event => { if (isSubmitting) event.preventDefault(); }} to={workspace ? "/login?next="+encodeURIComponent(next) : "/login?mode=legacy&next="+encodeURIComponent(next==="/" ? "/admin" : next)} className="inline-block py-2 text-sm text-white/60 hover:underline">
              {workspace ? "个人账号登录" : "原管理员和厂牌账号登录"}
            </Link>
          </div>}
          </>}
        </section>
      </main>
    </div>
  );
}
