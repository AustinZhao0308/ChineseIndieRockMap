import {recordView} from "./lib/recordView";
import ArtworkViewer from "./components/ArtworkViewer";
import {PlatformAccess} from "./components/PlatformAccess";
import { useEffect, Component, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Routes, Route, Outlet, matchPath, useLocation, useParams } from "react-router-dom";
import { useRouteScroll } from "./hooks/useRouteScroll";
import { loadPage } from "./components/loadPage";
import { useMapRequests } from "./hooks/useMapRequests";
import { useResource } from "./hooks/useResource";
import type { BandRow } from "./genres/explore";
import type { ArchiveEvent, LabelSummary } from "./lib/eventArchive";
import type { EventDetail } from "./pages/EventPage";
import SiteNav from "./components/SiteNav";
import { SessionProvider, SessionStatus, useSession } from "./hooks/useSession";

const IdentityPanel = loadPage(async()=>({default:(await import("./pages/Claims")).Claims}));
const AccountSettings = loadPage(() => import("./pages/AccountSettings"));
const Shop = loadPage(() => import("./pages/Shop"));
const Community = loadPage(() => import("./pages/Community"));
const Workspace = loadPage(() => import("./pages/CommunityWorkspace"));
const GenresPage = loadPage(() => import("./pages/GenresPage"));
const MapPage = loadPage(() => import("./pages/MapPage"));
const AdminPage = loadPage(() => import("./pages/AdminPage"));
const EventPage = loadPage(() => import("./pages/EventPage"));
const EventsArchivePage = loadPage(() => import("./pages/EventsArchivePage"));
const LabelArchivePage = loadPage(() => import("./pages/LabelArchivePage"));
const LoginPage = loadPage(() => import("./pages/LoginPage"));
const ContentEditorPage = loadPage(() => import("./pages/ContentEditorPage"));
const ContentPreviewPage = loadPage(() => import("./pages/ContentPreviewPage"));
const AlbumPlayersPage = loadPage(() => import("./pages/AlbumPlayersPage"));
const MapSubmissionPage = loadPage(() => import("./pages/MapSubmissionPage"));
const BandLandingPage = loadPage(() => import("./pages/MusicPages").then(module => ({ default: module.BandLandingPage })));
const ReleaseLandingPage = loadPage(() => import("./pages/MusicPages").then(module => ({ default: module.ReleaseLandingPage })));

class RouteBoundary extends Component<{ children: ReactNode; path: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidUpdate(prev: { path: string }, state: { failed: boolean }) {
    if (state.failed && prev.path !== this.props.path) this.setState({ failed: false });
  }
  render() {
    return this.state.failed
      ? <div role="alert" className="pt-28 text-center">页面加载失败。<button className="underline" onClick={() => window.location.reload()}>重新加载</button></div>
      : this.props.children;
  }
}

// Keep tab bars mounted across sibling routes only. A different profile,
// thread or search still starts with fresh component state.
function routeScope(path: string) {
  if (matchPath("/genres/:genre?", path)) return "/genres";
  if (/^\/community(?:\/(?:latest|following|articles|topics))?\/?$/.test(path)) return "/community";
  const profile = path.match(/^\/community\/(?:profile|originals|replies|authored|shares)\/(\d+)\/?$/);
  return profile ? "/community/profile/" + profile[1] : path;
}

export default function App() {
  return <BrowserRouter><Shell /></BrowserRouter>;
}

function usePageView(path:string, skip:boolean) {
  useEffect(()=>{
    if(skip||/^\/(admin|label-workspace|login)/.test(path)||(localStorage.getItem('adminToken')&&!localStorage.getItem('catbeerUserToken')))return;
    const timer=setTimeout(()=>{
      recordView();
    },250);
    return ()=>clearTimeout(timer);
  },[path,skip]);
}
function Shell() {
  useRouteScroll();
  const location = useLocation();
  const isEmbedded = new URLSearchParams(location.search).get("embed") === "ios";
  usePageView(location.pathname,isEmbedded);
  const isReleaseShare = matchPath("/releases/:slug", location.pathname)
    || matchPath("/admin/music/preview/:slug", location.pathname);

  return (
    <SessionProvider verify={!isEmbedded || location.pathname.startsWith("/admin") || location.pathname === "/label-workspace"}>
      {!isEmbedded && !isReleaseShare && <SiteNav />}
      <ArtworkViewer/>
      <RouteBoundary key={routeScope(location.pathname)} path={location.pathname}>
        <AppRoutes />
      </RouteBoundary>
    </SessionProvider>
  );
}

// These route components start IO alongside the corresponding code split.
// useResource owns cancellation, retries and account isolation as before.
function MapRoute() {
  const { search } = useLocation();
  const requests = useMapRequests(new URLSearchParams(search).get("embed") === "ios");
  return <MapPage requests={requests} />;
}

function GenresRoute() {
  const resource = useResource<BandRow[]>("/api/genres/bands");
  return <GenresPage resource={resource}/>;
}

function EventRoute() {
  const { slug } = useParams();
  const { appToken } = useSession();
  const resource = useResource<EventDetail>(`/api/featured_events/${encodeURIComponent(slug || "")}`, appToken);
  return <EventPage resource={resource} />;
}

function EventsRoute() {
  const resource = useResource<{ events: ArchiveEvent[] }>("/api/events/archive");
  return <EventsArchivePage resource={resource} />;
}

function LabelRoute() {
  const { username } = useParams();
  const resource = useResource<{ label: LabelSummary; events: ArchiveEvent[] }>(
    `/api/labels/${encodeURIComponent(username || "")}/archive`
  );
  return <LabelArchivePage resource={resource} />;
}

function AppRoutes() {
  const { adminToken, appToken, user } = useSession();
  const { search, pathname } = useLocation();
  if(appToken && pathname==="/label-workspace") return <main className="max-w-3xl mx-auto px-5 pt-28 pb-16"><IdentityPanel key={appToken} token={appToken}/></main>;
  if (appToken && !adminToken && /^\/admin(?:\/|$)/i.test(pathname)) {
    if(!user)return <SessionStatus/>;
    if(user.isPlatformAdmin)return <main className="mx-auto max-w-sm px-5 pt-32"><h1 className="mb-5 text-2xl font-bold">管理后台</h1><PlatformAccess key={appToken}/></main>;
    return <main className="mx-auto max-w-sm px-5 pt-32"><h1 className="text-xl">当前账号没有后台权限</h1>
      <Link className="block py-4 text-orange-200" to="/label-workspace">身份认领与管理</Link>
      </main>;
  }
  return (
    <Routes>
      <Route path="/" element={<MapRoute />} />
      <Route path="/account" element={<AccountSettings />} />
      <Route path="/shop/:section?" element={<Shop key={appToken} />} />
      <Route path="/community/:mode?/:value?" element={<Community key={appToken} />} />
      <Route path="/studio" element={<Workspace />} />
      <Route path="/studio/new" element={<Workspace><ContentEditorPage studio /></Workspace>} />
      <Route path="/studio/:id/edit" element={<Workspace><ContentEditorPage studio /></Workspace>} />
      <Route path="/studio/:id/preview" element={<Workspace><ContentPreviewPage studio /></Workspace>} />
      <Route path="/genres/:genre?" element={<GenresRoute />} />
      <Route path="/events" element={<EventsRoute />} />
      <Route path="/events/:slug" element={<EventRoute />} />
      <Route path="/bands/:slug" element={<BandLandingPage />} />
      <Route path="/releases/:slug" element={<ReleaseLandingPage />} />
      <Route path="/admin/music" element={<Navigate to="/admin?tab=releases" replace />} />
      <Route path="/players" element={<AlbumPlayersPage />} />
      <Route path="/labels/:username" element={<LabelRoute />} />
      <Route path="/login" element={<LoginPage key={search} />} />
      <Route path="/user-login" element={<Navigate replace to={{ pathname: "/login", search }} />} />
      <Route path="/admin" element={<AdminPage key={adminToken} />} />
      <Route path="/label-workspace" element={<AdminPage key={adminToken} labelWorkspace />} />
      <Route path="/submit" element={<MapSubmissionPage key="registration" />} />
      <Route path="/corrections" element={<MapSubmissionPage key="correction" isCorrection />} />
      <Route path="/admin/map-submissions" element={<Navigate to="/admin?tab=review" replace />} />
      <Route path="/admin/posts" element={<Navigate to="/admin?tab=posts" replace />} />
      <Route element={<RequireAdmin />}>
        <Route path="/admin/community" element={<Navigate to="/admin?tab=community" replace />} />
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
