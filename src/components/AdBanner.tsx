import { ChevronRight, Megaphone, X } from "lucide-react";
import { Link } from "react-router-dom";
import { eventTimeZone, getEventDateLabel, getEventPath, getEventStatus, getEventYear, hasSharedVenue, statusLabel, stopTime, type ArchiveEvent } from "../lib/eventArchive";

function bannerDate(event: ArchiveEvent) {
  const times = event.stops?.map(stop => stopTime(stop.start_at)).sort((a, b) => a - b);
  // Only abbreviate consecutive days at the exact same time. A tour may skip dates.
  if (!hasSharedVenue(event) || !times || times.some((time, i) => !Number.isFinite(time) || (i > 0 && time - times[i - 1] !== 86400000))) {
    return event.date_str || getEventDateLabel(event);
  }
  const hours = new Intl.DateTimeFormat("zh-CN", { timeZone: eventTimeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const range = getEventDateLabel(event);
  const year = getEventYear(event);
  return (range.startsWith(year) ? range : year + "/" + range) + " 每天 " + hours.format(times[0]);
}

export default function AdBanner({ event, onClose }: { event: ArchiveEvent; onClose: () => void }) {
  const places = [...new Set(event.location?.split(/\s+\/\s+/).map(place => place.trim()).filter(Boolean))];
  const status = getEventStatus(event);
  const label = status === "ended" ? "过往演出" : status === "cancelled" || status === "postponed" ? statusLabel(status) : "推荐演出";
  const date = bannerDate(event);
  return (
    <div className="pointer-events-auto flex max-h-[36dvh] w-full overflow-y-auto overscroll-contain max-w-[400px] items-start rounded-xl border border-[#ff4e00]/30 bg-[#151619]/95 text-white">
      <Link to={getEventPath(event)} className="group flex min-w-0 flex-1 items-center gap-3 p-3 pr-0">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#ff4e00]/20 text-[#ff6a2b]">
          <Megaphone size={15} />
        </span>
        <div className="min-w-0 flex-1 wrap-anywhere">
          <p className="mb-1 text-xs leading-snug text-white/65">
            <span className="mr-2 text-[#ff854c]">{label}</span>{places.join(" / ")}
          </p>
          <h4 className="text-sm font-medium leading-snug transition-colors group-hover:text-[#ff854c]">{event.title}</h4>
          {date && <p className="mt-1 text-xs leading-snug text-white/70" title={event.date_str}>{date}</p>}
        </div>
        <ChevronRight size={16} className="shrink-0 text-white/55" />
      </Link>
      <button type="button" aria-label="关闭推荐演出" onClick={onClose} className="sticky top-0 mt-2 grid h-11 w-11 shrink-0 place-items-center text-white/65 hover:text-white">
        <X size={16} />
      </button>
    </div>
  );
}
