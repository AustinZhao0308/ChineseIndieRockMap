import {useLocation} from "react-router-dom";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

type SessionUser = {
  id?: number;
  isPlatformAdmin?: boolean;
  personalAdmin?: boolean;
  phoneEnabled?: boolean;
  hasPhoneIdentity?: boolean;
  canWriteArticle?: boolean;
  role?: "admin" | "label" | "artist";
  username?: string;
  displayName?: string;
  avatarUrl?: string | null;
  logoUrl?: string;
  accountId?: number;
};
type Session = {
  adminToken: string | null;
  appToken: string | null;
  user: SessionUser | null;
  failed: boolean;
  retry: () => void;
};

const SessionContext = createContext<Session | null>(null);
const events = ["storage", "authchange", "catbeeruserchange"];

function subscribe(listener: () => void) {
  events.forEach(event => window.addEventListener(event, listener));
  return () => events.forEach(event => window.removeEventListener(event, listener));
}

export function changeSession(key?: "adminToken" | "catbeerUserToken", token?: string) {
  if(localStorage.getItem("catbeerUserToken")!==token){
    for(const key of Object.keys(sessionStorage)) if(key.startsWith("cb-compose:"))sessionStorage.removeItem(key);
  }
  for (const name of ["adminToken", "catbeerUserToken"]) {
    const old=localStorage.getItem(name);
    if(old && old!==token) void fetch('/api/session/logout',{method:'POST',headers:{Authorization:'Bearer '+old},keepalive:true}).catch(()=>{});
    if (name === key && token) localStorage.setItem(name, token);
    else localStorage.removeItem(name);
  }
  window.dispatchEvent(new Event("authchange"));
  window.dispatchEvent(new Event("catbeeruserchange"));
}

export function SessionProvider({ children, verify }: { children: ReactNode; verify: boolean }) {
  const staff = useSyncExternalStore(subscribe, () => localStorage.getItem("adminToken"));
  const appToken = useSyncExternalStore(subscribe, () => localStorage.getItem("catbeerUserToken"));
  const path=useLocation().pathname;
  const adminToken = !appToken || /^\/admin(?:\/|$)/i.test(path) ? staff : null;
  const key = adminToken ? "adminToken" : "catbeerUserToken";
  const token = adminToken || appToken;
  const [result, setResult] = useState<{ token: string; user: SessionUser | null } | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!token || !verify) {
      setResult(null);
      return;
    }
    let pending: AbortController | undefined;
    const refresh = async () => {
      if (pending) return;
      const controller = new AbortController();
      pending = controller;
      const timeout = window.setTimeout(() => controller.abort(), 15000);
      const current = () => pending === controller && localStorage.getItem(key) === token;
      try {
        const response = await fetch(adminToken ? "/api/me" : "/api/account/me", {
          signal: controller.signal, headers: { Authorization: `Bearer ${token}` }
        });
        if (!current()) return;
        if (response.status === 401 || response.status === 403) {
          localStorage.removeItem(key);
          window.dispatchEvent(new Event(adminToken ? "authchange" : "catbeeruserchange"));
          return;
        }
        if (!response.ok) throw new Error("Session check unavailable");
        const { user } = await response.json();
        if (!user) throw new Error("No user");
        if (current()) setResult({ token, user });
      } catch {
        // Keep the last verified account on transient failures, never across token changes.
        if (current()) setResult(old => old?.token === token ? old : { token, user: null });
      } finally {
        window.clearTimeout(timeout);
        pending = undefined;
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      pending?.abort();
      pending = undefined;
    };
  }, [token, adminToken, key, revision, verify]);

  const active = result?.token === token ? result : null;
  const retry = () => { setResult(null); setRevision(value => value + 1); };
  return <SessionContext.Provider value={{ adminToken, appToken, user: active?.user ?? null, failed: !!active && !active.user, retry }}>
    {children}
  </SessionContext.Provider>;
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("SessionProvider missing");
  return session;
}

export function SessionStatus() {
  const { failed, retry } = useSession();
  return <div className="pt-28 text-center text-sm text-white/70" role="status">
    {failed ? <>暂时无法验证账号。<button type="button" className="underline" onClick={retry}>重试</button></> : "正在验证账号…"}
  </div>;
}
