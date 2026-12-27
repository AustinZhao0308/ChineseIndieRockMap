import { ChevronRight, Megaphone, X } from "lucide-react";
import { Link } from "react-router-dom";
import { getEventPath, type ArchiveEvent } from "../lib/eventArchive";

export default function AdBanner({ event, onClose }: { event: ArchiveEvent; onClose: () => void }) {
  const meta = [event.date_str, event.location].filter(Boolean).join(" · ");
  return (
    <div className="pointer-events-auto flex max-h-[36dvh] w-full overflow-y-auto overscroll-contain max-w-[400px] items-start rounded-xl border border-[#ff4e00]/30 bg-[#151619]/95 text-white">
      <Link to={getEventPath(event)} className="group flex min-w-0 flex-1 items-center gap-3 p-3 pr-0">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#ff4e00]/20 text-[#ff6a2b]">
          <Megaphone size={15} />
        </span>
        <div className="min-w-0 flex-1 wrap-anywhere">
          <p className="mb-1 text-xs leading-snug text-white/65">
            <span className="mr-2 text-[#ff854c]">推荐演出</span>{meta}
          </p>
          <h4 className="text-sm font-medium leading-snug transition-colors group-hover:text-[#ff854c]">{event.title}</h4>
        </div>
        <ChevronRight size={16} className="shrink-0 text-white/55" />
      </Link>
      <button type="button" aria-label="关闭推荐演出" onClick={onClose} className="sticky top-0 mt-2 grid h-11 w-11 shrink-0 place-items-center text-white/65 hover:text-white">
        <X size={16} />
      </button>
    </div>
  );
}
