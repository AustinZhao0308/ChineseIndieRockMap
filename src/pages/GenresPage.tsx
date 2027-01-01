import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ArrowUpRight, ChevronDown, Disc3, MapPin, Search, X } from "lucide-react";
import type { Resource } from "../hooks/useResource";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { thumbnail } from "../lib/mapDirectory";
import ProgressiveRows from "../components/ProgressiveRows";
import { genreFromSlug, genrePath, type Genre } from "../genres/catalog";
import {
  groupBands, searchGenres, withSubgenres,
  type Artist, type BandRow, type Network,
} from "../genres/explore";
import GenreMap from "../genres/GenreMap";
import SplitHandle from "../genres/SplitHandle";
import { Intro } from "../genres/Intro";
import "./GenresPage.css";

const startingGenre = genreFromSlug("shoegaze")!;

function GenreIndex({ groups, current, all, close }: { all: boolean; groups: Network; current?: Genre; close: () => void }) {
  const [q, setQ] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => searchGenres(q, groups, all), [q, groups, all]);
  useEffect(() => { list.current?.scrollTo(0, 0); }, [q, all]);

  return <div className="gx-index">
    <div className="gx-title"><h2>选择风格</h2>
      <button onClick={() => close()} aria-label="关闭风格选择"><X size={21}/></button>
    </div>
    <label className="gx-search">
      <Search size={17}/>
      <input autoFocus type="search" value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) list.current?.querySelector("a")?.click();
        }} aria-label="搜索风格" placeholder="搜索风格或别名" />
    </label>
    <p role="status" className="gx-summary">{all ? "全部风格" : "只看有乐队的风格"} · {hits.length} 项</p>
    <div className="gx-scroll" ref={list}>
      <ProgressiveRows key={q + ":" + all} items={hits}>{(rows, more) => <>
        {rows.map(({ genre, count }) =>
          <Link key={genre.slug} to={genrePath(genre) + (all ? "?view=all" : "")} onClick={() => close()}
            aria-current={current === genre ? "page" : undefined}>
            <span>{genre.name}{genre.zh && <small>{genre.zh}</small>}</span>
            <span className="gx-count">{count || "–"}</span>
          </Link>)}
        {more}
      </>}</ProgressiveRows>
      {!hits.length && <p className="gx-empty">{q ? "换个中英文名称试试" : "暂无已标注的乐队"}</p>}
    </div>
  </div>;
}

function MapPanel({ groups, current }: { groups: Network; current?: Genre }) {
  const index = useRef<HTMLDialogElement>(null);
  const [searching, setSearching] = useState(false);
  useBodyScrollLock(searching);
  const search = () => {
    setSearching(true);
    index.current?.showModal();
  };
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const focus = current ?? startingGenre;
  // Direct links to unrepresented genres still open their own station.
  const all = params.get("view") === "all" || (groups.size > 0 && !groups.has(focus.name));
  function toggle() {
    if (all && !groups.has(focus.name)) {
      const fallback = groups.has(startingGenre.name) ? startingGenre : searchGenres("", groups, false)[0]?.genre;
      if (fallback) return navigate(genrePath(fallback));
    }
    const next = new URLSearchParams(params);
    if (all) next.delete("view"); else next.set("view", "all");
    setParams(next, { replace: true });
  }
  return <>
    <aside><GenreMap groups={groups} genre={focus} search={search} all={all} toggle={toggle}/></aside>
    <SplitHandle/>
    <dialog ref={index} className="gx-picker" onClose={() => setSearching(false)} aria-label="选择风格"
      onClick={event => { if (event.target === index.current) index.current?.close(); }}>
      {searching && <GenreIndex all={all} groups={groups} current={current} close={() => {
        index.current?.close();
        setSearching(false);
      }}/>}
    </dialog>
  </>;
}

function BandTile({ artist }: { artist: Artist }) {
  const [src, setSrc] = useState(() => artist.image && thumbnail(artist.image));
  return <Link to={"/bands/" + artist.id} className="gx-tile">
    <div className="gx-photo">
      {src ? <img alt="" src={src} loading="lazy" decoding="async" referrerPolicy="no-referrer"
        onError={() => setSrc(src === artist.image ? null : artist.image)}/> : <Disc3 size={38} strokeWidth={1.2}/>}
      {artist.city && <span><MapPin size={12} aria-hidden/>{artist.city}</span>}
    </div>
    <div className="gx-name">{artist.title}<ArrowUpRight size={16} aria-hidden/></div>
    <p>{artist.tags.join(" / ")}</p>
  </Link>;
}

function Results({ genre, groups }: { genre: Genre; groups: Network }) {
  const [params, setParams] = useSearchParams();
  const { key } = useLocation();
  const direct = groups.get(genre.name) ?? [];
  const extended = useMemo(() => withSubgenres(genre.name, groups), [genre, groups]);
  const canExpand = extended.length > direct.length;
  const expanded = canExpand && params.get("scope") === "tree";
  const bands = expanded ? extended : direct;
  const cities = [...new Set(bands.map(artist => artist.city).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const requested = params.get("city") || "";
  const city = cities.includes(requested) ? requested : "";
  const results = city ? bands.filter(artist => artist.city === city) : bands;
  function filter(include: boolean, cityName: string) {
    const next = new URLSearchParams(params);
    if (include) next.set("scope", "tree"); else next.delete("scope");
    if (cityName) next.set("city", cityName); else next.delete("city");
    setParams(next, { replace: true });
  }
  return <section className="gx-results" aria-label="相关乐队">
    <div className="gx-controls">
      <h2 aria-live="polite">乐队 <span>{results.length}</span></h2>
      {canExpand && <label>
        <input type="checkbox" checked={expanded} onChange={e => filter(e.target.checked, e.target.checked || direct.some(band => band.city === city) ? city : "")}/>包含子风格
      </label>}
      {cities.length > 1 && <label className="gx-city">
        <select aria-label="按城市筛选" value={city} onChange={e => filter(expanded, e.target.value)}>
          <option value="">全部城市</option>
          {cities.map(c => <option key={c}>{c}</option>)}
        </select><ChevronDown size={14}/>
      </label>}
    </div>
    {results.length ? <ProgressiveRows items={results} restoreKey={key}>{(rows, more) => <>
      <div className="gx-grid">{rows.map(artist => <BandTile key={artist.id} artist={artist}/>)}</div>
      {more}
    </>}</ProgressiveRows> : <div className="gx-empty">
      <p>暂时没有乐队标注 {genre.name}</p>
      {canExpand ? <button onClick={() => filter(true, "")}>查看子风格中的 {extended.length} 支乐队</button>
        : <Link to="/genres">回到风格探索</Link>}
    </div>}
  </section>;
}

export default function GenresPage({ resource }: { resource: Resource<BandRow[]> }) {
  const { genre: slug } = useParams();
  const current = slug ? genreFromSlug(slug) : startingGenre;
  const groups = useMemo(() => groupBands(Array.isArray(resource.value) ? resource.value : []), [resource.value]);
  useEffect(() => {
    const original = document.title;
    document.title = (current ? current.name + " · " : "") + "风格探索 · 独立摇滚地图";
    return () => { document.title = original; };
  }, [current]);
  return <main className="gx">
    <div className="gx-layout">
      <MapPanel groups={groups} current={current}/>
      <div className="gx-main">
        {current ? <>
          <section className="gx-family" aria-label="风格介绍">
            <div key={current.slug} className="gx-heading"><h1>{current.name}</h1><span>{current.zh}</span></div>
            <Intro genre={current}/>
          </section>
          {resource.loading ? <p className="gx-empty delayed-status" role="status">正在加载乐队…</p>
            : resource.error || !Array.isArray(resource.value) ? <div className="gx-empty" role="alert">
              乐队列表暂时无法加载。<button onClick={resource.retry}>重试</button>
            </div> : <Results genre={current} groups={groups}/>}
        </> : <div className="gx-empty" role="alert">未找到这个风格。<Link to="/genres">回到风格探索</Link></div>}
        <footer>谱系参考 <a href="https://musicbrainz.org/genres" target="_blank" rel="noopener noreferrer">MusicBrainz</a></footer>
      </div>
    </div>
  </main>;
}
