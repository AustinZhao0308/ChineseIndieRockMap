import React, { useEffect, useState } from "react";
import { BrowserRouter, Navigate, Routes, Route, Outlet, matchPath, useLocation } from "react-router-dom";
import MapPage from "./pages/MapPage";
import AdminPage from "./pages/AdminPage";
import EventPage from "./pages/EventPage";
import EventsArchivePage from "./pages/EventsArchivePage";
import LabelArchivePage from "./pages/LabelArchivePage";
import SiteNav from "./components/SiteNav";
import LoginPage from "./pages/LoginPage";
import UserLoginPage from "./pages/UserLoginPage";
import ContentEditorPage from "./pages/ContentEditorPage";
import ContentPreviewPage from "./pages/ContentPreviewPage";
import AlbumPlayersPage from "./pages/AlbumPlayersPage";
import { BandLandingPage, ReleaseLandingPage } from "./pages/MusicPages";
import MapSubmissionPage from "./pages/MapSubmissionPage";

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}

function AppRoutes() {
  const location = useLocation();
  const isEmbedded = new URLSearchParams(location.search).get("embed") === "ios";
  const isReleaseShare = matchPath("/releases/:slug", location.pathname)
    || matchPath("/admin/music/preview/:slug", location.pathname);

  return (
    <>
      {!isEmbedded && !isReleaseShare && <SiteNav />}
      <Routes>
        <Route path="/" element={<MapPage />} />
        <Route path="/events" element={<EventsArchivePage />} />
        <Route path="/events/:slug" element={<EventPage />} />
        <Route path="/bands/:slug" element={<BandLandingPage />} />
        <Route path="/releases/:slug" element={<ReleaseLandingPage />} />
        <Route path="/admin/music" element={<Navigate to="/admin?tab=releases" replace />} />
        <Route path="/players" element={<AlbumPlayersPage />} />
        <Route path="/labels/:username" element={<LabelArchivePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/user-login" element={<UserLoginPage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/label-workspace" element={<AdminPage labelWorkspace />} />
        <Route path="/submit" element={<MapSubmissionPage key="registration" />} />
        <Route path="/corrections" element={<MapSubmissionPage key="correction" isCorrection />} />
        <Route path="/admin/map-submissions" element={<Navigate to="/admin?tab=review" replace />} />
        <Route path="/admin/posts" element={<Navigate to="/admin?tab=posts" replace />} />
        <Route element={<RequireAdmin />}>
          <Route path="/admin/music/preview/:slug" element={<ReleaseLandingPage preview />} />
          <Route path="/admin/posts/new" element={<ContentEditorPage />} />
          <Route path="/admin/posts/:id/edit" element={<ContentEditorPage />} />
          <Route path="/admin/posts/:id/preview" element={<ContentPreviewPage />} />
        </Route>
      </Routes>
    </>
  );
}

function RequireAdmin() {
  const location = useLocation();
  const [token, setToken] = useState(() => localStorage.getItem("adminToken"));
  const [verifiedToken, setVerifiedToken] = useState<string | null>(null);
  const [deniedToken, setDeniedToken] = useState<string | null>(null);

  useEffect(() => {
    const syncToken = () => setToken(localStorage.getItem("adminToken"));
    window.addEventListener("authchange", syncToken);
    window.addEventListener("storage", syncToken);
    return () => {
      window.removeEventListener("authchange", syncToken);
      window.removeEventListener("storage", syncToken);
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    fetch("/api/me", {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error("Session verification failed");
      const { user } = await response.json();
      if (user?.role === "admin") setVerifiedToken(token);
      else setDeniedToken(token);
    }).catch(() => {
      if (!controller.signal.aborted) setDeniedToken(token);
    });
    return () => controller.abort();
  }, [token]);

  if (!token) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (deniedToken === token) return <Navigate to="/" replace />;
  if (verifiedToken !== token) return <p className="pt-28 text-center text-sm text-white/65" role="status">正在验证管理员权限…</p>;
  return <Outlet />;
}
