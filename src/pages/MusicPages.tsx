import { mark as playerMark } from "../lib/navImages";
import { copyText } from "../lib/copyText";
import { useResource } from "../hooks/useResource";
import { useLayoutEffect, useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, Disc3, Globe2, Link2, Music2, Play } from "lucide-react";
import { detectCatalogPlatform, linkPlatforms, releaseKinds, type BandPageData, type CatalogLink, type Platform, type Release, type ReleasePageData } from "../lib/releases";
import "./ReleaseShare.css";

const page = "min-h-dvh wrap-anywhere bg-[#0d0c0c] px-5 pb-16 pt-[calc(4rem+env(safe-area-inset-top))] text-white sm:px-8 md:pt-20";
const content = "mx-auto max-w-5xl";

function useEmbedQuery() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (params.get("embed") !== "ios") return "";
  return params.get("theme") === "light" ? "?embed=ios&theme=light" : "?embed=ios";
}

function publicLinks(links?: CatalogLink[]) {
  return (links ?? []).filter(link => link?.url?.trim());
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
    ? <img src={src} alt={name} decoding="async" className={`bg-[#201a17] object-cover ${className}`} onError={() => setFailed(true)} />
    : <div className={`grid place-items-center bg-[radial-gradient(circle_at_30%_20%,#48281c,#181413_65%)] text-orange-200/55 ${className}`} aria-label={name}>
      <Disc3 size={42} strokeWidth={1.2} aria-hidden />
    </div>;
}

function ShareButton({ canonicalPath }: { canonicalPath: string }) {
  const [label, setLabel] = useState("复制链接");
  return <button type="button" className="inline-flex shrink-0 items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-sm text-white/75 hover:bg-white/5"
    onClick={async () => {
      const copied = await copyText(new URL(canonicalPath, window.location.origin).href);
      setLabel(copied ? "已复制" : "复制失败，请从地址栏复制");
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
        <span className="min-w-0 flex-1 font-medium">{link.label || (link.platform === "player" ? "打开互动播放器" : linkPlatforms[link.platform] || "其他链接")}</span>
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
      <p className="mt-1 text-xs text-white/55">{[releaseKinds[release.kind], release.release_date?.slice(0, 4)].filter(Boolean).join(" · ")}</p>
    </div>
  </Link>;
}

function StatusPage({ error, retry }: { error?: string; retry: () => void }) {
  const query = useEmbedQuery();
  return <main className={page}><div className={content}>
    <Link to={`/${query}`} className="inline-flex items-center gap-2 text-sm text-orange-200"><ArrowLeft size={16} />返回地图</Link>
    <p className="mt-8 text-lg text-white/75" role={error ? "alert" : "status"}>{error || "正在加载…"}</p>
    {error && <button type="button" onClick={retry} className="mt-3 py-2 text-orange-200 underline">重试</button>}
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
  const mark = isPlayer ? playerMark : platformMark && `/brand/platforms/${platformMark}`;
  const platformName = isPlayer ? "独立摇滚地图播放器" : linkPlatforms[platform] || "其他链接";
  const label = isPlayer ? "" : link.label?.trim();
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

  useLayoutEffect(() => {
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
  const query = useEmbedQuery();
  const endpoint = preview ? "/api/admin/music-catalog/releases/" : "/api/releases/";
  const state = useResource<ReleasePageData>(slug ? endpoint + encodeURIComponent(slug) : null, preview ? localStorage.getItem("adminToken") || "" : "");
  usePageTitle(state.value && `${state.value.release.title} · ${state.value.band.name_zh || state.value.band.name}`);
  if (!state?.value) return (
    <main className="release-share release-status">
      <p role={state?.error ? "alert" : "status"}>{state?.error || "正在加载…"}</p>
      {state.error && <button type="button" onClick={state.retry} className="mr-6 py-3 text-orange-200 underline">重试</button>}
      {state.error && <Link to={preview ? "/admin?tab=releases" : `/${query}`}>{preview ? "返回发行作品" : "独立摇滚地图"}</Link>}
    </main>
  );
  const { release, band } = state.value;
  const links = publicLinks(state.value.links);
  const name = band.name_zh || band.name;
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
            <p className="release-artist">
              {preview ? name : <Link className="inline-flex max-w-full items-center gap-1 py-1 hover:underline" to={`/bands/${band.slug || band.id}${query}`}>
                <span className="min-w-0">{name}</span><ArrowUpRight size={14} className="shrink-0" aria-hidden />
              </Link>}
            </p>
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
  const query = useEmbedQuery();
  const state = useResource<BandPageData>(slug ? `/api/band-hubs/${encodeURIComponent(slug)}` : null);
  usePageTitle(state.value?.band.name_zh || state.value?.band.name);
  if (!state?.value) return <StatusPage error={state.error} retry={state.retry} />;
  const { band } = state.value;
  const links = publicLinks(state.value.links);
  const releases = (state.value.releases ?? []).filter(release => release?.slug);
  const name = band.name_zh || band.name;
  return <main className={page}><div className={content}>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <Link to={`/${query}`} className="inline-flex items-center gap-2 text-sm text-orange-200"><ArrowLeft size={16} />返回地图</Link>
      <ShareButton key={band.slug} canonicalPath={`/bands/${band.slug || band.id}`} />
    </div>
    <header className="grid grid-cols-[clamp(5rem,26vw,7rem)_minmax(0,1fr)] items-center gap-x-4 gap-y-5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-x-8">
      <Cover key={band.image_url} src={band.image_url} name={name} className="aspect-square w-full rounded-xl sm:row-span-2" />
      <div className="min-w-0">
        <p className="text-sm text-orange-200">{[band.city_zh, band.genre].filter(Boolean).join(" · ")}</p>
        <h1 className="mt-1 text-[clamp(1.6rem,7vw,2rem)] font-semibold leading-tight tracking-tight sm:text-5xl">{name}</h1>
        {band.name && band.name !== name && <p className="text-lg text-white/65">{band.name}</p>}
      </div>
      {band.intro && <p className="col-span-2 max-w-2xl whitespace-pre-wrap leading-7 text-white/75 sm:col-span-1">{band.intro}</p>}
    </header>
    <div className="mt-7 grid items-start gap-7 border-t border-white/10 pt-6 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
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
  const state = useResource<BandPageData>(`/api/band-hubs/${bandId}`);
  const band = state?.value?.band;
  const releases = (state.value?.releases ?? []).filter(release => release?.slug);
  if (!state.error && !releases.length) return <Link to={`/bands/${band?.slug || bandId}`} className="inline-flex items-center gap-1 text-sm text-orange-200">
    查看乐队主页 <ArrowUpRight size={15} aria-hidden />
  </Link>;
  return <section className="space-y-3 border-t border-white/10 pt-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {!!releases.length && <h3 className="text-sm font-medium text-white/65">发行作品</h3>}
      <Link to={`/bands/${band?.slug || bandId}`} className="inline-flex flex-1 items-center justify-end gap-1 py-1 text-sm text-orange-200">
        查看乐队主页 <ArrowUpRight size={15} aria-hidden />
      </Link>
    </div>
    {state.error && <p className="text-sm text-white/60" role="alert">{state.error} <button type="button" className="py-2 text-orange-200 underline" onClick={state.retry}>重试</button></p>}
    {!!releases.length && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{releases.slice(0, 3).map(release => <ReleaseTile key={release.id} release={release} />)}</div>}
  </section>;
}
