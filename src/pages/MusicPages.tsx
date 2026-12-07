import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, Disc3, Globe2, Link2, Music2, Play } from "lucide-react";
import { catalogRequest, detectCatalogPlatform, linkPlatforms, releaseKinds, type BandPageData, type CatalogLink, type Platform, type Release, type ReleasePageData } from "../lib/releases";
import "./ReleaseShare.css";

const page = "min-h-screen bg-[#0d0c0c] px-5 pb-20 pt-24 text-white sm:px-8 md:pt-28";
const content = "mx-auto max-w-5xl";

function useCatalogPage<T>(url: string | null, token = "") {
  const [state, setState] = useState<{ url: string; value?: T; error?: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    catalogRequest<T>(url, { signal: controller.signal, ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}) }).then(value => {
      if (!controller.signal.aborted) setState({ url, value });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ url, error: error.message });
    });
    return () => controller.abort();
  }, [url, token]);
  return state?.url === url ? state : null;
}

function usePageTitle(title?: string) {
  useEffect(() => {
    if (!title) return;
    const previous = document.title;
    document.title = title + " · 独立摇滚地图";
    return () => { document.title = previous; };
  }, [title]);
}

function Cover({ src, name, className = "" }: { src?: string | null; name: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  return src && !failed
    ? <img src={src} alt={name} className={`bg-[#201a17] object-cover ${className}`} onError={() => setFailed(true)} />
    : <div className={`grid place-items-center bg-[radial-gradient(circle_at_30%_20%,#48281c,#181413_65%)] text-orange-200/55 ${className}`} aria-label={name}>
      <Disc3 size={42} strokeWidth={1.2} aria-hidden />
    </div>;
}

function ShareButton({ canonicalPath }: { canonicalPath: string }) {
  const [label, setLabel] = useState("复制链接");
  return <button type="button" className="inline-flex shrink-0 items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-sm text-white/75 hover:bg-white/5"
    onClick={async () => {
      try {
        await navigator.clipboard.writeText(new URL(canonicalPath, window.location.origin).href);
        setLabel("已复制");
      } catch { setLabel("复制失败，请从地址栏复制"); }
    }}>
    {label === "已复制" ? <Check size={16} /> : <Link2 size={16} />}{label}
  </button>;
}

function PlatformLinks({ links }: { links: CatalogLink[] }) {
  return <ul className="space-y-2.5">
    {links.map((link, index) => <li key={`${link.platform}:${index}`}>
      <a href={link.url} target="_blank" rel="noopener noreferrer"
        className={`group flex min-h-14 items-center gap-3 rounded-xl border px-4 py-2.5 transition-colors ${link.platform === "player" ? "border-orange-400/40 bg-orange-400/[0.09] hover:bg-orange-400/[0.16]" : "border-white/10 bg-white/[0.045] hover:border-white/25 hover:bg-white/10"}`}>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.07] text-orange-200">
          {link.platform === "player" ? <Play size={16} aria-hidden /> : <Music2 size={16} aria-hidden />}
        </span>
        <span className="flex-1 font-medium">{link.label || (link.platform === "player" ? "打开互动播放器" : linkPlatforms[link.platform])}</span>
        <ArrowUpRight size={17} aria-hidden className="text-white/50 group-hover:text-white" />
      </a>
    </li>)}
  </ul>;
}

export function ReleaseTile({ release, query = "" }: { release: Release; query?: string }) {
  return <Link to={`/releases/${release.slug}${query}`} className="group block min-w-0 overflow-hidden rounded-xl border border-white/10 bg-white/[0.035] hover:border-orange-300/55">
    <Cover key={release.cover_url} src={release.cover_url} name={`${release.title}封面`} className="aspect-square w-full" />
    <div className="p-3">
      <p className="break-words text-sm font-semibold group-hover:text-orange-200">{release.title}</p>
      <p className="mt-1 text-xs text-white/55">{[releaseKinds[release.kind], release.release_date.slice(0, 4)].filter(Boolean).join(" · ")}</p>
    </div>
  </Link>;
}

function StatusPage({ error }: { error?: string }) {
  return <main className={page}><div className={content}>
    <Link to="/" className="inline-flex items-center gap-2 text-sm text-orange-200"><ArrowLeft size={16} />返回地图</Link>
    <p className="mt-8 text-lg text-white/75" role={error ? "alert" : "status"}>{error || "正在加载…"}</p>
  </div></main>;
}

// Simple Icons brand marks and official site icons are served locally.
const platformMarks: Partial<Record<Platform, string>> = {
  netease: "netease.svg",
  spotify: "spotify.svg",
  apple: "apple.svg",
  bandcamp: "bandcamp.svg",
  qq: "qq.png",
  kuwo: "kuwo.png",
  amazon: "amazon-music.png",
  deezer: "deezer.svg",
  audiomack: "audiomack.svg",
  xiaohongshu: "xiaohongshu.svg",
  bilibili: "bilibili.svg",
  weibo: "weibo.svg",
  instagram: "instagram.svg",
  youtube: "youtube.svg",
};

function releaseLinkPlatform(link: CatalogLink): Platform {
  if (link.platform !== "website" && link.platform !== "other") return link.platform;
  try {
    const detected = detectCatalogPlatform(link.url);
    return platformMarks[detected] ? detected : link.platform;
  } catch {
    return link.platform;
  }
}

function ReleaseLinkRow({ link }: { link: CatalogLink }) {
  const platform = releaseLinkPlatform(link);
  const isPlayer = platform === "player";
  const platformMark = platformMarks[platform];
  const mark = isPlayer ? "/brand/indie-rock-map-mark-orange.png" : platformMark && `/brand/platforms/${platformMark}`;
  const platformName = isPlayer ? "独立摇滚地图播放器" : linkPlatforms[platform];
  const label = isPlayer ? "" : link.label.trim();
  const Icon = link.platform === "website" ? Globe2 : Link2;
  const hasCustomLabel = label && label.toLowerCase() !== platformName.toLowerCase();
  return (
    <li>
      <a className="release-link" href={link.url} target="_blank" rel="noopener noreferrer">
        {mark
          ? <img className="release-platform-icon" src={mark} alt="" width="22" height="22" />
          : <Icon className="release-platform-icon" size={22} strokeWidth={1.6} aria-hidden />}
        <span className="release-link-text">
          {label || platformName}
          {mark && hasCustomLabel && <small>{platformName}</small>}
        </span>
        <ArrowUpRight className="release-link-arrow" size={17} strokeWidth={1.7} aria-hidden />
      </a>
    </li>
  );
}

function ReleaseDescription({ description }: { description: string }) {
  const headingId = useId();
  const bodyId = useId();
  const body = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    const element = body.current;
    if (!element || expanded) return;
    const measure = () => setHasMore(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [description, expanded]);

  return <section className="release-details" aria-labelledby={headingId}>
    <h2 id={headingId}>作品简介</h2>
    <p
      ref={body}
      id={bodyId}
      data-collapsed={!expanded}
      data-overflow={hasMore}
    >{description}</p>
    {(hasMore || expanded) && <button type="button" aria-controls={bodyId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? "收起简介" : "展开全文"}<ChevronDown size={15} aria-hidden />
    </button>}
  </section>;
}

export function ReleaseLandingPage({ preview = false }: { preview?: boolean }) {
  const { slug } = useParams();
  const { search } = useLocation();
  const query = new URLSearchParams(search).get("embed") === "ios" ? "?embed=ios" : "";
  const endpoint = preview ? "/api/admin/music-catalog/releases/" : "/api/releases/";
  const state = useCatalogPage<ReleasePageData>(slug ? endpoint + encodeURIComponent(slug) : null, preview ? localStorage.getItem("adminToken") || "" : "");
  usePageTitle(state?.value && `${state.value.release.title} · ${state.value.band.name_zh}`);
  if (!state?.value) return (
    <main className="release-share release-status">
      <p role={state?.error ? "alert" : "status"}>{state?.error || "正在加载…"}</p>
      {state?.error && <Link to={preview ? "/admin?tab=releases" : `/${query}`}>{preview ? "返回发行作品" : "独立摇滚地图"}</Link>}
    </main>
  );
  const { release, band, links } = state.value;
  return <main className="release-share">
    {release.cover_url && <div className="release-ambience" aria-hidden>
      <img src={release.cover_url} alt="" onError={event => { event.currentTarget.hidden = true; }} />
    </div>}
    <div className="release-frame">
      {preview && <Link to="/admin?tab=releases" className="release-preview-link">
        <ArrowLeft size={15} aria-hidden />预览 · 返回后台
      </Link>}
      <article className="release-layout">
        <Cover key={release.cover_url} src={release.cover_url} name={`${release.title}封面`} className="release-cover" />
        <div className="release-body">
          <header className="release-heading">
            <h1>{release.title}</h1>
            <p className="release-artist">{band.name_zh || band.name}</p>
            <p className="release-meta">
              {releaseKinds[release.kind]}
              {release.release_date && <> · <time dateTime={release.release_date}>{release.release_date.replaceAll("-", ".")}</time></>}
            </p>
          </header>
          <section className="release-platforms" aria-labelledby="release-platforms-title">
            <h2 id="release-platforms-title">收听与购买</h2>
            {links.length > 0
              ? <ul className="release-link-list">{links.map((link, index) => <ReleaseLinkRow key={`${link.platform}:${index}`} link={link} />)}</ul>
              : <p className="release-empty">平台链接待更新。</p>}
          </section>
          {release.description?.trim() && <ReleaseDescription key={release.id} description={release.description.trim()} />}
        </div>
      </article>
      <footer className="release-footer">
        <Link to={`/${query}`}>
          <span>Indierockmap</span><span className="release-footer-by">by</span>
          <img src="/brand/catbeer-records-white-strip.png" width="508" height="110" alt="CatbeerRecords" />
        </Link>
      </footer>
    </div>
  </main>;
}

export function BandLandingPage() {
  const { slug } = useParams();
  const { search } = useLocation();
  const query = new URLSearchParams(search).get("embed") === "ios" ? "?embed=ios" : "";
  const state = useCatalogPage<BandPageData>(slug ? `/api/band-hubs/${encodeURIComponent(slug)}` : null);
  usePageTitle(state?.value?.band.name_zh);
  if (!state?.value) return <StatusPage error={state?.error} />;
  const { band, links, releases } = state.value;
  return <main className={page}><div className={content}>
    <div className="mb-7 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-5">
      <Link to={`/${query}`} className="inline-flex items-center gap-2 text-sm text-orange-200"><ArrowLeft size={16} />返回地图</Link>
      <ShareButton key={band.slug} canonicalPath={`/bands/${band.slug}`} />
    </div>
    <header className="grid items-center gap-6 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-9">
      <Cover key={band.image_url} src={band.image_url} name={band.name_zh} className="aspect-square w-full max-w-[12rem] rounded-2xl" />
      <div className="min-w-0">
        <p className="text-sm text-orange-200">{[band.city_zh, band.genre].filter(Boolean).join(" · ")}</p>
        <h1 className="my-2 break-words text-4xl font-semibold sm:text-5xl">{band.name_zh}</h1>
        {band.name && band.name !== band.name_zh && <p className="text-lg text-white/65">{band.name}</p>}
        {band.intro && <p className="mt-4 max-w-2xl whitespace-pre-wrap break-words leading-7 text-white/70">{band.intro}</p>}
      </div>
    </header>
    <div className="mt-10 grid items-start gap-8 border-t border-white/10 pt-7 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      {!!links.length && <section><h2 className="mb-4 text-lg font-semibold">收听与关注</h2><PlatformLinks links={links} /></section>}
      <section className={!links.length ? "md:col-span-2" : ""}>
        <h2 className="mb-4 text-lg font-semibold">发行作品</h2>
        {releases.length ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{releases.map(release => <ReleaseTile key={release.id} release={release} query={query} />)}</div>
          : <p className="text-sm text-white/55">暂无公开作品。</p>}
      </section>
    </div>
  </div></main>;
}

export function BandWorks({ bandId }: { bandId: number }) {
  const state = useCatalogPage<BandPageData>(`/api/band-hubs/${bandId}`);
  const band = state?.value?.band;
  const releases = state?.value?.releases ?? [];
  return <section className="space-y-3 border-t border-white/10 pt-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-medium text-white/65">发行作品</h3>
      <Link to={`/bands/${band?.slug ?? bandId}`} className="inline-flex items-center gap-1 text-sm text-orange-200">查看乐队主页 <ArrowUpRight size={15} /></Link>
    </div>
    {!!releases.length && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{releases.slice(0, 3).map(release => <ReleaseTile key={release.id} release={release} />)}</div>}
  </section>;
}
