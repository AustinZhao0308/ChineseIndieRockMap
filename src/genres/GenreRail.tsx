import { useState } from "react";
import { Link } from "react-router-dom";
import { genrePath, type Genre } from "./catalog";
import type { Neighbor } from "./explore";

const tones: Record<string,string[]> = {影响:['#f1c082','#ff5c19'],分支:['#f5ebd4','#f5ebd4'],融合:['#c38259','#c38259']};
const captions: Record<string,string[]> = {影响:['影响来源','影响了'],分支:['上级风格','子风格'],融合:['融合来源','融合风格'],关联:['相关风格','相关风格'],场景:['所属场景','相关场景'],地域:['上级地域','地域风格']};

// Hand-set bends for the landing page. Only display stations that exist in
// the current graph. Other networks use dynamically spaced tracks.
const opening: [string,number,number,number,string][] = [
 ['Alternative Rock',87,143,-1,'M87 143H330'],
 ['Dream Pop',181,57,-1,'M181 57H216Q229 57 238 66L306 134Q315 143 330 143'],
 ['Indie Rock',95,101,-1,'M95 101H183Q193 101 201 109L227 135Q235 143 247 143H330'],
 ['Noise Rock',196,206,1,'M196 206H213Q225 206 233 198L280 151Q288 143 302 143H330'],
 ['Neo-Psychedelia',92,254,1,'M92 254H98Q110 254 118 246L150 214Q158 206 170 206H213Q225 206 233 198L280 151Q288 143 302 143H330'],
 ['Witch House',559,52,-1,'M330 143H385Q397 143 405 135L480 60Q488 52 500 52H559'],
 ['Doomgaze',414,97,-1,'M330 143H354Q366 143 374 135L404 105Q412 97 414 97'],
 ['Shitgaze',565,143,-1,'M330 143H565'],
 ['Emogaze',408,190,1,'M330 143H349Q361 143 369 151L400 182Q408 190 408 190'],
 ['Mathgaze',570,203,1,'M330 143H464Q476 143 484 151L528 195Q536 203 548 203H570'],
 ['Blackgaze',491,256,1,'M330 143H394Q406 143 414 151L457 194Q465 202 465 214V230Q465 256 491 256']
 ]

function route(i: number, count: number, right: boolean) {
  const delta=(i-(count-1)/2)*Math.min(64,220/Math.max(1,count-1));
  const y=143+delta, side=delta>0?1:-1;
  const x=i%2?173:86, bend=256-Math.abs(delta)*.52;
  const path=delta ? `M${x} ${y} H${bend-12} Q${bend} ${y} ${bend+9} ${y-side*9} L${bend+Math.abs(delta)-9} ${143+side*9} Q${bend+Math.abs(delta)} 143 ${bend+Math.abs(delta)+12} 143 H330` : `M${x} 143 H330`;
  return { x:right?660-x:x, y, side, path, mirror:right };
}

export default function GenreRail({ genre, parents, children }: {genre: Genre; parents: Neighbor[]; children: Neighbor[]}) {
  const [page,setPage]=useState(0);
  const pages=Math.ceil(Math.max(parents.length,children.length)/6);
  const keys=new Map<string,string>();
  const stations=[parents,children].flatMap((items,d) => {
    const visible=items.slice(page*6,page*6+6);
    return visible.map(({genre:next,kind},i) => {
      const color=tones[kind]?.[d] || "#bdb0a3";
      const caption=captions[kind]?.[d] || kind;
      keys.set(caption,color);
      const custom=genre.name==="Shoegaze" && opening.find(row=>row[0]===next.name);
      const coords=custom?{x:custom[1],y:custom[2],side:custom[3],path:custom[4],mirror:false}:route(i,visible.length,!!d);
      return {...coords, next, caption, color, key:d+kind+next.slug};
    });
  });
  return <div className="gr">
    <svg viewBox="0 0 660 301" aria-label={genre.name+" 关联线路"}>
      {stations.map(s=><path key={s.key} d={s.path} fill="none" strokeWidth="4.5" stroke={s.color}
        transform={s.mirror?"translate(660 0) scale(-1 1)":undefined}/>)}
      {stations.map(({x,y,side,next,color,caption,key})=>
        <Link to={genrePath(next)} key={key} aria-label={caption+" · "+next.name}>
          <title>{caption} · {next.name}</title>
          <g transform={`translate(${x} ${y})`}>
            <rect x="-68" width="136" y={side<0?-38:-9} height="46" fill="transparent"/>
            <circle r="6" fill="#100e0d" stroke={color} strokeWidth="4"/>
            <text y={side<0?-15:29} textLength={next.name.length>13?158:undefined} lengthAdjust="spacingAndGlyphs">{next.name}</text>
          </g>
        </Link>)}
      <circle cx="330" cy="143" r="10" fill="#fff1db" stroke="#ff6320" strokeWidth="6"/>
      <text className="gr-center" x="330" y="121" textLength={genre.name.length>9?125:undefined} lengthAdjust="spacingAndGlyphs">{genre.name}</text>
    </svg>
    <div className="gr-key">{[...keys].map(([name,color])=><span key={name}><i style={{background:color}}/>{name}</span>)}
      {pages>1 && <div><button aria-label="上一组关系" disabled={!page} onClick={()=>setPage(page-1)}>←</button>
        {page+1} / {pages}<button aria-label="下一组关系" disabled={page+1>=pages} onClick={()=>setPage(page+1)}>→</button></div>}
    </div>
  </div>;
}
