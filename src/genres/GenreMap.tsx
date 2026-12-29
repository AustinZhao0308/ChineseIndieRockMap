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
  const lastScene = useRef<ReturnType<typeof buildScene> | null>(null);
  useLayoutEffect(() => { onSelect.current = choose; });

  useLayoutEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!ctx || !el) return;
    const target = select(el);
    const behavior = zoom<HTMLCanvasElement, unknown>().clickDistance(4).duration(reduce ? 0 : 280);
    // D3's default fly-to changes magnification even with equal endpoint scales.
    behavior.interpolate((a, b) => t => [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ]);
    const deviceScale = Math.min(window.devicePixelRatio || 1, 2);
    let frame = 0, hover: Point | undefined;
    let fading: { image: HTMLCanvasElement; x: number; y: number; alpha: number } | undefined;
    let pendingResize = false;
    let scene: ReturnType<typeof buildScene>;
    let hit: ReturnType<typeof paint> | undefined;


    function draw() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!scene) return;
        if (pendingResize && !fading) {
          pendingResize = false;
          resize(true);
        }
        const view = zoomTransform(el);
        hit = paint(ctx, scene, view, hover, 1 - (fading?.alpha ?? 0));
        if (fading) {
          ctx.globalAlpha = fading.alpha;
          ctx.drawImage(fading.image, view.x - fading.x, view.y - fading.y, scene.width, scene.height);
          ctx.globalAlpha = 1;
        }
      });
    }
    function moveTo(view: ZoomTransform, instant = false) {
      target.interrupt();
      if (instant || reduce) target.call(behavior.transform, view);
      else target.transition().duration(360).call(behavior.transform, view)
        .tween("layout", () => t => {
          if (fading) fading.alpha = 1 - t;
        })
        .on("end.layout interrupt.layout cancel.layout", () => { fading = undefined; draw(); });
    }
    function center(instant = false, scale = scene.zoom) {
      if (!scene) return;
      const { center, width, height } = scene;
      const view = zoomIdentity.translate(width / 2, height / 2);
      moveTo(view.scale(scale).translate(-center.x, -center.y), instant);
    }
    function resize(keepScale = false) {
      const width = el.clientWidth, height = el.clientHeight;
      if (!width || !height || (width === scene?.width && height === scene?.height)) return;
      // The results pane can change the viewport mid-pan. Let CSS size the
      // canvas until the transition settles instead of interrupting D3.
      if (fading) {
        pendingResize = true;
        return;
      }
      const previous = scene ?? lastScene.current;
      const switching = previous && previous.center.genre !== genre;
      const station = switching && previous.points.find(p => p.genre === genre);
      const animate = station && !reduce;
      const view = zoomTransform(el);
      if (animate) {
        // One snapshot keeps the previous layout moving with the selected stop
        // without redrawing a second network on every frame.
        const image = document.createElement("canvas");
        image.width = el.width;
        image.height = el.height;
        const copy = image.getContext("2d");
        if (copy) {
          copy.drawImage(el, 0, 0);
          const [x, y] = view.apply([station.x, station.y]);
          // The previous bitmap may already be stretched to a new CSS size.
          fading = { image, x: x * width / previous.width, y: y * height / previous.height, alpha: 1 };
        }
      }
      if (el.width !== Math.round(width * deviceScale)) el.width = Math.round(width * deviceScale);
      if (el.height !== Math.round(height * deviceScale)) el.height = Math.round(height * deviceScale);
      ctx.setTransform(deviceScale, 0, 0, deviceScale, 0, 0);
      scene = buildScene(genre, groups, width, height, !all);
      lastScene.current = scene;
      const xs = scene.points.map(p=>p.x), ys = scene.points.map(p=>p.y);
      const span = Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));
      const minZoom = Math.min(width,height)*.9/Math.max(span, 180);
      behavior.extent([[0, 0], [width, height]]).scaleExtent([minZoom, 6])
        .translateExtent([[Math.min(...xs)-180,Math.min(...ys)-180],[Math.max(...xs)+180,Math.max(...ys)+180]]);
      if (switching) {
        if (fading) {
          // Search can target a station well outside the current viewport.
          const distance = Math.hypot(fading.x-width/2, fading.y-height/2);
          const fraction = Math.min(1, Math.max(width,height) / Math.max(1,distance));
          fading.x = width/2 + (fading.x-width/2)*fraction;
          fading.y = height/2 + (fading.y-height/2)*fraction;
          moveTo(zoomIdentity.translate(fading.x, fading.y).scale(view.k), true);
        }
        center(!fading, view.k);
      } else if (previous) {
        const ratio = keepScale ? 1 : scene.zoom / previous.zoom;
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
    const observer = new ResizeObserver(() => resize());
    observer.observe(el);
    resize();
    const at = (e: MouseEvent, r?: number) => {
      const bounds = el.getBoundingClientRect();
      if (!bounds.width || !bounds.height || !scene) return;
      return hit?.((e.clientX - bounds.left) * scene.width / bounds.width,
        (e.clientY - bounds.top) * scene.height / bounds.height, r);
    };
    const hoverAt = (e: MouseEvent) => {
      if (e.buttons || fading) return;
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
      if (point === scene.center) center(false, zoomTransform(el).k);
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
