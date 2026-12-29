import { genres, type Genre } from "./catalog";
import { connections, type Network } from "./explore";
import positions from "./positions.json";
import relations from "./relations.json";

const coords: Record<string, number[]> = positions;
export const relationColors: Record<string, string> = {
  分支: "#ff6424", 融合: "#70c7b6", 影响: "#eeb873",
  场景: "#b49cdc", 地域: "#b49cdc", 关联: "#b49cdc",
};
const degree = new Map<string, number>();
for (const [a, , b] of relations) {
  for (const name of [a, b]) degree.set(name, (degree.get(name) ?? 0) + 1);
}

export type Point = {
  genre: Genre; x: number; y: number; px: number; py: number;
  degree: number; count: number; relation?: string;
  pin?: { x: number; y: number; color: string };
};
export function buildScene(current: Genre, groups: Network, width: number, height: number, representedOnly = false) {
  const zoom = Math.max(.55, Math.min(1.25, width / 750, height / 700));
  const [cx,cy] = coords[current.name];
  const included = (name: string) => !representedOnly || groups.has(name) || name === current.name;
  const links = connections(current.name, groups);
  const parents = links.parents.filter(row => included(row.genre.name));
  const children = links.children.filter(row => included(row.genre.name));
  const unique = new Map([...parents,...children].map(row=>[row.genre.name,row.kind]));
  // Reserve platforms around the selected station. The coordinates are stable
  // across all zoom levels. On large hubs the other branches continue off-screen.
  const capacity = Math.min(7, Math.max(3, Math.floor((height-130)/78)));
  const sides: string[][] = [[],[]];
  for (const [side, rows] of [parents,children].entries()) {
    for (const {genre} of rows) {
      if (sides.some(s=>s.includes(genre.name))) continue;
      const lane = sides[side].length >= capacity && sides[1-side].length < capacity ? 1-side : side;
      sides[lane].push(genre.name);
    }
  }
  const pins = new Map<string, NonNullable<Point['pin']>>();
  const gap = Math.min(115,Math.max(24,(height-184)/(capacity-1)));
  for (const [side,names] of sides.entries()) {
    const size = Math.min(names.length, capacity);
    // Put the busiest station on the central trunk.
    const order = Array.from({length:size},(_,i)=>i).sort((a,b)=>Math.abs(a-(size-1)/2)-Math.abs(b-(size-1)/2));
    names.slice(0,size).forEach((name,index)=>{
      const i=order[index];
      pins.set(name,{
        x:(side?1:-1)*width*(.316 - .044*Math.abs(i-(size-1)/2)/Math.max(1,(size-1)/2))/zoom,
        y:(i-(size-1)/2)*gap/zoom,
        color:relationColors[unique.get(name)!],
      });
    });
  }
  const points: Point[] = genres.filter(g => included(g.name)).map(genre=>{
    const [u,v] = coords[genre.name];
    const pin=pins.get(genre.name);
    let x=(u-cx)*3.8, y=(v-cy)*3.8;
    // Open a local reading area without dropping the rest of the network.
    const radius=Math.hypot(x*zoom/(width*.435),y*zoom/(height*.455));
    if (representedOnly && !pin) {
      x *= .58;
      y *= .58;
    }
    if (radius>0 && pins.size) {
      const clearance = representedOnly ? 1.5 : 1;
      const spread=Math.hypot(1,clearance/radius);
      x*=spread; y*=spread;
    }
    return {genre,x:pin?.x??x,y:pin?.y??y,px:0,py:0,pin,
      count:groups.get(genre.name)?.length??0,degree:degree.get(genre.name)??0,
      relation:unique.get(genre.name)};
  }).sort((a,b)=> (b.degree+b.count*2)-(a.degree+a.count*2));
  const lookup=new Map(points.map(p=>[p.genre.name,p]));
  const center=lookup.get(current.name)!;
  const neighbors=points.filter(p=>p.pin);
  const edges=relations.filter(([a,,b]) => included(a) && included(b)).map(([start,kind,end])=>{
    const a=lookup.get(start)!,b=lookup.get(end)!;
    const direct=a===center||b===center;
    const local=a.relation||b.relation;
    const length=Math.hypot(a.x-b.x,a.y-b.y);
    const level=direct?(a.pin||b.pin?3:2):local?1:0;
    return {a,b,kind,length,level};
  }).sort((a,b)=>a.level-b.level||b.length-a.length);
  return {points,center,neighbors,edges,zoom,width,height};
}

type Scene = ReturnType<typeof buildScene>;
type View = { x:number; y:number; k:number };
type Box = { x:number; y:number; w:number; h:number; point:Point };
const tau=2*Math.PI;

// Two rounded corners and a diagonal between parallel horizontal tracks.
function track(ctx:Path2D,a:Point,b:Point) {
  const x=a.px,y=a.py,u=b.px,v=b.py;
  const dx=Math.abs(u-x),dy=Math.abs(v-y),sx=Math.sign(u-x),sy=Math.sign(v-y);
  ctx.moveTo(x,y);
  const run=Math.min(dx*.61,dy);
  const lead=(dx-run)*.5;
  const rise=(dy-run)*.5;
  const r=Math.min(18,lead,run*.36);
  const p=x+sx*lead, q=u-sx*lead;
  if (rise>0) {
    // For steep routes use a vertical middle segment with two curved turns.
    const mid=(x+u)/2;
    const bend=Math.min(dx*.36,dy*.32,40);
    ctx.lineTo(mid-sx*bend,y);
    ctx.quadraticCurveTo(mid,y,mid,y+sy*bend);
    ctx.lineTo(mid,v-sy*bend);
    ctx.quadraticCurveTo(mid,v,mid+sx*bend,v);
  } else {
    ctx.lineTo(p-sx*r,y);
    ctx.quadraticCurveTo(p,y,p+sx*r,y+sy*r);
    ctx.lineTo(q-sx*r,v-sy*r);
    ctx.quadraticCurveTo(q,v,q+sx*r,v);
  }
  ctx.lineTo(u,v);
}

// Branches leave the hub together. The outer stops turn first, so their
// tracks never cross the shorter ones on the way to the same side.
function branch(path: Path2D, hub: Point, stop: Point) {
  const x=hub.px, y=hub.py, dx=stop.px-x, dy=stop.py-y;
  if (!dy) { path.moveTo(x,y); path.lineTo(stop.px,stop.py); return; }
  const sx=Math.sign(dx), sy=Math.sign(dy);
  const bend=Math.min(Math.abs(dx)*.16, Math.abs(dy)*.47, 28);
  const mid=x+dx*(.48+.25*Math.max(0,1-Math.abs(dy/dx)));
  path.moveTo(x,y);
  path.lineTo(mid-sx*bend,y);
  path.quadraticCurveTo(mid,y,mid,y+sy*bend);
  path.lineTo(mid,stop.py-sy*bend);
  path.quadraticCurveTo(mid,stop.py,mid+sx*bend,stop.py);
  path.lineTo(stop.px,stop.py);
}

export function paint(ctx:CanvasRenderingContext2D,scene:Scene,view:View,hover?:Point,opacity=1) {
  const {center,points,edges,width,height}=scene;
  const scale=view.k/scene.zoom;
  const visible:Point[]=[],boxes:Box[]=[];
  ctx.clearRect(0,0,width,height);
  for (const p of points) {
    p.px=view.x+p.x*view.k; p.py=view.y+p.y*view.k;
    if(p.px>=0&&p.px<=width&&p.py>=0&&p.py<=height)visible.push(p);
  }
  ctx.lineJoin="round";ctx.lineCap="round";
  const focus=hover??center;
  const lit=new Set<Point>();
  const visibleSet=new Set(visible);
  const paths=new Map<string,Path2D>();
  for(const {a,b,length,kind,level} of edges){
    if(Math.max(a.px,b.px)<0||Math.max(a.py,b.py)<0||Math.min(a.px,b.px)>width||Math.min(a.py,b.py)>height) continue;
    const hot=a===focus||b===focus;
    if(hot)lit.add(a===focus?b:a);
    const both=visibleSet.has(a)&&visibleSet.has(b);
    // Suppress long-distance through traffic while reading the local stops.
    if (scale>.7 && !both && (level===2 || (level===1 && length*view.k>width*.88)) && !(hover && hover!==center && hot)) continue;
    if (level===0 && scale>.7 && !both && length*view.k>width*.4 && !hot)continue;
    const detailed=level===3 || (hot && focus!==center && both);
    const active=detailed||level===2;
    const crossing=!visibleSet.has(a)&&!visibleSet.has(b);
    if(!active && crossing && length*view.k>width*.75)continue;
    if(!active && !level && length>1150 && scale>.5)continue;
    const color=relationColors[kind];
    const key=detailed?'3'+color:active?'2'+color:level?'1'+color:'0'+color;
    let path=paths.get(key);
    if(!path){path=new Path2D();paths.set(key,path)}
    if(level===3) branch(path,center,a===center?b:a);
    else track(path,a,b);
  }
  for(let level=0;level<=3;level++)for(const [key,path] of paths){
    if(Number(key[0])!==level)continue;
    ctx.globalAlpha=opacity*[scale < .65 ? .22 : .12,.28,.48,1][level];
    ctx.lineWidth=[Math.min(1.8,scale*2),Math.min(2.6,scale*3),Math.min(2.7,scale*4),Math.min(4.5,scale*5.5)][level];
    if(level===3 && scale>.55){
      const size=ctx.lineWidth;
      ctx.strokeStyle='#100e0d';ctx.lineWidth=size+3;ctx.stroke(path);ctx.lineWidth=size;
    }
    ctx.strokeStyle=key.slice(1);ctx.stroke(path);
  }
  ctx.globalAlpha=opacity;
  visible.sort((a,b)=>priority(b)-priority(a));
  function priority(p:Point){return p===center?10000:p===hover?9000:p.pin?8000:lit.has(p)?7000:p.relation?6000:0}
  for(let i=visible.length-1;i>=0;i--){
    const p=visible[i], main=p===center||p===hover;
    const color=p.relation?relationColors[p.relation]:'#a28c7d';
    const important=p.pin||lit.has(p)||p.relation;
    const r=main?10:important?6:p.degree>10?3.8:2.4;
    if(main){
      ctx.beginPath();ctx.arc(p.px,p.py,18,0,tau);
      ctx.fillStyle="#ff64242b";ctx.fill();
      ctx.strokeStyle="#ff864480";ctx.lineWidth=1;ctx.stroke();
    }
    ctx.globalAlpha=opacity*(main||important?1:.64);
    ctx.beginPath();ctx.arc(p.px,p.py,Math.max(main?5:1,r*Math.min(1.15,Math.sqrt(scale))),0,tau);
    ctx.fillStyle=main?'#ff6424':important?'#fff6e8':'#100e0d';ctx.fill();
    ctx.strokeStyle=main?'#17100d':color;
    ctx.lineWidth=main?2:important?3:1.4;ctx.stroke();
    if(main) {
      ctx.beginPath();ctx.arc(p.px,p.py,3.5,0,tau);
      ctx.fillStyle="#fff7ea";ctx.fill();
    }
  }
  ctx.globalAlpha=opacity;
  ctx.textAlign="center";ctx.textBaseline="middle";
  const mobile=width<510;
  const max=Math.max(12,Math.floor(width*height/12000));
  const importantPoints=visible.filter(p=>priority(p));
  for(const p of visible){
    if(boxes.length>=max)break;
    const selected=p===center, prominent=selected||p===hover, near=!!priority(p);
    const inCore = mobile || (p.px>width*.12 && p.px<width*.88 && p.py>height*.15 && p.py<height*.85);
    if(scene.neighbors.length && !near && scale>.72 && inCore && Math.hypot(view.x-width/2,view.y-height/2)<80)continue;
    const size=selected?(mobile?16:21):near?(mobile?12:16):12;
    const count=!!p.count && !prominent && !!p.pin && scale>=.84 && width>=550;
    const extra=prominent?16:count?26:0;
    ctx.font=(near?'600 ':'450 ')+size+'px "Helvetica Neue",Arial,sans-serif';
    const w=Math.min(ctx.measureText(p.genre.name).width+12+extra, prominent?width*.52:near?width*.37:140);
    const h=size+(prominent?14:10);
    const x=Math.max(4,Math.min(width-w-4,p.px-w/2));
    for(const side of [-1,1]){
      const gap=prominent?20:9;
      const y=p.py+(side===-1?-h-gap:gap);
      if(y<55||y+h>height-55||boxes.some(b=>x<b.x+b.w+4&&x+w+4>b.x&&y<b.y+b.h+2&&y+h+2>b.y))continue;
      if(!prominent && importantPoints.some(q=>q!==p&&q.px>x-7&&q.px<x+w+7&&q.py>y-6&&q.py<y+h+6))continue;
      const ty=y+h/2, tx=x+(w-(count?extra:0))/2;
      if(prominent){
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x,y,w,h,8);
        else ctx.rect(x,y,w,h);
        ctx.fillStyle=selected?"#ff783d":"#fff4de";
        ctx.fill();
        ctx.fillStyle="#1b110c";
      } else {
        ctx.lineWidth=6;ctx.strokeStyle="#100e0d";
        ctx.strokeText(p.genre.name,tx,ty,w-10-extra);
        ctx.fillStyle=near?"#fff5e9":"#ac998c";
      }
      ctx.fillText(p.genre.name,tx,ty,w-10-extra);
      if(count){
        ctx.font='500 12px monospace';
        ctx.fillStyle=p.pin!.color;
        ctx.strokeText(String(p.count),x+w-14,ty,24);
        ctx.fillText(String(p.count),x+w-14,ty,24);
      }
      boxes.push({x,y,w,h,point:p});break;
    }
  }
  ctx.globalAlpha=1;
  return (x:number,y:number,radius=11)=>{
    const label=boxes.find(b=>x>=b.x&&x<=b.x+b.w&&y>=b.y&&y<=b.y+b.h);
    if(label)return label.point;
    let best:Point|undefined,distance=radius;
    for(const p of visible){
      const d=Math.hypot(p.px-x,p.py-y);
      if(d<distance){best=p;distance=d}
    }
    return best;
  };
}
