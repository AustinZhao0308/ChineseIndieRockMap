import { useLayoutEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { select } from "d3-selection";
import { zoom, zoomIdentity, zoomTransform } from "d3-zoom";
import { Minus, Plus, Scan, Search, Focus } from "lucide-react";
import { findGenre, genrePath, type Genre } from "./catalog";
import { connections, type Network } from "./explore";

const peaks: [number, number, string][] = [
  [145,112,'Post-Punk'],[397,90,'Electronic'],[640,136,'Ambient'],[247,205,'Indie Rock'],
  [77,309,'Folk'],[668,278,'Post-Rock'],[124,464,'Noise Rock'],[663,474,'Indie Pop'],
  [251,584,'Punk'],[548,604,'Alternative Rock'],[103,707,'Hardcore'],[411,720,'Metal'],[680,704,'Emo']
];
const slots = [[426,296,402,374],[539,377,492,392],[450,501,404,416]];

export function GenreTerrain({ genre, groups, search, expand }: {
  genre: Genre; groups: Network; search: () => void; expand: () => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const control = useRef<(factor: number) => void>(() => {});
  useLayoutEffect(() => {
    const node = svg.current!;
    const target = select(node);
    const layer = target.select("g");
    const behavior = zoom<SVGSVGElement, unknown>().scaleExtent([1, 4]).clickDistance(5)
      .translateExtent([[0,0],[780,810]]).on("zoom", e => layer.attr("transform", e.transform));
    behavior.filter(event => !event.button && !(event.type === "touchstart" && event.touches.length === 1 && window.innerWidth < 900 && zoomTransform(node).k === 1));
    target.call(behavior).on("dblclick.zoom", null).on("wheel.zoom", null);
    control.current = factor => {
      if (factor) target.call(behavior.scaleBy, factor);
      else target.call(behavior.transform, zoomIdentity);
    };
    control.current(0);
    return () => { target.on(".zoom", null); };
  }, [genre]);
  const { parents, children } = connections(genre.name, groups);
  const neighbors = [...new Set([...parents,...children].map(row => row.genre.name))];
  const preferred = genre.name === "Shoegaze" ? ["Dream Pop","Emogaze","Doomgaze"] : [];
  const near = [...new Set([...preferred.filter(t => neighbors.includes(t)), ...neighbors])].slice(0,3);
  return <div className="gt">
    <svg ref={svg} viewBox="0 0 780 810" aria-label={genre.name+" 风格地图"}>
      <g>
        <image width="780" height="810" href={new URL("./terrain.webp",import.meta.url).href}/>
        {peaks.map(([x,y,t]) => {
          const next = findGenre(t);
          if (!next || next === genre || near.includes(t)) return null;
          return <Link to={genrePath(next)} key={t} aria-label={t}>
            <g transform={`translate(${x} ${y})`}>
              <rect x="-68" y="-28" width="136" height="57" fill="transparent"/>
              {(t.length>12 ? t.split(" ") : [t]).map((part,i) =>
                <text key={part} y={i*22} letterSpacing="2" textAnchor="middle" fontSize="16">{part.toUpperCase()}</text>)}
            </g>
          </Link>;
        })}
        {near.map((t,i) => {
          const [x,y,a,b]=slots[i];
          return <Link key={t} to={genrePath(findGenre(t)!)} aria-label={t}>
            <title>{t}</title>
            <line x1={a} y1={b} x2={x} y2={y} stroke="#eed8bf" pointerEvents="none"/>
            <circle cx={x} cy={y} r="4" fill="#fff"/>
            <rect x={x-12} y={y-24} width="200" height="48" fill="transparent"/>
            <text x={x+11} y={y+6} fontSize="18" fontWeight="550" textLength={t.length>17?170:undefined} lengthAdjust="spacingAndGlyphs">{t}</text>
          </Link>;
        })}
        <text x="390" y="404" textAnchor="middle" fontWeight="750" fontSize="28" fill="#ff6420"
          textLength={genre.name.length>9?205:undefined} lengthAdjust="spacingAndGlyphs">{genre.name.toUpperCase()}</text>
      </g>
    </svg>
    <button className="gt-search" onClick={search}><Search size={16}/>搜索风格</button>
    <button className="gt-all" onClick={expand}><Scan size={16}/>查看全图</button>
    <div className="gt-tools">
      <button onClick={() => control.current(0.72)} aria-label="缩小"><Minus size={16}/></button>
      <button onClick={() => control.current(0)} aria-label="还原"><Focus size={16}/></button>
      <button onClick={() => control.current(1.4)} aria-label="放大"><Plus size={16}/></button>
    </div>
  </div>;
}
