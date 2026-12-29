import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ArrowUpRight, ChevronDown, Disc3, MapPin, Orbit, Search, X } from "lucide-react";
import type { Resource } from "../hooks/useResource";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { thumbnail } from "../lib/mapDirectory";
import ProgressiveRows from "../components/ProgressiveRows";
import { genreFromSlug, genrePath, type Genre } from "../genres/catalog";
import {
  connections, groupBands, searchGenres, withSubgenres,
  type Artist, type BandRow, type Neighbor, type Network,
} from "../genres/explore";
import { relationColors } from "../genres/atlas";
import GenreMap from "../genres/GenreMap";
import "./GenresPage.css";

const startingGenre = genreFromSlug("shoegaze")!;

function GenreIndex({ groups, current, close }: { groups: Network; current?: Genre; close: (selected?: boolean) => void }) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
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
    {q.trim() ? <p role="status" className="gx-summary">全部风格中找到 {hits.length} 项</p> :
      <div className="gx-modes">
        <button aria-pressed={!all} onClick={() => setAll(false)}>有乐队</button>
        <button aria-pressed={all} onClick={() => setAll(true)}>全部风格</button>
      </div>}
    <div className="gx-scroll" ref={list}>
      <ProgressiveRows key={q + ":" + all} items={hits}>{(rows, more) => <>
        {rows.map(({ genre, count }) =>
          <Link key={genre.slug} to={genrePath(genre)} onClick={() => close(true)}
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
  const map = useRef<HTMLDialogElement>(null);
  const [searching, setSearching] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useBodyScrollLock(searching || expanded);
  useEffect(() => {
    const wide = matchMedia("(min-width: 900px)");
    const onResize = () => { if (wide.matches) map.current?.close(); };
    wide.addEventListener("change", onResize);
    return () => wide.removeEventListener("change", onResize);
  }, []);
  const search = () => {
    setSearching(true);
    index.current?.showModal();
  };
  function closeMap() {
    map.current?.close();
    setExpanded(false);
  }
  const focus = current ?? startingGenre;
  return <>
    <aside><GenreMap groups={groups} genre={focus} search={search}/></aside>
    <div className="gx-mobile gx-title">
      <h1>风格探索</h1>
      <button aria-haspopup="dialog" onClick={() => { setExpanded(true); map.current?.showModal(); }}>
        <Orbit size={16}/>看地图
      </button>
      <button aria-haspopup="dialog" onClick={search}><Search size={16}/>切换风格</button>
    </div>
    <dialog ref={map} className="gx-map-dialog" onClose={() => setExpanded(false)} aria-label="风格地图">
      {expanded && <GenreMap groups={groups} genre={focus} search={search} close={closeMap}/>}
    </dialog>
    <dialog ref={index} className="gx-picker" onClose={() => setSearching(false)} aria-label="选择风格"
      onClick={event => { if (event.target === index.current) index.current?.close(); }}>
      {searching && <GenreIndex groups={groups} current={current} close={selected => {
        index.current?.close();
        setSearching(false);
        if (selected) closeMap();
      }}/>}
    </dialog>
  </>;
}

// The lines indicate direction, not a historical timeline. Only show the
// most relevant paths here; all direct edges remain available just below.
function Paths({ items, source, left = source }: { items: Neighbor[]; source: boolean; left?: boolean }) {
  const visible = items.slice(0, 3);
  const captions: Record<string, string> = source
    ? { "分支": "上级风格", "影响": "影响来源", "融合": "融合来源", "场景": "所属场景", "地域": "所属类别" }
    : { "分支": "子风格", "影响": "受其影响", "融合": "融合风格", "场景": "相关场景", "地域": "地域风格" };
  return <div className={left ? "gx-paths gx-up" : "gx-paths gx-down"}>
    {visible.map(({ genre, kind }, i) => {
      const y = (visible.length / 2 - i) * 100;
      return <Link key={genre.slug + kind} to={genrePath(genre)} style={{ "--edge": relationColors[kind] } as CSSProperties}>
        <span>{genre.name}<small>{captions[kind] || kind}</small></span>
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={'M 0 50 C 50 50 50 ' + y + ' 100 ' + y} vectorEffect="non-scaling-stroke" />
        </svg>
      </Link>;
    })}
  </div>;
}

function Family({ genre, groups }: { genre: Genre; groups: Network }) {
  const { parents, children } = connections(genre.name, groups);
  const total = parents.length + children.length;
  // A fusion may have several sources but no successors. In that case
  // put sources on both sides of the record without changing their meaning.
  const oneSide = !children.length || !parents.length;
  const nearby = children.length ? children : parents;
  const half = Math.min(3, Math.ceil(nearby.length / 2));
  return <section className="gx-family" aria-label="风格谱系">
    <div className="gx-chart">
      <Paths items={oneSide ? nearby.slice(0, half) : parents} source={!!parents.length} left/>
      <div className="gx-record">
        <h2 className={genre.name.length > 15 ? "gx-long" : ""}>{genre.name}</h2>
        {genre.zh && <p>{genre.zh}</p>}
      </div>
      <Paths items={oneSide ? nearby.slice(half) : children} source={!children.length} left={false}/>
    </div>
    {total ? <details className="gx-more">
      <summary>全部关联 · {total}<ChevronDown size={15}/></summary>
      {[parents, children].map((list, i) => list.length > 0 &&
        <div key={i} className="gx-relations">
          <h3>{i ? "延伸风格" : "风格来源"}</h3>
          <div>{list.map(({ genre: next, kind }) =>
            <Link to={genrePath(next)} key={next.slug + kind}>
              {next.name}<small><span style={{ color: relationColors[kind] }}>{kind}</span> · {groups.get(next.name)?.length ?? 0} 支</small>
            </Link>)}</div>
        </div>)}
    </details> : <p className="gx-summary">这个风格暂未收录谱系关系</p>}
  </section>;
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
          <Family genre={current} groups={groups} key={current.slug}/>
          {resource.loading ? <p className="gx-empty delayed-status" role="status">正在加载乐队…</p>
            : resource.error || !Array.isArray(resource.value) ? <div className="gx-empty" role="alert">
              乐队列表暂时无法加载。<button onClick={resource.retry}>重试</button>
            </div> : <Results genre={current} groups={groups}/>}
        </> : <div className="gx-empty" role="alert">未找到这个风格。<Link to="/genres">回到风格探索</Link></div>}
        <footer>谱系参考 <a href="https://musicbrainz.org/genres" target="_blank" rel="noopener noreferrer">MusicBrainz</a> 与本站整理资料</footer>
      </div>
    </div>
  </main>;
}
