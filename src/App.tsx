import { Component, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Routes, Route, Outlet, matchPath, useLocation } from "react-router-dom";
import { useRouteScroll } from "./hooks/useRouteScroll";
import SiteNav from "./components/SiteNav";
import { SessionProvider, SessionStatus, useSession } from "./hooks/useSession";

// These pages start data requests on mount. Reveal the route as soon as its
// module arrives, without holding the loading fallback through another delay.
function loadPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  let cached: ComponentType<P> | undefined;
  return function Page(props: P) {
    const [View, setView] = useState(() => cached);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (View) return;
      let active = true;
      load().then(module => {
        cached = module.default;
        if (active) setView(() => module.default);
      }, () => { if (active) setFailed(true); });
      return () => { active = false; };
    }, [View]);
    if (failed) throw new Error("Page module unavailable");
    return View ? <View {...props} /> : <div className="route-loading" role="status">正在加载…</div>;
  };
}

const MapPage = loadPage(() => import("./pages/MapPage"));
const AdminPage = loadPage(() => import("./pages/AdminPage"));
const EventPage = loadPage(() => import("./pages/EventPage"));
const EventsArchivePage = loadPage(() => import("./pages/EventsArchivePage"));
const LabelArchivePage = loadPage(() => import("./pages/LabelArchivePage"));
const LoginPage = loadPage(() => import("./pages/LoginPage"));
const UserLoginPage = loadPage(() => import("./pages/UserLoginPage"));
const ContentEditorPage = loadPage(() => import("./pages/ContentEditorPage"));
const ContentPreviewPage = loadPage(() => import("./pages/ContentPreviewPage"));
const AlbumPlayersPage = loadPage(() => import("./pages/AlbumPlayersPage"));
const MapSubmissionPage = loadPage(() => import("./pages/MapSubmissionPage"));
const BandLandingPage = loadPage(() => import("./pages/MusicPages").then(module => ({ default: module.BandLandingPage })));
const ReleaseLandingPage = loadPage(() => import("./pages/MusicPages").then(module => ({ default: module.ReleaseLandingPage })));

class RouteBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <div role="alert" className="pt-28 text-center">页面加载失败。<button className="underline" onClick={() => window.location.reload()}>重新加载</button></div>
      : this.props.children;
  }
}

export default function App() {
  return <BrowserRouter><Shell /></BrowserRouter>;
}

function Shell() {
  useRouteScroll();
  const location = useLocation();
  const isEmbedded = new URLSearchParams(location.search).get("embed") === "ios";
  const isReleaseShare = matchPath("/releases/:slug", location.pathname)
    || matchPath("/admin/music/preview/:slug", location.pathname);

  return (
    <SessionProvider verify={!isEmbedded || location.pathname.startsWith("/admin") || location.pathname === "/label-workspace"}>
      {!isEmbedded && !isReleaseShare && <SiteNav />}
      <RouteBoundary key={location.pathname}>
        <AppRoutes />
      </RouteBoundary>
    </SessionProvider>
  );
}

function AppRoutes() {
  const { adminToken } = useSession();
  const { search } = useLocation();
  return (
    <Routes>
      <Route path="/" element={<MapPage />} />
      <Route path="/events" element={<EventsArchivePage />} />
      <Route path="/events/:slug" element={<EventPage />} />
      <Route path="/bands/:slug" element={<BandLandingPage />} />
      <Route path="/releases/:slug" element={<ReleaseLandingPage />} />
      <Route path="/admin/music" element={<Navigate to="/admin?tab=releases" replace />} />
      <Route path="/players" element={<AlbumPlayersPage />} />
      <Route path="/labels/:username" element={<LabelArchivePage />} />
      <Route path="/login" element={<LoginPage key={search} />} />
      <Route path="/user-login" element={<UserLoginPage />} />
      <Route path="/admin" element={<AdminPage key={adminToken} />} />
      <Route path="/label-workspace" element={<AdminPage key={adminToken} labelWorkspace />} />
      <Route path="/submit" element={<MapSubmissionPage key="registration" />} />
      <Route path="/corrections" element={<MapSubmissionPage key="correction" isCorrection />} />
      <Route path="/admin/map-submissions" element={<Navigate to="/admin?tab=review" replace />} />
      <Route path="/admin/posts" element={<Navigate to="/admin?tab=posts" replace />} />
      <Route element={<RequireAdmin />}>
        <Route path="/admin/music/preview/:slug" element={<ReleaseLandingPage preview />} />
        <Route path="/admin/posts/new" element={<ContentEditorPage key={search} />} />
        <Route path="/admin/posts/:id/edit" element={<ContentEditorPage />} />
        <Route path="/admin/posts/:id/preview" element={<ContentPreviewPage />} />
      </Route>
      <Route path="*" element={
        <main className="grid min-h-dvh place-content-center gap-4 px-6 text-center">
          <h1 className="text-2xl font-semibold">找不到这个页面</h1>
          <Link className="py-3 text-orange-300 underline" to={new URLSearchParams(search).get("embed") === "ios" ? "/" + search : "/"}>返回地图</Link>
        </main>
      } />
    </Routes>
  );
}

function RequireAdmin() {
  const location = useLocation();
  const { adminToken, user } = useSession();
  if (!adminToken) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (!user) return <SessionStatus />;
  return user.role === "admin" ? <Outlet key={adminToken} /> : <Navigate to="/" replace />;
}
