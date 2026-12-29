import { useLayoutEffect, useRef, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import { select } from "d3-selection";
import { zoom, zoomIdentity, zoomTransform, type ZoomTransform } from "d3-zoom";
import "d3-transition";
import { useReducedMotion } from "motion/react";
import { Focus, Minus, Orbit, Plus, Scan, Search, X } from "lucide-react";
import { buildScene, paint, relationColors, type Point } from "./atlas";
import { genrePath, type Genre } from "./catalog";
import type { Network } from "./explore";
import "./GenreMap.css";

type Action = "in" | "out" | "center" | "overview";

function useAtlas(canvas: RefObject<HTMLCanvasElement>, genre: Genre, groups: Network, choose: (genre: Genre) => void) {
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
    let overview = .2;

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
    function center(all: boolean, instant = false) {
      if (!scene) return;
      const { center, zoom, width, height } = scene;
      const view = zoomIdentity.translate(width / 2, height / 2);
      moveTo(all ? view.scale(overview) : view.scale(zoom).translate(-center.x, -center.y), instant);
    }
    function resize() {
      const width = el.clientWidth, height = el.clientHeight;
      if (!width || !height || (width === scene?.width && height === scene?.height)) return;
      const instant = !el.width || el.width !== Math.round(width * deviceScale) || el.height !== Math.round(height * deviceScale);
      el.width = Math.round(width * deviceScale);
      el.height = Math.round(height * deviceScale);
      ctx.setTransform(deviceScale, 0, 0, deviceScale, 0, 0);
      overview = Math.max(.05, Math.min((height - 144) / 2900, (width - 36) / 3000, .4));
      scene = buildScene(genre, groups, width, height);
      behavior.extent([[0, 0], [width, height]]).scaleExtent([overview, 5])
        .translateExtent([[-1650, -1650], [1650, 1650]]);
      center(false, instant);
      draw();
    }
    behavior.on("zoom.atlas", () => { hover = undefined; draw(); });
    target.call(behavior).on("dblclick.zoom", null);
    control.current = action => {
      if (action === "overview" || action === "center") center(action === "overview");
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
      const point = at(e);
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
      if (point === scene.center) center(false);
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
  }, [canvas, genre, groups, reduce]);
  return control;
}

export default function GenreMap({ genre, groups, search, close }: {
  genre: Genre; groups: Network; search: () => void; close?: () => void;
}) {
  const navigate = useNavigate();
  const canvas = useRef<HTMLCanvasElement>(null);
  const control = useAtlas(canvas, genre, groups, next => {
    close?.();
    navigate(genrePath(next));
  });
  return <div className="atlas" role="region" aria-label="风格地图">
    <canvas ref={canvas} role="img" aria-label={genre.name + " 的风格地图。用搜索选择任意风格，或通过谱系链接浏览。"}/>
    <div className="atlas-top">
      <h1><Orbit size={20}/>风格地图</h1>
      <button onClick={search} aria-haspopup="dialog"><Search size={16}/>搜索风格</button>
      {close && <button className="atlas-close" onClick={close} aria-label="收起风格地图"><X size={18}/></button>}
    </div>
    <div className="atlas-legend">
      {["分支", "融合", "影响", "关联"].map(kind => <span key={kind}><i style={{ background: relationColors[kind] }}/>{kind}</span>)}
    </div>
    <div className="atlas-tools">
      <button aria-label="聚焦当前风格" title="聚焦当前风格" onClick={() => control.current("center")}><Focus size={17}/></button>
      <button aria-label="查看全图" title="查看全图" onClick={() => control.current("overview")}><Scan size={17}/></button>
      <button aria-label="放大" title="放大" onClick={() => control.current("in")}><Plus size={18}/></button>
      <button aria-label="缩小" title="缩小" onClick={() => control.current("out")}><Minus size={18}/></button>
    </div>
  </div>;
}
