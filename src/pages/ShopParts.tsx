import { useState } from "react";
import { PackageOpen } from "lucide-react";
import type { CapOrder, CapShow } from "../lib/caps";
import catbeer from "../pic/nav/catbeer-cap.webp";

export const primary = "inline-flex items-center justify-center gap-2 min-h-11 rounded-full bg-[#ffa153] px-5 text-sm font-semibold text-stone-950 hover:bg-orange-300 disabled:bg-white/10 disabled:text-white/55";
export const subtle = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-white/15 px-4 text-sm hover:border-orange-300 disabled:opacity-60";

export function shopDate(iso: string) {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.valueOf())) return iso;
  return date.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
}

export function ShowInfo({ show, name }: { show: CapShow; name: string }) {
  return <div className="space-y-1 text-sm leading-6 text-white/70">
    {!name.includes(show.title) && <p>{show.title}</p>}
    <p className="text-orange-200">{shopDate(show.date)} · {show.place}</p>
    <p>{show.bands.join(" / ")}</p>
  </div>;
}

// Missing merch photographs get category illustrations, never an unrelated event poster.
export function ShopPicture({ item }: { item: Pick<CapOrder, "show"|"image"|"kind"|"name"> }) {
  const [failed, setFailed] = useState("");
  const image = item.image || item.show?.image;
  if (image && image !== failed) return (
    <span key={image} className="relative block size-full overflow-hidden bg-stone-900">
      <img alt="" aria-hidden className="pointer-events-none absolute inset-0 size-full scale-125 object-cover opacity-65 blur-xl"
        decoding="async" loading="lazy" src={image} referrerPolicy="no-referrer" />
      <img alt="" className="relative size-full object-contain" decoding="async" loading="lazy"
        src={image} onError={() => setFailed(image)} referrerPolicy="no-referrer" />
    </span>
  );
  const ticket = item.kind === "ticket";
  const shirt = /T\s*恤|短袖|tee\b|t-shirt/i.test(item.name);
  const cd = /cd\b|唱片/i.test(item.name);
  return <div aria-hidden className={"grid size-full place-items-center " +
    (ticket ? "bg-[#d5bded]" : shirt ? "bg-[#efd9b1]" : cd ? "bg-[#bad2db]" : "bg-stone-800")}>
    {ticket ?
      <svg viewBox="0 0 240 240" className="size-full -rotate-12 drop-shadow-lg">
        <path fill="#fff5df" d="M25 68h190v43a9 9 0 000 18v43H25v-43a9 9 0 000-18z" />
        <path d="M170 68v104" stroke="#71677c" strokeDasharray="4 4" />
        <rect fill="none" stroke="#382f44" x="37" y="80" width="121" height="80" rx="4"/>
        <text x="46" y="99" fontSize="10" fontWeight="bold" fill="#382f44">CATBEER RECORDS</text>
        <text x="44" y="130" fontSize="26" fontWeight="900" fill="#e66024">TICKET</text>
        <text x="47" y="149" fontSize="10" letterSpacing="1" fill="#382f44">LIVE MUSIC</text>
        <text transform="translate(187 91) rotate(90)" fontSize="11" letterSpacing="2" fontWeight="bold" fill="#382f44">ADMIT 1</text>
      </svg>
    : shirt ?
      <div className="relative size-full rotate-6 drop-shadow-md">
        <svg viewBox="0 0 240 240" className="size-full">
          <path fill="#262626" d="M94 32q26 21 52 0l35 12 39 43-32 28-13-13 3 105q-58 5-116 0l3-105-13 13-32-28 39-43z" />
          <path fill="none" stroke="#474342" strokeWidth="2" d="M90 34q30 35 60 0M65 102l3-28M175 102l-3-28M63 201q57 4 114 0M25 83l31 27m159-27-31 27" />
        </svg>
        <img src={catbeer} className="absolute inset-x-[37%] top-[35%] w-[26%] rounded-full" alt="" />
      </div>
    : cd ?
      <div className="relative size-full -rotate-6">
        <div className="absolute top-[24%] right-[6%] grid aspect-square w-[52%] place-items-center rounded-full shadow-lg ring-1 ring-black/15"
          style={{background: "conic-gradient(#c1d7d9,#e3dee8,#fff6bc,#93b5c4,#fff,#ccc2d2,#f9d1bc,#c1d7d9)"}}>
          <span className="size-1/4 rounded-full border-4 border-white/45 bg-[#bad2db]" />
        </div>
        <div className="absolute top-[21%] left-[9%] grid aspect-square w-[58%] place-items-center border border-white/50 bg-[#1d2c39] shadow-xl">
          <img alt="" src={catbeer} className="w-1/2 rounded-full"/>
        </div>
      </div>
    : <PackageOpen size={36} className="text-white/55" />}
  </div>;
}
