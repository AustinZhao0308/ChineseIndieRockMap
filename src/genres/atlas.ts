import { genres, type Genre } from "./catalog";
import { connections, type Network } from "./explore";
import positions from "./positions.json";
import relations from "./relations.json";

const coords: Record<string, number[]> = positions;
export const relationColors: Record<string, string> = {
  "分支": "#ff8044", "融合": "#7edac7", "影响": "#e8c590",
  "场景": "#c6b0ec", "地域": "#c6b0ec", "关联": "#c6b0ec",
};
const degree = new Map<string, number>();
for (const [a, , b] of relations) {
  for (const name of [a, b]) degree.set(name, (degree.get(name) ?? 0) + 1);
}

export function buildScene(current: Genre, groups: Network, width: number, height: number) {
  // Global coordinates are precomputed once. Spread just the nearest
  // neighbours in a lens at reading zoom so dense clusters stay tappable.
  const zoom = Math.min(1.15, Math.max(.65, width / 880));
  const [x, y] = coords[current.name];
  const { parents, children } = connections(current.name, groups);
  const unique = new Map([...parents, ...children].map(row => [row.genre.name, row]));
  const limit = Math.max(3, Math.min(4, Math.floor((height - 145) / 82), Math.floor(width / 106)));
  const near = [...unique.values()].sort((a, b) =>
    Number(groups.has(b.genre.name)) - Number(groups.has(a.genre.name))).slice(0, limit * 2);
  const pins = new Map<string, { color: string; x: number; y: number }>();
  // Distribute neighbouring nodes along two arcs. Keep their relative order
  // from the global graph to make zooming out easier to follow.
  near.sort((a, b) => coords[a.genre.name][0] - coords[b.genre.name][0]);
  const half = Math.ceil(near.length / 2);
  for (const side of [-1, 1]) {
    const row = side < 0 ? near.slice(0, half) : near.slice(half);
    row.sort((a, b) => coords[a.genre.name][1] - coords[b.genre.name][1]);
    row.forEach(({ genre, kind }, i) => {
      const angle = row.length === 1 ? side * .31 : (i / (row.length - 1) - .5) * (row.length > 3 ? 2.48 : 1.7);
      const r = .94;
      const dx = (Math.cos(angle) * .245 * r + .096) * width;
      const dy = Math.sin(angle) * (height - 160) * .425;
      pins.set(genre.name, { x: x + side * dx / zoom, y: y + dy / zoom, color: relationColors[kind] });
    });
  }
  const points = genres.map(genre => {
    const [x, y] = coords[genre.name];
    const n = degree.get(genre.name) ?? 0;
    const count = groups.get(genre.name)?.length ?? 0;
    return { genre, x, y, px: 0, py: 0, count, degree: n, pin: pins.get(genre.name), relation: unique.get(genre.name)?.kind };
  }).sort((a, b) => (b.degree + b.count * 2) - (a.degree + a.count * 2));
  const lookup = new Map(points.map(point => [point.genre.name, point]));
  const neighbors = points.filter(p => p.pin);
  return { points, neighbors, center: lookup.get(current.name)!, zoom, width, height };
}

type Scene = ReturnType<typeof buildScene>;
export type Point = Scene["points"][number];
type View = { x: number; y: number; k: number };
type Box = { x: number; y: number; w: number; h: number; point: Point };
const tau = 2 * Math.PI;
function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.moveTo(x + r, y);
  ctx.arc(x, y, r, 0, tau);
}

// Use a single canvas for the 2,240 points. Labels have hit areas, and the
// same neighbours are available as ordinary links in the adjacent detail.
export function paint(ctx: CanvasRenderingContext2D, scene: Scene, view: View, hover?: Point) {
  const { center, width, height } = scene;
  const { k } = view;
  const focus = Math.min(1, Math.max(0, (k / scene.zoom - .5) * 2));
  const boxes: Box[] = [];
  const visible: Point[] = [];
  ctx.clearRect(0, 0, width, height);
  const project = (p: Point) => {
    p.px = view.x + (p.x + (p.pin ? (p.pin.x - p.x) * focus : 0)) * k;
    p.py = view.y + (p.y + (p.pin ? (p.pin.y - p.y) * focus : 0)) * k;
    return p.px >= 0 && p.py >= 0 && p.px <= width && p.py <= height;
  };
  const inFrame = project(center);
  const pins = scene.neighbors.filter(project);
  // Only draw a line when both ends of the selected relationship are on screen.
  // When panned away or zoomed out, the unlinked overview stays navigable.
  const detail = inFrame && pins.length > 0 && focus > .65;
  if (detail) {
    visible.push(center, ...pins);
    for (const p of pins) {
      const dx = p.px - center.px, dy = p.py - center.py;
      ctx.beginPath();
      ctx.moveTo(center.px, center.py);
      ctx.quadraticCurveTo(center.px + .5 * dx - .11 * dy, center.py + .5 * dy + .11 * dx, p.px, p.py);
      ctx.strokeStyle = p === hover ? p.pin!.color : "#494643";
      ctx.lineWidth = p === hover ? 1.6 : 1;
      ctx.stroke();
    }
  } else {
    for (const p of scene.points) if (project(p)) visible.push(p);
  }
  for (const p of visible) {
    const selected = p === center;
    const accent = selected || p === hover;
    const color = selected ? "#ff7537" : p === hover ? "#ffffff" : detail ? p.pin!.color : p.count ? "#e5c9b9" : "#686461";
    const size = selected ? 8 : accent ? 6 : detail ? 4.5 : Math.min(4, 1 + Math.sqrt(p.count + p.degree) * .28);
    ctx.beginPath();
    circle(ctx, p.px, p.py, size);
    ctx.fillStyle = color;
    ctx.fill();
    if (accent) {
      ctx.beginPath();
      circle(ctx, p.px, p.py, size + 5);
      ctx.strokeStyle = color + "72";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  const prominent = visible.filter(p => p === center || p === hover || (p.pin && focus > .65));
  function label(point: Point, size: number, color: string, force = false) {
    const active = !detail && point === hover;
    const text = point.genre.name + (active && point.count ? "  ·  " + point.count + " 支" : "");
    const weight = size >= 18 ? 750 : size >= 13 ? 600 : 500;
    ctx.font = weight + " " + size + 'px -apple-system, "Helvetica Neue", Arial, sans-serif';
    // Hovering over a small label must not move it out from under the cursor.
    const top = point.py + (point === center ? 23 : point.pin && focus > .65 && width > 540 ? 10 : 6);
    const caption = detail && point.count ? point.count + " 支乐队" : "";
    const h = size + 10 + (caption ? 18 : 0);
    // Slide the label beside the mobile controls instead of dropping it.
    const available = width <= 490 && top + h > height - 208 ? width * .95 - 47 : width;
    const w = Math.min(available - 14, Math.max(caption ? 68 : 0, ctx.measureText(text).width + 14));
    const centerX = Math.min(available - w / 2 - 4, Math.max(w / 2 + 4, point.px));
    const x = centerX - w / 2;
    if (!force && (top < 65 || top + h > height - 65 ||
      point.px > available ||
      boxes.some(b => x < b.x + b.w + 4 && x + w + 4 > b.x && top < b.y + b.h && top + h > b.y) ||
      prominent.some(p => p !== point && p.px > x - 12 && p.px < x + w + 12 &&
        p.py > top - 14 && p.py < top + h + 14))) return;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.strokeStyle = "#111110";
    ctx.lineJoin = "round";
    ctx.lineWidth = 7;
    ctx.strokeText(text, centerX, top + size / 2 + 5, w - 10);
    ctx.fillStyle = color;
    ctx.fillText(text, centerX, top + size / 2 + 5, w - 10);
    if (caption) {
      ctx.font = '12px -apple-system, "Helvetica Neue", Arial, sans-serif';
      ctx.strokeText(caption, centerX, top + h - 8);
      ctx.fillStyle = point === center ? "#ff905e" : "#aaa6a2";
      ctx.fillText(caption, centerX, top + h - 8);
    }
    boxes.push({ x, y: top, w, h, point });
  }
  if (hover && hover !== center) label(hover, 15, "#ffffff", true);
  if (visible.includes(center)) label(center, width > 520 ? 24 : 19, "#ffffff", !hover || hover === center);
  for (const p of visible) {
    if (p === hover || p === center || !p.pin || focus < .65) continue;
    label(p, width > 540 ? 15 : 13, "#eeeae6");
  }
  const max = detail ? 0 : Math.max(8, Math.floor(width * height / 23000));
  for (const p of visible) {
    if (boxes.length >= max) break;
    if (p === center || p === hover || (p.pin && focus >= .65)) continue;
    if (prominent.some(other => Math.abs(p.px - other.px) < 68 && Math.abs(p.py - other.py) < 47)) continue;
    label(p, k < .5 ? 11 : 12, p.count ? "#c9b5a6" : "#a69c95");
  }
  return (x: number, y: number, radius = 10) => {
    const hit = boxes.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    if (hit) return hit.point;
    const node = prominent.find(p => (p === center || p.pin) && Math.hypot(x - p.px, y - p.py) <= (detail ? 21 : radius));
    if (node) return node;
    let best: Point | undefined, distance = radius;
    for (const p of visible) {
      const r = Math.hypot(p.px - x, p.py - y);
      if (r < distance) { distance = r; best = p; }
    }
    return best;
  };
}
