import { isPastEventStop, stopTime } from "../src/lib/eventArchive";

type Event = { id: number; title: string; stops?: string; date_str?: string; status?: string };
type Stop = { id?: string; label?: string; start_at?: string; venue_id?: string; status?: string };
type Mark = { event: number; stop: string; label: string; date: string; state: "seen" | "want" };

const text = (input: unknown) => typeof input === "string" ? input.trim() : "";
function stopsFor(event: Event): Stop[] {
  try {
    const data = JSON.parse(event.stops || "[]");
    if (Array.isArray(data) && data.length) return data.filter(s => s && typeof s === "object");
  } catch { /* Old events have only a date string. */ }
  return [{ id: "event", start_at: event.date_str }];
}

// Keep the original stop key across reordering and timetable edits. An old
// event-level record never implies attendance at every stop on a tour.
export function attendanceOptions(event: Event, now = Date.now()) {
  const stops = stopsFor(event);
  const ids = new Set<string>();
  return stops.map(item => {
    const date = text(item.start_at);
    const id = text(item.id);
    const stop = id && !ids.has(id) ? id : [date, item.venue_id, item.label].join("|");
    ids.add(stop);
    const start = stopTime(date);
    const dated = Number.isFinite(start) && start >= Date.UTC(1970,11,31,16);
    const closed = [event.status, item.status].some(s => s === "cancelled" || s === "postponed");
    const ended = event.status === "ended" || item.status === "ended";
    const allowed = closed ? null : dated
      ? isPastEventStop(date, now) || (ended && start <= now) ? "seen" : "want"
      : ended ? "seen" : null;
    return { id: event.id, name: event.title, stop, date, label: text(item.label), allowed };
  });
}

export function attendanceHistory(event: Event, saved: Mark[], legacy: boolean) {
  const options = attendanceOptions(event);
  const marks = saved.map(m => ({
    id: event.id, name: event.title, stop: m.stop, date: m.date, label: m.label, allowed: null,
    ...options.find(s => s.stop === m.stop), state: m.state,
  }));
  if (legacy) {
    const single = options.length === 1 && options[0].allowed === "seen" ? options[0] : null;
    if (!single || !marks.some(m => m.stop === single.stop)) {
      marks.push({
        id: event.id, name: event.title, stop: "", label: "历史记录 · 未分站",
        date: options.at(-1)?.date || "", allowed: null, ...single, state: "seen",
      });
    }
  }
  return {
    marks,
    options: [
      ...options.map(option => ({ ...option, state: marks.find(m => m.stop === option.stop)?.state || null })),
      ...marks.filter(m => !options.some(s => s.stop === m.stop)),
    ],
  };
}
