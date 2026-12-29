import { Link } from "react-router-dom";
import { genrePath, type Genre } from "./catalog";
import type { Neighbor } from "./explore";
import notes from "./listening.json";

const guides: Record<string,string> = notes;
const wording: Record<string,string[]> = {
  分支:["属于","包含的分支有"], 影响:["受这些风格影响","也影响了"],
  融合:["融合了","参与形成了"], 关联:["与之相关的风格有","与之相关的风格有"],
  地域:["相关地域风格有","相关地域风格有"], 场景:["相关音乐场景有","相关音乐场景有"]
};

export function Intro({genre,parents,children}: {genre: Genre; parents: Neighbor[]; children: Neighbor[]}) {
  const note=guides[genre.name];
  const groups=new Map<string,Genre[]>();
  for (const [direction,items] of [parents,children].entries()) {
    for (const item of items) {
      const key=wording[item.kind][direction];
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key)!.push(item.genre);
    }
  }
  if (!note && !groups.size) return <p className="gx-intro">
    {genre.aliases.length ? "也称 " + genre.aliases.slice(0,3).join("、") + "。" : ""}这个风格的听感介绍和谱系资料还在整理中。
  </p>;
  return <div className="gx-intro">
    {note || [...groups].slice(0,2).map(([phrase,items],i)=><p key={phrase}>
      {i===0 && genre.name+" "}{phrase} {items.slice(0,3).map((item,j)=>
        <Link key={item.slug} to={genrePath(item)}>{j>0 && "、"}{item.name}</Link>)}{items.length>3?" 等。":"。"}
    </p>)}
  </div>;
}
