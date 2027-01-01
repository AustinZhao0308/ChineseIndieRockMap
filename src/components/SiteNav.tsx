import { Avatar, AvatarEditor } from "./AccountAvatar";
import * as navImages from "../lib/navImages";
import "./BrowseMotion.css";
import { useSelectionMarker } from "../hooks/useSelectionMarker";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu, X, SquarePen, ChevronDown, Camera, BadgeCheck, LayoutDashboard, LogOut, Smartphone, ChevronRight, ShoppingBag } from "lucide-react";

import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { changeSession, useSession } from "../hooks/useSession";

const baseNavItems = [
  { to: "/", label: "地图", match: (path: string) => path === "/" || path.startsWith("/bands/") },
  { to: "/genres", label: "风格探索", match: (path: string) => path === "/genres" || path.startsWith("/genres/") },
  { to: "/events", label: "演出档案", match: (path: string) => path.startsWith("/events") || path.startsWith("/labels") },
  { to: "/community", label: "社区", match: (path: string) => path.startsWith("/community") },
  { to: "/players", label: "专辑播放器", match: (path: string) => path.startsWith("/players") }
];

export default function SiteNav() {
  const { pathname } = useLocation();
  const marker = useSelectionMarker();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useBodyScrollLock(isMenuOpen);
  const { user, adminToken, appToken, failed, retry } = useSession();
  const isAdmin = adminToken && user?.role === "admin";
  const isLabel = adminToken && user?.role === "label";
  const canWrite = appToken && user?.canWriteArticle;
  const canManage = isAdmin || user?.isPlatformAdmin;
  const signedIn = !!(adminToken || appToken);
  const personal = !!(appToken && user?.id);
  const displayName = user?.displayName || user?.username || "";
  const [editingAvatar, setEditingAvatar] = useState(false);
  const close = () => setIsMenuOpen(false);
  const accountActive = /^\/(admin|label-workspace|community\/profile)(\/|$)/.test(pathname);
  const row = "flex w-full items-center gap-3 rounded-lg px-3 py-3 text-start text-sm text-white/75 hover:bg-white/[.06] hover:text-white aria-[current=page]:bg-orange-300/10 aria-[current=page]:text-orange-200";
  const account = (
    <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-[#302821] text-sm font-semibold text-orange-200 ring-1 ring-white/15">
      <Avatar name={displayName} url={user?.avatarUrl || user?.logoUrl} />
    </span>
  );
  useEffect(() => {
    setIsMenuOpen(false);
  }, [pathname, appToken, adminToken]);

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
    const resized = () => { setIsMenuOpen(false); };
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

  return (
    <nav aria-label="主导航" onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setIsMenuOpen(false);
    }} className="fixed left-0 right-0 top-0 z-50 pointer-events-none">
      {personal && editingAvatar && <AvatarEditor key={user.id} name={displayName} close={()=>setEditingAvatar(false)} />}
      {isMenuOpen && <div aria-hidden="true" onClick={() => setIsMenuOpen(false)}
        className="pointer-events-auto fixed inset-0 touch-none bg-black/40 lg:bg-transparent" />}
      {pathname.startsWith("/bands/") || pathname.startsWith("/genres") ? <div className="absolute inset-x-0 top-0 h-[calc(3.2rem+env(safe-area-inset-top))] md:h-[3.65rem] bg-[#100d0b]" /> : <div className="absolute inset-x-0 top-0 h-[calc(5.3rem+env(safe-area-inset-top))] bg-[linear-gradient(180deg,rgba(10,5,2,0.94)_0%,rgba(10,5,2,0.6)_50%,rgba(10,5,2,0)_100%)]" />}
      <div className="pointer-events-auto relative flex h-[calc(3.2rem+env(safe-area-inset-top))] items-end justify-between border-b border-white/[0.045] px-4 pb-2 backdrop-blur-[18px] sm:px-7 md:h-[3.65rem] md:items-center md:gap-4 md:px-12 md:pb-0 lg:px-6 xl:px-14">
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
            <span className="flex min-w-0 md:translate-y-[3px] flex-col items-start gap-0.5 md:flex-row md:items-end md:gap-3">
              <img
                srcSet={navImages.title} src="/brand/indie-rock-map-title-white.png"
                alt="Indie Rock Map"
                width={2150} height={370} className="h-[17px] w-auto shrink-0 object-contain md:h-7"
              />
              <img
                srcSet={navImages.records} src="/brand/catbeer-records-orange.png"
                alt="By Catbeer Records"
                width={2150} height={245} className="block h-2 w-auto shrink-0 md:translate-y-[2px] object-contain md:h-3 md:shrink-0 xl:h-3.5"
              />
            </span>
          </span>
        </Link>

        <div className="flex shrink-0 items-center gap-2 lg:gap-3 xl:gap-5">
          <div className="hidden items-center gap-3 lg:flex xl:gap-5">
            {baseNavItems.map(item => (
              <Link key={item.to} to={item.to} onClick={close}
                aria-current={item.match(pathname) ? "page" : undefined}
                className="relative whitespace-nowrap py-2 text-[13px] font-semibold text-white/55 transition-colors hover:text-white aria-[current=page]:text-white">
                {item.label}
                {item.match(pathname) && <span aria-hidden ref={marker} className="cat-nav-marker" />}
              </Link>
            ))}
            {retryAccount}
            {!signedIn && <Link onClick={close} className="py-2 text-sm text-white" to="/login">登录</Link>}
          </div>
          {canWrite && (
            <Link to="/studio" onClick={close} aria-current={pathname.startsWith("/studio") ? "page" : undefined}
              className="hidden h-9 items-center gap-1.5 lg:flex rounded-full bg-[#ef883f] px-3 text-[13px] font-semibold text-[#201208] hover:bg-orange-300 aria-[current=page]:ring-2 aria-[current=page]:ring-orange-300/40 md:px-4">
              <SquarePen size={15} aria-hidden />创作
            </Link>
          )}
          <button ref={toggle} type="button" aria-controls="site-menu" aria-expanded={isMenuOpen}
            onClick={() => setIsMenuOpen(open => !open)}
            className={`cat-press flex h-9 min-w-9 items-center justify-center gap-2 text-white/85 hover:text-white lg:border-l lg:border-white/10 lg:pl-4 ${user ? "" : "lg:hidden"}`}>
            <span className="lg:hidden">
              <span className="sr-only">{isMenuOpen ? "关闭导航菜单" : "打开导航菜单"}</span>
              {isMenuOpen ? <X size={21} /> : <Menu size={22} />}
            </span>
            {user && <span className={`hidden items-center gap-2 lg:flex ${accountActive ? "text-orange-200" : ""}`}>
              {account}
              <span className="sr-only">账户菜单</span>
              <span className="hidden max-w-28 truncate text-sm font-medium min-[1150px]:block">{displayName}</span>
              <ChevronDown size={14} className={`cat-menu-arrow ${isMenuOpen ? "rotate-180" : ""}`} />
            </span>}
          </button>
        </div>
        {isMenuOpen && (
          <div id="site-menu" className="absolute inset-x-0 top-full max-h-[calc(100dvh-4rem-env(safe-area-inset-top))] overflow-y-auto overscroll-contain rounded-b-2xl border border-white/10 bg-[#171411] p-2.5 text-white shadow-2xl lg:left-auto lg:right-6 lg:mt-2 lg:w-60 lg:rounded-2xl xl:right-14">
            <div className="lg:hidden">
              {retryAccount}
              {baseNavItems.map(item => (
                <Link key={item.to} to={item.to} onClick={close}
                  aria-current={item.match(pathname) ? "page" : undefined}
                  className={row+" justify-between font-medium"}>
                  {item.label}
                  {item.match(pathname) && <span className="size-1.5 rounded-full bg-[#ef883f]" />}
                </Link>
              ))}
              {!signedIn && <Link className={row} to="/login" onClick={close}>登录</Link>}
            </div>
            {user && (
              <div className="mt-2 border-t border-white/10 pt-2 lg:mt-0 lg:border-0 lg:pt-0">
                {personal ? (
                  <Link className={row} to={"/community/profile/"+user.id} onClick={close}>
                    {account}
                    <span className="min-w-0 flex-1"><strong className="block truncate text-white">{displayName}</strong>
                      <span className="text-xs text-white/55">个人主页</span>
                    </span>
                    <ChevronRight size={16} />
                  </Link>
                ) : <div className={row}>{account}<span className="truncate">{displayName}</span></div>}
                {canWrite && (
                  <Link className={row+" lg:hidden"} to="/studio" onClick={close}
                    aria-current={pathname.startsWith("/studio") ? "page" : undefined}>
                    <SquarePen size={17} aria-hidden />创作
                  </Link>
                )}
                {personal && <>
                  <Link className={row} onClick={close} to="/shop" aria-current={pathname.startsWith("/shop") ? "page" : undefined}>
                    <ShoppingBag size={17} />猫啤商店
                  </Link>
                  <button className={row} onClick={() => {close(); setEditingAvatar(true)}}><Camera size={17} />编辑头像</button>
                  <Link className={row} onClick={close} to="/account"><Smartphone size={17} />账号与登录</Link>
                </>}
                {(personal || isLabel) &&
                  <Link className={row} onClick={close} to="/label-workspace" aria-current={pathname === "/label-workspace" ? "page" : undefined}>
                    <BadgeCheck size={17} />{isLabel ? "厂牌工作台" : "身份认领与管理"}
                  </Link>}
                {canManage &&
                  <Link className={row} onClick={close} to="/admin" aria-current={pathname.startsWith("/admin") ? "page" : undefined}>
                    <LayoutDashboard size={17} />管理后台
                  </Link>}
                <div className="mt-2 border-t border-white/10 pt-2">
                  <button type="button" onClick={handleLogout} className={row}><LogOut size={17} />退出登录</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </nav>
  );
}
