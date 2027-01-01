import {useLayoutEffect, useRef, useState, type PointerEvent} from "react";
import {ChevronLeft,ChevronRight,Minus,Plus,X} from "lucide-react";
import {useBodyScrollLock} from "../hooks/useBodyScrollLock";
import {useLocation} from "react-router-dom";
import {useSession} from "../hooks/useSession";

type Gallery = { urls:string[]; index:number; title:string };
const eventName="catbeer:artwork";
export function viewArtwork(input:string|string[],index=0,title="图片") {
  const urls=typeof input==="string"?[input]:input;
  if(urls[index]) window.dispatchEvent(new CustomEvent<Gallery>(eventName,{detail:{urls,index,title}}));
}

export function viewInlineArtwork(e: React.MouseEvent<HTMLElement>) {
  if (!(e.target instanceof HTMLImageElement)) return;
  e.preventDefault();
  const images = Array.from(e.currentTarget.querySelectorAll("img"));
  viewArtwork(images.map(i => i.src), images.indexOf(e.target), e.target.alt || "文章配图");
}

export default function ArtworkViewer(){
  const [gallery,set]=useState<Gallery>();
  const {key}=useLocation();
  // Revoking a private object URL does not clear a decoded image that is
  // already open. Dismiss it before painting a different account's UI.
  const {appToken,adminToken}=useSession();
  useLayoutEffect(()=>{
    set(undefined);
    const open=(e:Event)=>set((e as CustomEvent<Gallery>).detail);
    window.addEventListener(eventName,open);
    return ()=>window.removeEventListener(eventName,open);
  },[key,appToken,adminToken]);
  return gallery?<Viewer {...gallery} close={()=>set(undefined)}/>:null;
}

type Point={x:number;y:number};
const initial={x:0,y:0,scale:1};
const clamp=(v:number,max:number)=>Math.min(max,Math.max(-max,v));
function Viewer({urls,index,title,close}:Gallery & {close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const image=useRef<HTMLImageElement>(null);
  const [page,select]=useState(index);
  const [failed,fail]=useState(false);
  const [transform,render]=useState(initial);
  const position=useRef(initial);
  const pointers=useRef(new Map<number,Point>());
  const origin=useRef<Point|undefined>(undefined);
  const backdrop=useRef(false);
  const tap=useRef<(Point & { timer:number }) | undefined>(undefined);
  const [hidden,hide]=useState(false);
  const [smooth,animateZoom]=useState(false);
  function cancelTap(){
    clearTimeout(tap.current?.timer);
    tap.current=undefined;
  }
  useBodyScrollLock(true);
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    const reset=()=>{ cancelTap(); move(initial); };
    window.addEventListener("resize",reset);
    return ()=>{cancelTap();window.removeEventListener("resize",reset);el.close()};
  },[]);
  function move(next:typeof initial,animated=false){
    animateZoom(animated);
    const img=image.current;
    const dx=Math.max(0,((img?.width??0)*next.scale-innerWidth)/2);
    const dy=Math.max(0,((img?.height??0)*next.scale-innerHeight)/2);
    position.current={scale:next.scale,x:clamp(next.x,dx),y:clamp(next.y,dy)};
    render(position.current);
  }
  function zoom(by:number,x=innerWidth/2,y=innerHeight/2,animated=true){
    const t=position.current, scale=Math.max(1,Math.min(5,t.scale*by));
    move({scale,x:t.x+(x-innerWidth/2-t.x)*(1-scale/t.scale),y:t.y+(y-innerHeight/2-t.y)*(1-scale/t.scale)},animated);
  }
  function step(delta:number){
    if(!urls[page+delta])return;
    cancelTap();move(initial);fail(false);select(page+delta);
  }
  function drag(e:PointerEvent){
    const points=pointers.current, prev=points.get(e.pointerId);
    if(!prev)return;
    const x=e.clientX,y=e.clientY;
    points.set(e.pointerId,{x,y});
    const other=[...points].find(([id])=>id!==e.pointerId)?.[1];
    if(other){
      const dist=(a:number,b:number)=>Math.max(1,Math.hypot(other.x-a,other.y-b));
      zoom(dist(x,y)/dist(prev.x,prev.y),(x+other.x)/2,(y+other.y)/2,false);
    }else if(position.current.scale>1){
      const t=position.current;
      move({...t,x:t.x+x-prev.x,y:t.y+y-prev.y});
    }
  }
  function end(e:PointerEvent){
    pointers.current.delete(e.pointerId);
    const start=origin.current;
    origin.current=undefined;
    if(!start||e.type==="pointercancel"){cancelTap();return;}
    const x=e.clientX-start.x,y=e.clientY-start.y;
    const previous=tap.current;
    cancelTap();
    if(Math.hypot(x,y)<8){
      if(backdrop.current && position.current.scale===1){close();return;}
      const nearby=previous && Math.hypot(previous.x-e.clientX,previous.y-e.clientY)<38;
      if(e.pointerType==="mouse"){
        // A desktop double click should only zoom once.
        if(!nearby)zoom(position.current.scale>1?0.1:2.5,e.clientX,e.clientY);
      }else if(nearby){
        zoom(position.current.scale>1?0.1:2.5,e.clientX,e.clientY);
        return;
      }
      const touch=e.pointerType!=="mouse";
      tap.current={...start,timer:window.setTimeout(()=>{
        tap.current=undefined;
        if(touch)hide(v=>!v);
      },300)};
    }else if(position.current.scale===1){
      if(Math.abs(x)>55 && Math.abs(x)>Math.abs(y))step(x<0?1:-1);
      else if(y>95 && y>Math.abs(x))close();
    }
  }
  const control="cat-press size-11 grid place-items-center rounded-full bg-white/10 backdrop-blur-lg hover:bg-white/20 disabled:opacity-30";
  return <dialog ref={dialog} aria-label="查看大图" className="cat-viewer fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-black/95 text-white backdrop:bg-black" onCancel={close}
    onKeyDown={e=>{
      e.stopPropagation();
      cancelTap();hide(false);
      if(e.key==="ArrowLeft")step(-1);
      if(e.key==="ArrowRight")step(1);
      if(e.key==="+")zoom(1.5);
      if(e.key==="-")zoom(1/1.5);
    }}>
    <div className="absolute inset-0 grid place-items-center touch-none select-none overflow-hidden"
      onPointerDown={e=>{
        if(e.button!==0)return;
        backdrop.current=e.target===e.currentTarget;
        e.currentTarget.setPointerCapture(e.pointerId);
        const p={x:e.clientX,y:e.clientY};
        pointers.current.set(e.pointerId,p);
        if(pointers.current.size>1)cancelTap();
        origin.current=pointers.current.size===1?p:undefined;
      }} onPointerMove={drag} onPointerUp={end} onPointerCancel={end}
      onWheel={e=>zoom(e.deltaY>0?0.9:1.1,e.clientX,e.clientY,false)}>
      {failed?<span>图片加载失败</span>:<img key={page} ref={image} src={urls[page]} draggable={false}
        className={`block max-h-dvh max-w-full object-contain ${smooth?"zoom-step":""}`} alt={title} referrerPolicy="no-referrer" onError={()=>fail(true)}
        style={{cursor:transform.scale>1?"zoom-out":"zoom-in",transform:"translate("+transform.x+"px,"+transform.y+"px) scale("+transform.scale+")"}}/>}
    </div>
    <div data-chrome="" inert={hidden} className="absolute right-4 top-[calc(1rem+env(safe-area-inset-top))]">
      <button className={control} aria-label="关闭大图" onClick={close}><X size={21}/></button>
    </div>
    <div data-chrome="" inert={hidden} className="absolute inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] mx-auto flex w-fit items-center gap-2 rounded-full bg-black/60 p-1 text-sm tabular-nums">
      {urls.length>1&&<><button aria-label="上一张" className={control} disabled={!page} onClick={()=>step(-1)}><ChevronLeft/></button>
      <span aria-live="polite">{page+1} / {urls.length}</span>
      <button aria-label="下一张" className={control} disabled={page===urls.length-1} onClick={()=>step(1)}><ChevronRight/></button></>}
      <button aria-label="缩小" className={control} disabled={transform.scale<=1} onClick={()=>zoom(1/1.5)}><Minus size={19}/></button>
      <button aria-label="还原" className="min-h-11 min-w-11" onClick={()=>move(initial)}>{Math.round(transform.scale*100)}%</button>
      <button aria-label="放大" className={control} disabled={transform.scale>=5} onClick={()=>zoom(1.5)}><Plus size={19}/></button>
    </div>
  </dialog>
}
