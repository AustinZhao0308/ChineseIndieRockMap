import React, { memo, useEffect, useMemo, useRef } from "react";
import { geoMercator, geoPath, geoCentroid, type GeoPermissibleObjects } from "d3-geo";
import { select } from "d3-selection";
import { zoom as d3Zoom, zoomIdentity, zoomTransform, type ZoomTransform } from "d3-zoom";
import "d3-transition";
import { useReducedMotion } from "motion/react";
import { LocateFixed } from "lucide-react";
import chinaGeoJson from "../china.json";
import { Province } from "../data";

interface ChinaMapProps {
  onProvinceClick: (provinceId: string) => void;
  selectedProvinceId: string | null;
  provinceData: Record<string, Province>;
  theme?: 'light' | 'dark';
}

// Geography is independent of account, directory contents, pan and zoom.
const projection = geoMercator().scale(650).center([104, 38]).translate([400, 300]);
const pathGenerator = geoPath(projection);
const regions = chinaGeoJson.features.map(feature => {
  const geo = feature as GeoPermissibleObjects;
  return {
    name: feature.properties.name.replace(/(省|市|维吾尔自治区|壮族自治区|回族自治区|自治区|特别行政区)$/, ''),
    path: pathGenerator(geo) || "",
    center: geoCentroid(geo),
  };
});
const labels = [
  { name: '香港', coords: [114.1699, 22.3242] as [number, number], dx: 44, dy: 21 },
  { name: '澳门', coords: [113.5437, 22.1484] as [number, number], dx: 4, dy: 43 },
];

const palettes = {
  light: {
    background: '#f6f3ed', empty: '#ded8cd', emptyHover: '#cdc5b8',
    dataStart: [240, 213, 170], dataEnd: [184, 80, 47], active: '#d84b23',
    stroke: '#c6bcae', hoverStroke: '#8f7b6a', label: '#4a3c33', inactiveLabel: '#8d8378',
    atmosphere: 'radial-gradient(circle at 50% 50%, transparent 42%, rgba(133, 106, 79, 0.16) 100%)'
  },
  dark: {
    background: '#0a0502', empty: '#1a1a1a', emptyHover: '#222222',
    dataStart: [44, 16, 11], dataEnd: [115, 38, 0], active: '#ff4e00',
    stroke: '#333333', hoverStroke: '#555555', label: '#ffffff', inactiveLabel: '#888888',
    atmosphere: 'radial-gradient(circle at 50% 50%, transparent 40%, rgba(10, 5, 2, 0.8) 100%)'
  }
};

const ChinaMap: React.FC<ChinaMapProps> = ({ onProvinceClick, selectedProvinceId, provinceData, theme = 'dark' }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const mapRef = useRef<SVGGElement>(null);
  const colors = palettes[theme];
  const reduceMotion = useReducedMotion();
  const [moved, setMoved] = React.useState(false);
  const zoom = useMemo(() => d3Zoom<SVGSVGElement, unknown>()
    .scaleExtent([1, 4]).translateExtent([[0, 0], [800, 600]]).clickDistance(4), []);

  const counts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [name, province] of Object.entries(provinceData)) {
      const count = province.cities.reduce((n, c) => n + c.bands.length + (c.venues?.length ?? 0)
        + (c.rehearsalRooms?.length ?? 0) + (c.spots?.length ?? 0), 0);
      if (count) counts.set(name, count);
    }
    return counts;
  }, [provinceData]);
  const min = Math.min(...counts.values());
  const max = Math.max(...counts.values());

  // D3 owns these three transforms. A gesture never rebuilds React elements or paths.
  useEffect(() => {
    const svg = svgRef.current!;
    const map = mapRef.current!;
    const markers = map.querySelectorAll("[data-inverse-zoom]");
    let previous = zoomTransform(svg);
    zoom.duration(reduceMotion ? 0 : 250).on("zoom.map", ({ transform }: { transform: ZoomTransform }) => {
      // D3 still emits move events when dragging against the map bounds.
      if (previous.x === transform.x && previous.y === transform.y && previous.k === transform.k) return;
      map.setAttribute("transform", transform.toString());
      if (previous.k !== transform.k) {
        markers.forEach(marker => marker.setAttribute("transform", `scale(${1 / transform.k})`));
      }
      previous = transform;
    }).on("end.map", ({ transform }: { transform: ZoomTransform }) => {
      setMoved(transform.k !== 1 || transform.x !== 0 || transform.y !== 0);
    });
    const selection = select(svg).call(zoom);
    return () => {
      selection.interrupt().on(".zoom", null);
      zoom.on(".map", null);
    };
  }, [zoom, reduceMotion]);

  const zoomTo = React.useCallback((target: ZoomTransform) => {
    const selection = select(svgRef.current!).interrupt();
    if (reduceMotion) selection.call(zoom.transform, target);
    else selection.transition().duration(360).call(zoom.transform, target);
  }, [zoom, reduceMotion]);

  const centerProvince = React.useCallback((center: [number, number]) => {
    const { clientWidth: width, clientHeight: height } = svgRef.current!;
    const scale = Math.min(width / 800, height / 600) || 1;
    const desktop = width >= 768;
    // Offset in screen pixels, then convert to SVG units. The panel occupies the
    // right 400px on desktop and the lower 55% in a folded mobile view.
    const targetX = 400 - (desktop ? 200 / scale : 0);
    const targetY = 300 - (desktop ? 0 : height * 0.18 / scale);
    const [x, y] = projection(center)!;
    zoomTo(zoomIdentity.translate(targetX - x * 2.5, targetY - y * 2.5).scale(2.5));
  }, [zoomTo]);

  useEffect(() => {
    if (selectedProvinceId) {
      const region = regions.find(region => region.name === selectedProvinceId);
      if (!region) return;
      const layout = window.matchMedia("(min-width: 768px)");
      const recenter = () => centerProvince(region.center);
      recenter();
      layout.addEventListener("change", recenter);
      return () => layout.removeEventListener("change", recenter);
    }
    const { x, y, k } = zoomTransform(svgRef.current);
    if (x !== 0 || y !== 0 || k !== 1) zoomTo(zoomIdentity);
  }, [selectedProvinceId, zoomTo, centerProvince]);

  function regionProps(name: string, center: [number, number]) {
    const count = counts.get(name) ?? 0;
    const factor = max > min ? (count - min) / (max - min) : 0;
    const fill = selectedProvinceId === name ? colors.active : !count ? colors.empty
      : `rgb(${colors.dataStart.map((start, i) => Math.round(start + factor * (colors.dataEnd[i] - start))).join(",")})`;
    const focusProvince = () => {
      if (!count) return;
      if (selectedProvinceId === name) centerProvince(center);
      else onProvinceClick(name);
    };
    return {
      "data-province": name,
      "aria-label": name,
      "aria-expanded": count ? selectedProvinceId === name : undefined,
      role: count ? "button" : undefined,
      tabIndex: count ? 0 : undefined,
      fill,
      stroke: colors.stroke,
      className: "focus:not-focus-visible:outline-none motion-safe:transition-[fill,stroke] hover:fill-(--hover-fill) hover:stroke-(--hover-stroke) focus-visible:fill-(--hover-fill)",
      style: {
        cursor: count ? "pointer" : "default",
        "--hover-fill": count ? colors.active : colors.emptyHover,
        "--hover-stroke": colors.hoverStroke,
      } as React.CSSProperties,
      onClick: focusProvince,
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        focusProvince();
      },
    };
  }

  return (
    <div className="w-full h-full flex items-center justify-center relative overflow-hidden" style={{ background: colors.background }}>
      <svg ref={svgRef} viewBox="0 0 800 600" className="w-full h-full outline-none touch-none" onKeyDown={event => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "0") zoomTo(zoomIdentity);
        else if (["+", "=", "-"].includes(event.key)) {
          select(svgRef.current).interrupt().call(zoom.scaleBy, event.key === "-" ? 0.75 : 4 / 3);
        } else return;
        event.preventDefault();
      }}>
        <g ref={mapRef}>
          {regions.map(({ name, path, center }) => (
            <path key={name} d={path} vectorEffect="non-scaling-stroke" strokeWidth={0.5} {...regionProps(name, center)} />
          ))}
          {labels.map(({ name, coords, dx, dy }) => {
            const [x, y] = projection(coords)!;
            return (
              <g key={name} transform={`translate(${x},${y})`} {...regionProps(name, coords)} tabIndex={undefined} aria-hidden="true">
                <g data-inverse-zoom="">
                  <g className="scale-[1.6] md:scale-100">
                    <line x2={dx} y2={dy} />
                    <rect x={dx - 16} y={dy - 9} width={32} height={18} rx={3} strokeWidth={0.5} />
                    <text x={dx} y={dy + 1} textAnchor="middle" alignmentBaseline="middle" fontSize={10}
                      fill={counts.has(name) ? colors.label : colors.inactiveLabel} stroke="none" pointerEvents="none">
                      {name}
                    </text>
                  </g>
                </g>
              </g>
            );
          })}
        </g>
      </svg>
      <div className="absolute inset-0 pointer-events-none" style={{ background: colors.atmosphere }} />
      {moved && !selectedProvinceId && (
        <button type="button" onClick={() => zoomTo(zoomIdentity)}
          className="absolute top-[calc(7rem+env(safe-area-inset-top))] right-5 z-20 flex h-10 items-center gap-2 rounded-full border border-white/15 bg-[#151619]/95 px-3 text-sm text-white md:right-6 md:top-20">
          <LocateFixed size={16} /> 复位
        </button>
      )}
    </div>
  );
};

export default memo(ChinaMap);
