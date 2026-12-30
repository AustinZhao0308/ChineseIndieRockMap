import { Avatar, AvatarEditor } from "./AccountAvatar";
import * as navImages from "../lib/navImages";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu, X } from "lucide-react";

import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { changeSession, useSession } from "../hooks/useSession";

const baseNavItems = [
  { to: "/", label: "地图", match: (path: string) => path === "/" },
  { to: "/genres", label: "风格探索", match: (path: string) => path === "/genres" || path.startsWith("/genres/") },
  { to: "/events", label: "演出档案", match: (path: string) => path.startsWith("/events") || path.startsWith("/labels") },
  { to: "/community", label: "社区", match: (path: string) => path.startsWith("/community") },
  { to: "/players", label: "专辑播放器", match: (path: string) => path.startsWith("/players") }
];

export default function SiteNav() {
  const { pathname } = useLocation();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useBodyScrollLock(isMenuOpen);
  const { user, adminToken, appToken, failed, retry } = useSession();
  const isAdmin = adminToken && user?.role === "admin";
  const isLabel = adminToken && user?.role === "label";
  const navItems = isAdmin || user?.isPlatformAdmin
    ? [...baseNavItems, { to: "/admin", label: "管理后台", match: (path: string) => path === "/admin" || path.startsWith("/admin/") }]
    : isLabel
      ? [...baseNavItems, { to: "/label-workspace", label: "厂牌工作台", match: (path: string) => path === "/label-workspace" }]
      : adminToken || appToken
        ? baseNavItems
        : [...baseNavItems, { to: "/login", label: "登录", match: (path: string) => path.startsWith("/login") || path.startsWith("/user-login") }];

  const links = user?.canWriteArticle ? [...navItems,{to:"/studio",label:"创作",match:(path:string)=>path.startsWith("/studio")}] : navItems;
  useEffect(() => {
    setIsMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!isMenuOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setIsMenuOpen(false);
        toggle.current?.focus({ preventScroll: true });
      }
    };
    const desktop = matchMedia("(min-width: 64rem)");
    const resized = () => { if (desktop.matches) setIsMenuOpen(false); };
    desktop.addEventListener("change", resized);
    window.addEventListener("keydown", close, true);
    return () => {
      desktop.removeEventListener("change", resized);
      window.removeEventListener("keydown", close, true);
    };
  }, [isMenuOpen]);

  const handleLogout = () => {
    setIsMenuOpen(false);
    changeSession();
  };
  const retryAccount = failed && <button type="button" className="py-2 text-sm text-white/70" onClick={retry}>重试加载账号</button>;

  const bindPhone = appToken && user?.phoneEnabled && !user.hasPhoneIdentity ? <Link className="text-sm text-orange-300 whitespace-nowrap" onClick={()=>setIsMenuOpen(false)} to={"/login?mode=bind&next="+encodeURIComponent(pathname)}>绑定手机</Link> : null;
  const displayName = user?.displayName || user?.username || "";
  const [editingAvatar, setEditingAvatar] = useState(false);
  const editable = !!user && !!appToken && !adminToken;
  const editButton = (size: string) => <button type="button" title="编辑头像" aria-label="编辑头像" onClick={()=>{setIsMenuOpen(false); setEditingAvatar(true)}} className={size+" grid shrink-0 place-items-center rounded-full bg-orange-300/10 text-sm text-orange-200 ring-1 ring-white/15 hover:ring-orange-400"}>
    <Avatar name={displayName} url={user?.avatarUrl} />
  </button>;
  const avatarText = Array.from(displayName.trim())[0]?.toUpperCase() || "C";
  const avatar = (sizeClass: string) => user?.logoUrl ? (
    <img
      src={user.logoUrl}
      alt={`${displayName} logo`}
      className={`${sizeClass} shrink-0 rounded-full border border-white/10 bg-white object-contain p-0.5`}
      referrerPolicy="no-referrer"
    />
  ) : (
    <span className={`${sizeClass} shrink-0 grid place-items-center rounded-full border border-white/10 bg-white/[0.08] text-xs font-semibold text-white`}>
      {avatarText}
    </span>
  );

  return (
    <nav aria-label="主导航" onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setIsMenuOpen(false);
    }} className="fixed left-0 right-0 top-0 z-50 pointer-events-none">
      {editable && editingAvatar && <AvatarEditor key={user.id} name={displayName} close={()=>setEditingAvatar(false)} />}
      {isMenuOpen && <div aria-hidden="true" onClick={() => setIsMenuOpen(false)}
        className="pointer-events-auto fixed inset-0 touch-none bg-black/30 lg:hidden" />}
      {pathname.startsWith("/bands/") || pathname.startsWith("/genres") ? <div className="absolute inset-x-0 top-0 h-[calc(3.2rem+env(safe-area-inset-top))] md:h-[3.65rem] bg-[#100d0b]" /> : <div className="absolute inset-x-0 top-0 h-[calc(5.3rem+env(safe-area-inset-top))] bg-[linear-gradient(180deg,rgba(10,5,2,0.94)_0%,rgba(10,5,2,0.6)_50%,rgba(10,5,2,0)_100%)]" />}
      <div className="pointer-events-auto relative flex h-[calc(3.2rem+env(safe-area-inset-top))] items-end justify-between border-b border-white/[0.045] px-6 pb-2.5 backdrop-blur-[18px] sm:px-7 md:h-[3.65rem] md:items-center md:gap-4 md:px-12 md:pb-0 lg:px-14 xl:px-16">
        <Link
          to="/"
          className="group flex min-w-0 max-w-[calc(100vw-4.5rem)] items-center text-white transition-opacity hover:opacity-85"
          onClick={() => setIsMenuOpen(false)}
          aria-label="回到地图主页"
        >
          <span className="flex min-w-0 items-center gap-2.5 md:gap-3">
            <img
              srcSet={navImages.mark} src="/brand/indie-rock-map-mark-orange.png"
              alt=""
              width={1400} height={1239} className="h-9 w-auto shrink-0 object-contain md:h-12"
            />
            <span className="flex min-w-0 translate-y-[3px] items-end gap-2 md:gap-3">
              <img
                srcSet={navImages.title} src="/brand/indie-rock-map-title-white.png"
                alt="Indie Rock Map"
                width={2150} height={370} className="h-5 w-auto shrink-0 object-contain md:h-7"
              />
              <img
                srcSet={navImages.records} src="/brand/catbeer-records-orange.png"
                alt="By Catbeer Records"
                width={2150} height={245} className="hidden min-[365px]:block h-2.5 w-auto shrink-0 translate-y-[2px] object-contain md:h-3 md:min-w-0 md:shrink xl:h-3.5"
              />
            </span>
          </span>
        </Link>

        <div className="hidden shrink-0 items-center gap-3 lg:flex xl:gap-5">
          {links.map(item => {
            const active = item.match(pathname);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? "page" : undefined}
                className={`relative whitespace-nowrap py-2 text-[12px] font-medium transition-colors md:font-mono md:text-[13px] md:font-semibold md:uppercase ${
                  active ? "text-white" : "text-white/42 hover:text-white/82"
                }`}
              >
                {item.label}
                <span className={`absolute inset-x-0 -bottom-[0.62rem] mx-auto h-px max-w-9 bg-[#ff6a2b] shadow-[0_0_14px_rgba(255,78,0,0.8)] transition-opacity ${active ? "opacity-100" : "opacity-0"}`} />
              </Link>
            );
          })}
          {retryAccount}
          {user && (
            <div className="ml-1 flex shrink-0 items-center gap-2 border-l border-white/[0.08] pl-3">
              {bindPhone}
              {editable && editButton("size-8")}
              <Link to={isAdmin && !user.id ? "/admin" : isLabel ? "/label-workspace" : "/community/profile/"+user.id} className="flex items-center gap-2 text-white/76 transition-colors hover:text-white">
                {!editable && avatar("h-7 w-7")}
                <span title={displayName} className="max-w-28 truncate text-sm font-medium">{displayName}</span>
              </Link>
              <button type="button" onClick={handleLogout} className="whitespace-nowrap text-xs text-white/38 transition-colors hover:text-white/72">
                退出
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          className="mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/[0.09] bg-black/28 text-white/78 shadow-[0_0_24px_rgba(255,78,0,0.1)] transition-colors hover:bg-white/[0.08] hover:text-white lg:hidden"
          onClick={() => setIsMenuOpen(open => !open)}
          aria-label={isMenuOpen ? "关闭导航菜单" : "打开导航菜单"}
          ref={toggle}
          aria-controls="mobile-navigation"
          aria-expanded={isMenuOpen}
        >
          {isMenuOpen ? <X size={16} /> : <Menu size={16} />}
        </button>
      </div>

      <div
        id="mobile-navigation"
        inert={!isMenuOpen}
        className={`pointer-events-auto absolute inset-x-0 top-[calc(3.2rem+env(safe-area-inset-top))] border-b border-white/[0.06] bg-[#0a0502]/88 px-5 backdrop-blur-2xl max-h-[calc(100dvh-4rem-env(safe-area-inset-top))] md:max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain transition-[opacity,translate,visibility] duration-150 md:top-[3.65rem] lg:hidden ${
          isMenuOpen ? "visible translate-y-0 opacity-100" : "invisible -translate-y-2 opacity-0"
        }`}
      >
        <div className="space-y-1 py-4">
          {retryAccount}
          {user && (
            <div className="mb-2 flex items-center gap-3 border-b border-white/[0.055] pb-4 text-white">
              {editable ? editButton("size-10") : avatar("h-8 w-8")}
              {editable || (isAdmin && user.id)?<Link to={"/community/profile/"+user.id}>{displayName} ›</Link>:<span>{displayName}</span>}{bindPhone}
            </div>
          )}
          {links.map(item => {
            const active = item.match(pathname);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? "page" : undefined}
                onClick={() => setIsMenuOpen(false)}
                className={`flex items-center justify-between border-b border-white/[0.055] py-4 text-base transition-colors ${
                  active ? "text-white" : "text-white/52"
                }`}
              >
                <span>{item.label}</span>
                <span className={`h-1.5 w-1.5 rounded-full bg-[#ff4e00] shadow-[0_0_16px_rgba(255,78,0,0.75)] transition-opacity ${active ? "opacity-100" : "opacity-0"}`} />
              </Link>
            );
          })}
          {user && (
            <button
              type="button"
              onClick={handleLogout}
              className="flex w-full items-center justify-between border-b border-white/[0.055] py-4 text-base text-white/52 transition-colors hover:text-white"
            >
              <span>退出登录</span>
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}
