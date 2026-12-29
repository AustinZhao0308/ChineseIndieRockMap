import { useLayoutEffect, useRef, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import { select } from "d3-selection";
import { zoom, zoomIdentity, zoomTransform, type ZoomTransform } from "d3-zoom";
import "d3-transition";
import { useReducedMotion } from "motion/react";
import { Check, Focus, Minus, Orbit, Plus, Search } from "lucide-react";
import { buildScene, paint, relationColors, type Point } from "./atlas";
import { genrePath, type Genre } from "./catalog";
import { connections, type Network } from "./explore";
import "./GenreMap.css";

type Action = "in" | "out" | "center";

function useAtlas(canvas: RefObject<HTMLCanvasElement>, genre: Genre, groups: Network, all: boolean, choose: (genre: Genre) => void) {
  const reduce = useReducedMotion();
  const control = useRef<(action: Action) => void>(() => {});
  const onSelect = useRef(choose);
  useLayoutEffect(() => { onSelect.current = choose; });

  useLayoutEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!ctx || !el) return;
    const target = select(el);
    const behavior = zoom<HTMLCanvasElement, unknown>().clickDistance(4).duration(reduce ? 0 : 280);
    const deviceScale = Math.min(window.devicePixelRatio || 1, 2);
    let frame = 0, hover: Point | undefined;
    let scene: ReturnType<typeof buildScene>;
    let hit: ReturnType<typeof paint> | undefined;


    function draw() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (scene) hit = paint(ctx, scene, zoomTransform(el), hover);
      });
    }
    function moveTo(view: ZoomTransform, instant = false) {
      target.interrupt();
      if (instant || reduce) target.call(behavior.transform, view);
      else target.transition().duration(370).call(behavior.transform, view);
    }
    function center(instant = false) {
      if (!scene) return;
      const { center, zoom, width, height } = scene;
      const view = zoomIdentity.translate(width / 2, height / 2);
      moveTo(view.scale(zoom).translate(-center.x, -center.y), instant);
    }
    function resize() {
      const width = el.clientWidth, height = el.clientHeight;
      if (!width || !height || (width === scene?.width && height === scene?.height)) return;
      const previous = scene;
      const view = zoomTransform(el);
      el.width = Math.round(width * deviceScale);
      el.height = Math.round(height * deviceScale);
      ctx.setTransform(deviceScale, 0, 0, deviceScale, 0, 0);
      scene = buildScene(genre, groups, width, height, !all);
      const xs = scene.points.map(p=>p.x), ys = scene.points.map(p=>p.y);
      const span = Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));
      const minZoom = Math.min(width,height)*.9/Math.max(span, 180);
      behavior.extent([[0, 0], [width, height]]).scaleExtent([minZoom, 6])
        .translateExtent([[Math.min(...xs)-180,Math.min(...ys)-180],[Math.max(...xs)+180,Math.max(...ys)+180]]);
      if (previous) {
        const ratio = scene.zoom / previous.zoom;
        moveTo(zoomIdentity.translate(width/2+(view.x-previous.width/2)*ratio,
          height/2+(view.y-previous.height/2)*ratio).scale(view.k*ratio),true);
      } else center(true);
      draw();
    }
    behavior.on("zoom.atlas", () => { hover = undefined; draw(); });
    target.call(behavior).on("dblclick.zoom", null);
    control.current = action => {
      if (action === "center") center();
      else {
        target.interrupt();
        const factor = action === "in" ? 1.55 : 1 / 1.55;
        if (reduce) target.call(behavior.scaleBy, factor);
        else target.transition().duration(190).call(behavior.scaleBy, factor);
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    const at = (e: MouseEvent, r?: number) => {
      const bounds = el.getBoundingClientRect();
      return hit?.(e.clientX - bounds.left, e.clientY - bounds.top, r);
    };
    const hoverAt = (e: MouseEvent) => {
      if (e.buttons) return;
      const point = at(e,7);
      if (hover !== point) {
        hover = point;
        el.style.cursor = hover ? "pointer" : "grab";
        draw();
      }
    };
    const leave = () => { hover = undefined; draw(); };
    const activate = (e: MouseEvent) => {
      const point = at(e, 14);
      if (!point || e.defaultPrevented) return;
      if (point === scene.center) center();
      else onSelect.current(point.genre);
    };
    el.addEventListener("mousemove", hoverAt);
    el.addEventListener("mouseleave", leave);
    el.addEventListener("click", activate);
    return () => {
      observer.disconnect();
      el.removeEventListener("mousemove", hoverAt);
      el.removeEventListener("mouseleave", leave);
      el.removeEventListener("click", activate);
      target.interrupt().on(".zoom", null);
      behavior.on(".atlas", null);
      cancelAnimationFrame(frame);
    };
  }, [canvas, genre, groups, reduce, all]);
  return control;
}

export default function GenreMap({ genre, groups, search, all, toggle }: {
  all: boolean; toggle: () => void;
  genre: Genre; groups: Network; search: () => void;
}) {
  const navigate = useNavigate();
  const canvas = useRef<HTMLCanvasElement>(null);
  const isolated = !all && groups.has(genre.name) &&
    !Object.values(connections(genre.name, groups)).some(rows => rows.some(row => groups.has(row.genre.name)));
  const control = useAtlas(canvas, genre, groups, all, next => {
    navigate(genrePath(next) + (all ? "?view=all" : ""));
  });
  return <div className="atlas" role="region" aria-label="风格地图">
    <canvas ref={canvas} role="img" aria-label={genre.name + " 的风格地图。拖动、缩放或搜索风格。"}/>
    <div className="atlas-top">
      <h1><Orbit size={20}/>风格线路</h1>
      <button className="atlas-filter" aria-pressed={!all} onClick={toggle}>
        <span>{!all && <Check size={12} strokeWidth={3}/>}</span>只看有乐队的风格
      </button>
      <button onClick={search} aria-label="搜索风格" aria-haspopup="dialog"><Search size={16}/><span>搜索风格</span></button>
    </div>
    {isolated && <p className="atlas-hint">当前筛选下没有相连的风格，可关闭筛选查看。</p>}
    <div className="atlas-legend">
      {["分支", "融合", "影响", "关联"].map(kind => <span key={kind}><i style={{ background: relationColors[kind] }}/>{kind==="分支"?"子风格":kind}</span>)}
    </div>
    <div className="atlas-tools">
      <button aria-label="聚焦当前风格" title="聚焦当前风格" onClick={() => control.current("center")}><Focus size={17}/></button>
      <button aria-label="放大" title="放大" onClick={() => control.current("in")}><Plus size={18}/></button>
      <button aria-label="缩小" title="缩小" onClick={() => control.current("out")}><Minus size={18}/></button>
    </div>
  </div>;
}
