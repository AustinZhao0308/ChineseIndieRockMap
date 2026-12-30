export type LabelSummary = {
  id: number;
  username: string;
  display_name: string;
  logo_url?: string;
  status: string;
};

type ArchiveBand = { dbId?: number; band_id?: string; name?: string; name_zh?: string };
type ArchiveStop = {
  id?: string;
  venue_id?: string | number;
  guestBands?: ArchiveBand[];
  recap_photos?: { title?: string; image_url: string; caption?: string }[];
  label?: string;
  start_at?: string;
  poster_url?: string;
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
  lineup?: { stopId?:string; bands?: ArchiveBand[] }[];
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
  if (typeof value !== "string") return NaN;
  const raw = value.trim();
  if (/^\d{4}-\d\d-\d\d$/.test(raw)) return Date.parse(raw + "T00:00:00+08:00");
  const local = raw.match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)$/);
  return Date.parse(local ? `${local[1]}T${local[2]}+08:00` : raw);
}

const yearFormat = new Intl.DateTimeFormat("en", { year: "numeric", timeZone: eventTimeZone });
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", timeZone: eventTimeZone });
const eventDates = (event: ArchiveEvent) =>
  (event.stops ?? []).map(stop => stopTime(stop.start_at)).filter(Number.isFinite);

const minTimestamp = Date.UTC(1971, 0, 1) - 8 * 3600000;

export const getEventYears = (event: ArchiveEvent) => {
  const dates = eventDates(event).filter(time => time >= minTimestamp);
  if (dates.length) return Array.from(new Set(dates.map(time => yearFormat.format(time)))).sort();
  return [event.date_str?.match(/\b(20\d{2}|19\d{2})\b/)?.[1] || "未归档"];
};

// A cross-year tour has one archive home, but can be found by any year it visits.
export const getEventYear = (event: ArchiveEvent) => getEventYears(event)[0];

const chinaDay = (time: number) => Math.floor((time + 8 * 3600000) / 86400000);

export function isPastEventStop(value?: string, now = Date.now()) {
  const start = stopTime(value);
  if (!Number.isFinite(start) || start < minTimestamp) return false;
  return chinaDay(start) < chinaDay(now);
}

// Match the App: next show first, then the most recent archive. A tour occupies one row.
export function sortArchiveEvents(events: ArchiveEvent[], year = "all", now = Date.now()) {
  const today = chinaDay(now);
  return events.map(event => {
    const dates = eventDates(event).filter(time =>
      time >= minTimestamp && (year === "all" || yearFormat.format(time) === year));
    const upcoming = dates.filter(time => chinaDay(time) >= today);
    if (upcoming.length) return { event, group: 0, order: Math.min(...upcoming) };
    if (dates.length) return { event, group: 1, order: -Math.max(...dates) };
    return { event, group: 2, order: 0 };
  }).sort((a, b) => a.group - b.group || a.order - b.order || a.event.title.localeCompare(b.event.title, "zh-Hans-CN"))
    .map(item => item.event);
}

export function getEventStatus(event: ArchiveEvent, now = Date.now()) {
  if (event.status === "postponed" || event.status === "cancelled") return event.status;
  // Missing stop dates cannot establish that the entire tour is over.
  if (event.stops?.length && event.stops.every(stop => isPastEventStop(stop.start_at, now))) return "ended";
  return event.status;
}

export function hasSharedVenue(event: ArchiveEvent) {
  const key = (stop: ArchiveStop) => stop.venue_id || (stop.venue?.city_zh && (stop.venue.name_zh || stop.venue.name)
    ? [stop.venue.city_zh, stop.venue.name_zh || stop.venue.name].join("/") : "");
  const first = event.stops?.[0] && key(event.stops[0]);
  return Boolean(first && event.stops.length > 1 && event.stops.every(stop => key(stop) === first));
}

const getEventCity = (event: ArchiveEvent) => {
  return event.stops?.find(stop => stop.venue?.city_zh)?.venue?.city_zh || "";
};

const getEventVenue = (event: ArchiveEvent) => {
  const firstStop = event.stops?.[0];
  return firstStop?.venue?.name_zh || firstStop?.venue?.name || event.location || "";
};

const hasMultipleStops = (event: ArchiveEvent) => (event.stops?.length || 0) > 1;

export const getEventDateLabel = (event: ArchiveEvent) => {
  if (!hasMultipleStops(event)) {
    const time = stopTime(event.stops?.[0]?.start_at);
    return event.date_str || (Number.isFinite(time) ? dateFormat.format(time) : "");
  }
  const dates = eventDates(event);
  if (dates.length < 2) return event.date_str || (hasSharedVenue(event) ? String(event.stops?.length) + " 场" : `${event.stops?.length || 0} 站巡演`);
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
  if (!hasMultipleStops(event)) {
    return [getEventCity(event), getEventVenue(event)].filter(Boolean).join(" · ") || event.location || "地点待补充";
  }

  if (hasSharedVenue(event)) {
    const venue = event.stops[0].venue;
    return [getEventCity(event), venue?.name_zh || venue?.name || event.location?.split(" / ")[0],
      String(event.stops.length) + " 场"].filter(Boolean).join(" · ");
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
    ...(event.lineup ?? []).flatMap(day => (day.bands ?? []).flatMap(artist => [artist.name, artist.name_zh])),
    ...(event.stops ?? []).flatMap(stop => [stop.label, stop.venue?.name, stop.venue?.name_zh, stop.venue?.city_zh,
      ...(stop.guestBands ?? []).flatMap(artist => [artist.name, artist.name_zh])])
  ].filter(Boolean).join(" ").toLowerCase();
}

// A guest may play only one night of a tour. Keep the full lineup's dates,
// but scope a venue or guest appearance to its own stops.
export function relatedEvent(event: ArchiveEvent, kind: "band" | "venue", id: string | number) {
  if (!id) return null;
  const matches = (band: ArchiveBand) => typeof id === "number" ? band.dbId === id : band.band_id === id;
  const appearances=event.lineup?.filter(group=>group.bands?.some(matches))||[];
  if (kind==="band" && appearances.some(group=>!group.stopId)) return event;
  const stops = event.stops?.filter(stop => kind === "venue" ? stop.venue_id === id
    : appearances.some(group=>group.stopId===stop.id) || stop.guestBands?.some(matches));
  return stops?.length ? { ...event, stops, date_str: "" } : null;
}
