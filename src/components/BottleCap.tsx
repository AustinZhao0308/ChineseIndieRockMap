import { useState } from "react";
import catbeer from "../pic/nav/catbeer-cap.webp";

// The 21 crimps share their angle with the alternating highlights on the rim.
const rim = "polygon(" + Array.from({ length: 84 }, (_, i) => {
  const angle = i * Math.PI / 42;
  const radius = i % 4 < 2 ? 50 : 45;
  return [Math.cos(angle), Math.sin(angle)]
    .map(v => (50 + radius * v).toFixed(2) + "%").join(" ");
}).join(",") + ")";

export function BottleCap({ size = 32, image }: { size?: number; image?: string }) {
  const [failed, setFailed] = useState("");
  const custom = image && failed !== image;
  return (
    <span aria-hidden className="catbeer-cap relative inline-grid shrink-0 place-items-center align-middle"
      style={{
        width: size, height: size, clipPath: rim,
        background: "linear-gradient(140deg,#fff6c3aa 12%,transparent 42%,#63310e55 75%),repeating-conic-gradient(from -90deg,#9b4a12,#ffe09d 3.2deg,#f79135 7deg,#a34d13 12deg,#8c4413 17.142857deg)",
      }}>
      <span className="grid size-[83%] place-items-center overflow-hidden rounded-full"
        style={{
          background: "linear-gradient(145deg,#ffde93,#ffa63c 75%,#e38220)",
          boxShadow: "inset 0 1px 2px #ffefb8,0 1px 1px #96470c",
        }}>
        {(custom || size >= 24) && <img alt="" loading="lazy" decoding="async"
          className={custom ? "size-full object-contain" : "size-[86%] rounded-full mix-blend-multiply"}
          src={custom ? image : catbeer} onError={() => image && setFailed(image)} />}
      </span>
    </span>
  );
}
