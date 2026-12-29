import { useRef, useState, type PointerEvent } from "react";

export default function SplitHandle() {
  const [value, setValue] = useState(50);
  const start = useRef<number | null>(null);
  function resize(handle: HTMLElement, ratio: number) {
    const parent = handle.parentElement!;
    const lower = Math.max(32, 38000 / parent.clientWidth);
    const upper = Math.min(68, 100 - 38000 / parent.clientWidth);
    const next = Math.min(upper, Math.max(lower, ratio));
    parent.style.setProperty("--split", next+"%");
    setValue(Math.round(next));
  }
  function drag(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
    resize(event.currentTarget, (event.clientX-bounds.left)*100/bounds.width);
  }
  return <div className="gx-handle" role="separator" tabIndex={0} aria-label="调整地图宽度"
    aria-orientation="vertical" aria-valuenow={value} aria-valuemin={32} aria-valuemax={68}
    aria-valuetext={`地图宽度 ${value}%`}
    onPointerDown={event=>{
      if (event.button!==0) return;
      start.current=value;
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={drag}
    onPointerCancel={event=>resize(event.currentTarget,start.current??value)}
    onDoubleClick={e=>resize(e.currentTarget,50)}
    onKeyDown={e=>{
      const widths: Record<string,number> = {ArrowLeft:value-2,ArrowRight:value+2,Enter:50,Home:32,End:68};
      if (widths[e.key]===undefined) return;
      e.preventDefault();
      resize(e.currentTarget,widths[e.key]);
    }} title="拖动调整宽度，双击恢复对半"><i/></div>;
}
