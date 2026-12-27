export type LabelSummary = {
  id: number;
  username: string;
  display_name: string;
  logo_url?: string;
  status: string;
};

type ArchiveStop = {
  recap_photos?: { title?: string; image_url: string; caption?: string }[];
  label?: string;
  start_at?: string;
  venue?: {
    name?: string;
    name_zh?: string;
    city_zh?: string;
  };
};

export type ArchiveEvent = {
  id: number;
  slug?: string;
  title: string;
  date_str?: string;
  location?: string;
  image_url?: string;
  organizer?: string;
  status?: string;
  stops?: ArchiveStop[];
  label?: LabelSummary | null;
};

export const statusOptions = [
  { value: "all", label: "全部状态" },
  { value: "on_sale", label: "售票中" },
  { value: "upcoming", label: "即将开始" },
  { value: "sold_out", label: "已售罄" },
  { value: "ended", label: "已结束" },
  { value: "cancelled", label: "已取消" },
  { value: "postponed", label: "已延期" }
];

export const statusLabel = (status?: string) => {
  return statusOptions.find(option => option.value === status)?.label || "演出";
};

export const getEventPath = (event: ArchiveEvent) => `/events/${encodeURIComponent(event.slug || event.id)}`;

// The admin editor records China venue time (+08:00). Older rows may omit the offset.
export const eventTimeZone = "Asia/Shanghai";
export function stopTime(value?: string): number {
  if (!value) return NaN;
  const raw = value.trim();
  const local = raw.match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)$/);
  return Date.parse(local ? `${local[1]}T${local[2]}+08:00` : raw);
}

const yearFormat = new Intl.DateTimeFormat("en", { year: "numeric", timeZone: eventTimeZone });
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", timeZone: eventTimeZone });
const eventDates = (event: ArchiveEvent) =>
  (event.stops ?? []).map(stop => stopTime(stop.start_at)).filter(Number.isFinite);

export const getEventYear = (event: ArchiveEvent) => {
  const dates = eventDates(event).filter(time => time >= Date.UTC(1971, 0, 1) - 8 * 3600000);
  if (dates.length) return yearFormat.format(Math.min(...dates));
  return event.date_str?.match(/\b(20\d{2}|19\d{2})\b/)?.[1] || "未归档";
};

const getEventCity = (event: ArchiveEvent) => {
  return event.stops?.find(stop => stop.venue?.city_zh)?.venue?.city_zh || "";
};

const getEventVenue = (event: ArchiveEvent) => {
  const firstStop = event.stops?.[0];
  return firstStop?.venue?.name_zh || firstStop?.venue?.name || event.location || "";
};

const isTourEvent = (event: ArchiveEvent) => (event.stops?.length || 0) > 1;

export const getEventDateLabel = (event: ArchiveEvent) => {
  if (!isTourEvent(event)) {
    const time = stopTime(event.stops?.[0]?.start_at);
    return event.date_str || (Number.isFinite(time) ? dateFormat.format(time) : "");
  }
  const dates = eventDates(event);
  if (dates.length < 2) return event.date_str || `${event.stops?.length || 0} 站巡演`;
  const first = Math.min(...dates);
  const last = Math.max(...dates);
  const start = dateFormat.format(first);
  const end = dateFormat.format(last);
  const firstYear = yearFormat.format(first);
  const lastYear = yearFormat.format(last);
  if (firstYear !== lastYear) return `${firstYear}/${start} - ${lastYear}/${end}`;
  return start === end ? start : `${start} - ${end}`;
};

export const getEventPlaceLabel = (event: ArchiveEvent) => {
  if (!isTourEvent(event)) {
    return [getEventCity(event), getEventVenue(event)].filter(Boolean).join(" · ") || event.location || "地点待补充";
  }

  const cities = Array.from(new Set(event.stops?.map(stop => stop.venue?.city_zh).filter(Boolean) || []));
  if (!cities.length) return `${event.stops?.length} 站巡演`;
  if (cities.length <= 2) return `${cities.join(" / ")} · ${event.stops?.length || 0} 站巡演`;
  return `${cities.slice(0, 2).join(" / ")} 等 ${cities.length} 城 · ${event.stops?.length || 0} 站巡演`;
};

export const sortYearDesc = (left: string, right: string) => {
  if (left === right) return 0;
  if (left === "未归档") return 1;
  if (right === "未归档") return -1;
  return Number(right) - Number(left);
};

export function eventSearchText(event: ArchiveEvent) {
  return [
    event.title, event.date_str, event.location, event.organizer, event.label?.display_name,
    getEventPlaceLabel(event),
    ...event.stops?.flatMap(stop => [stop.label, stop.venue?.name, stop.venue?.name_zh, stop.venue?.city_zh]) ?? []
  ].filter(Boolean).join(" ").toLowerCase();
}
