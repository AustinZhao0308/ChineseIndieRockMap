import { viewArtwork } from "../components/ArtworkViewer";
import { OrganizationSections } from "../pages/Community";
import "./Discovery.css";
import { GenreLinks } from "../genres/GenreLinks";
import { MapActions, RelatedShows, ShareDetail } from "./MapActions";
import { useEffect, useId, useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { Shuffle, Disc, Info, Mail, MapPin, MessageCircle, Phone, X, CheckCircle2, Copy } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useLocation } from "react-router-dom";
import type { Band, RehearsalRoom, Spot, Venue } from "../data";
import type { CatalogLink } from "../lib/releases";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { copyText } from "../lib/copyText";
import { contactMethods, parseMapContact } from "../lib/mapSubmissions";

function Contact({ info, hint }: { info: string; hint: string }) {
  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState<"copying" | "copied" | "failed" | null>(null);
  const { method, value } = parseMapContact(info);

  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus(null), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  if (!method || !value) return null;
  const type = contactMethods[method].label;
  const Icon = method === "email" ? Mail : method === "phone" ? Phone : MessageCircle;

  return (
    <div className="pt-6 border-t border-white/10">
      <h3 className="text-sm text-white/60 uppercase tracking-widest mb-4 flex items-center gap-2">
        <Icon size={20} /> 联系方式
      </h3>
      <div className="bg-white/5 rounded-xl p-4 border border-white/10 flex flex-wrap items-center justify-between gap-3">
        {visible ? (
          <>
            <div className="min-w-0 flex-[1_1_10rem]">
              <p className="text-white font-medium mb-1">
                <span className="text-gray-400 text-sm">{type}　</span>
                <span className="select-all">{value}</span>
              </p>
              <p className="text-sm text-gray-400" role="status">
                {status === "failed" ? "复制失败，请选中文字手动复制" : "请说明来意"}
              </p>
            </div>
            <button
              type="button"
              disabled={status === "copying"}
              onClick={async () => {
                setStatus("copying");
                setStatus(await copyText(value) ? "copied" : "failed");
              }}
              className="p-2 bg-white/5 hover:bg-white/10 rounded-lg text-gray-300 transition-colors flex items-center gap-2 text-sm"
            >
              {status === "copied" ? <CheckCircle2 size={16} className="text-green-500" /> : <Copy size={16} />}
              {status === "copied" ? "已复制" : "复制"}
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setVisible(true)} className="flex w-full text-left items-center gap-3">
            <span className="bg-[#ff4e00]/20 p-2 rounded-lg text-[#ff4e00] shrink-0"><Icon size={20} /></span>
            <span>
              <span className="block text-white font-medium mb-1">点击查看联系方式 ({type})</span>
              <span className="block text-sm text-gray-400">{hint}</span>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

interface MapDetailsProps {
  item: Band | Venue | RehearsalRoom | Spot;
  onClose: () => void;
  title: string;
  badge?: ReactNode;
  contactHint: string;
  onNext?: () => void;
  action?: ReactNode;
  links?: CatalogLink[];
  works?: ReactNode;
  children?: ReactNode;
}

// One scroll surface and one focus / scroll lock lifetime for all map details.
// The original h-64 and bottom-6 markers also support existing Catbeer web views.
export function useDialogFocus(open: boolean) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);
  return closeButton;
}

export function handleDialogKey(event: KeyboardEvent<HTMLElement>, close: () => void) {
  if (event.key === "Escape" && !event.nativeEvent.isComposing) {
    event.preventDefault();
    close();
  }
  if (event.key !== "Tab") return;
  const focusable = event.currentTarget.querySelectorAll<HTMLElement>("input:not(:disabled),button:not(:disabled),a[href]");
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (event.shiftKey && event.target === first || !event.shiftKey && event.target === last) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

export default function MapDetails({ item, onClose, title, badge, contactHint, onNext, action, links, works, children }: MapDetailsProps) {
  const { search } = useLocation();
  const embedded = new URLSearchParams(search).get("embed") === "ios";
  const reduceMotion = useReducedMotion();
  const titleId = useId();
  const closeButton = useDialogFocus(true);
  const [failedImage, setFailedImage] = useState<string>();
  const showImage = item.imageUrl && failedImage !== item.imageUrl && !item.imageUrl.includes("picsum.photos/");
  const main = "genre" in item || "capacity" in item ? item : null;
  const heading = item.name_zh || item.name;
  useBodyScrollLock(true);
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.16 }}
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80"
      onClick={event => { if (event.currentTarget === event.target) onClose(); }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-map-detail=""
        data-discovery={onNext ? "" : undefined}
        initial={{ y: reduceMotion ? 0 : 14 }}
        animate={{ y: 0 }}
        exit={{ y: reduceMotion ? 0 : 10 }}
        transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
        onKeyDown={event => handleDialogKey(event, onClose)}
        className="relative w-full max-w-3xl max-h-[90dvh] flex flex-col bg-[#151619] rounded-2xl overflow-hidden shadow-2xl border border-white/10 [overflow-wrap:anywhere]"
      >
        <button
          type="button" ref={closeButton} aria-label="关闭详情" onClick={onClose}
          className="absolute top-4 right-4 p-2 rounded-full bg-black/65 hover:bg-[#ff4e00] transition-colors text-white z-50"
        >
          <X size={24} />
        </button>
        {main && !!item.dbId && !embedded && <ShareDetail key={"share-" + item.dbId} item={main}/>}
        <div key={item.dbId ?? item.id} className="overflow-y-auto overscroll-contain flex-1 custom-scrollbar">
          <div
            data-map-cover="" data-no-photo={showImage ? undefined : ""}
            style={{ height: "auto" }}
            className={`relative w-full h-64 flex flex-col justify-end shrink-0 overflow-hidden ${embedded || !showImage ? "" : "min-h-52 md:min-h-64"}`}
          >
            {showImage && (
              <img
                src={item.imageUrl} alt="" referrerPolicy="no-referrer"
                className={`w-full object-cover opacity-60 ${embedded ? "h-64" : "absolute inset-0 h-full"}`}
                onError={() => setFailedImage(item.imageUrl)}
              />
            )}
            {showImage && !embedded && <button aria-label="放大照片" className="absolute inset-0 cursor-zoom-in" onClick={()=>viewArtwork(item.imageUrl!)}/>}
            {!embedded && <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#151619] via-[#151619]/50 to-transparent" />}
            <div className={embedded ? (showImage ? "bottom-6 px-6 pt-6" : "bottom-6 pl-6 pr-16 pt-6") : "relative px-5 md:px-8 pt-20 pb-2"}>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-0 flex-[1_1_10rem]">
                  {!("genre" in item) && badge}
                  <span className="inline-block max-w-full px-3 py-1 bg-black/45 text-gray-300 border border-white/20 rounded-full text-xs font-medium tracking-widest mb-3">
                    {item.city_zh}
                  </span>
                  {"label" in item && item.label && (
                    <a href={`/labels/${item.label.username}`} className="inline-block max-w-full px-3 py-1 bg-blue-500/15 text-blue-200 border border-blue-300/20 rounded-full text-xs font-medium tracking-widest mb-3 hover:bg-blue-500/25 transition-colors">
                      厂牌 {item.label.display_name}
                    </a>
                  )}
                  <h2 id={titleId} className="text-3xl md:text-5xl font-semibold text-white tracking-tight mb-1">{heading}</h2>
                  {item.name && item.name !== heading && (
                    <p className="text-sm text-gray-300">{item.name}</p>
                  )}
                </div>
                {action}
              </div>
              {"genre" in item && (item.genre || (embedded && item.cheerCount > 0)) && (
                <p className="mt-2 flex flex-wrap items-center gap-x-3 text-sm leading-5 text-orange-200">
                  {item.genre && <GenreLinks raw={item.genre} embedded={embedded}/>}
                  {embedded && item.cheerCount > 0 && <span className="text-xs text-white/70">{item.cheerCount} 人关注</span>}
                </p>
              )}
            </div>
          </div>

          <div className="p-5 md:px-8 md:pb-8 grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className={`${children ? "md:col-span-2" : "md:col-span-3"} space-y-6 min-w-0`}>
              {main && <MapActions item={main} links={links}/>}
              <OrganizationSections kind="venue" id={main && !embedded && !("genre" in main) ? main.dbId : undefined}>
              {works}
              {main && !embedded && <RelatedShows key={("genre" in main ? "band:" : "venue:") + main.id} kind={"genre" in main ? "band" : "venue"} id={main.id}/>}
              {item.intro && <div>
                <h3 className="text-sm text-white/60 uppercase tracking-widest mb-3 flex items-center gap-2">
                  {"genre" in item ? <Disc size={16} /> : <Info size={16} />}
                  {title}
                </h3>
                <p className="text-gray-300 leading-7 text-[15px] whitespace-pre-wrap">{item.intro}</p>
              </div>}
              </OrganizationSections>
              {!main && "address" in item && item.address && (
                <div className="pt-6 border-t border-white/10">
                  <h3 className="text-sm text-white/60 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <MapPin size={16} /> 详细地址
                  </h3>
                  <div className="bg-white/5 rounded-xl p-4 border border-white/10 flex items-start gap-3">
                    <div className="bg-[#ff4e00]/20 p-2 rounded-lg text-[#ff4e00] shrink-0"><MapPin size={20} /></div>
                    <div className="min-w-0">
                      <p className="text-white font-medium mb-1">{item.address}</p>
                    </div>
                  </div>
                </div>
              )}
              {item.contactInfo && <Contact key={item.contactInfo} info={item.contactInfo} hint={contactHint} />}
            </div>
            {children && <div className="min-w-0 space-y-6 border-t md:border-t-0 md:border-l border-white/10 pt-6 md:pt-0 md:pl-8">
              {children}
            </div>}
          </div>
        </div>
        {onNext && <>
          <span className="sr-only" role="status">{heading}，{item.city_zh}</span>
          <button type="button" onClick={onNext} className="discovery-next">
            <span key={"glow-" + item.id} aria-hidden="true" className="discovery-glow"><span /></span>
            <span key={"rim-" + item.id} aria-hidden="true" className="discovery-rim" />
            <Shuffle size={18}/>换一支
          </button>
        </>}
      </motion.div>
    </motion.div>
  );
}
