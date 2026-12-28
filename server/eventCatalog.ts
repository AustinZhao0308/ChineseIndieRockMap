import type Database from 'better-sqlite3';

type Label = {
  id: number;
  display_name: string;
  username: string;
  logo_url: string | null;
  status: string;
};

type Place = {
  id: number;
  name: string;
  name_zh: string;
  intro: string;
  city_id: string;
  city_zh: string;
  image_url: string | null;
  contact_info: string | null;
};

type BandRow = Place & {
  band_id: string;
  genre: string;
  netease_url: string | null;
  xiaohongshu_url: string | null;
  label_account_id: number | null;
  cheer_count?: number;
  viewer_has_cheered?: number;
};

type VenueRow = Place & {
  venue_id: string;
  address: string;
  capacity: number | null;
  ticket_url: string | null;
};

type EventRow = {
  id: number;
  label_account_id: number | null;
  lineup: string | null;
  stops: string | null;
  qr_codes: string | null;
};

export const parseJsonArray = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

// Legacy rows can contain null entries, invalid JSON or a single value instead of an array.
const records = (value: unknown) => parseJsonArray(value).filter(
  (row): row is Record<string, unknown> => row !== null && typeof row === 'object' && !Array.isArray(row)
);
const isId = (id: unknown): id is string | number => typeof id === 'string' || typeof id === 'number';
const bandIds = (ids: unknown) => Array.isArray(ids) ? ids.filter(isId) : [];
const jsonIds = (ids: (string | number)[]) => JSON.stringify([...new Set(ids)]);

const normalizeDisplayCity = (cityZh: string) => {
  return cityZh ? cityZh.replace(/(省|市|维吾尔自治区|壮族自治区|回族自治区|自治区|特别行政区|自治州|地区|盟)$/, '') : '';
};

const toBandCard = (b: BandRow, label: Label | undefined) => {
  return {
    id: b.band_id,
    band_id: b.band_id,
    name: b.name,
    name_zh: b.name_zh,
    genre: b.genre,
    intro: b.intro,
    city: b.city_id,
    city_zh: normalizeDisplayCity(b.city_zh),
    imageUrl: b.image_url,
    contactInfo: b.contact_info,
    neteaseUrl: b.netease_url,
    xiaohongshuUrl: b.xiaohongshu_url,
    labelAccountId: b.label_account_id,
    label: label ?? null,
    ...(b.cheer_count !== undefined && {
      cheerCount: b.cheer_count,
      viewerHasCheered: Boolean(b.viewer_has_cheered)
    }),
    dbId: b.id
  };
};

const toVenueCard = (v: VenueRow) => {
  return {
    id: v.venue_id,
    venue_id: v.venue_id,
    name: v.name,
    name_zh: v.name_zh,
    address: v.address,
    capacity: v.capacity,
    intro: v.intro,
    city: v.city_id,
    city_zh: normalizeDisplayCity(v.city_zh),
    imageUrl: v.image_url,
    contactInfo: v.contact_info,
    ticketUrl: v.ticket_url,
    dbId: v.id
  };
};

// One lookup per related table. Keep each map local to the response so edits and
// a viewer’s likes are visible on the very next request, including in the app.
export function createEventCatalog(db: Database.Database) {
  const labelsQuery = db.prepare<[string], Label>(`
    SELECT id, display_name, username, logo_url, status FROM accounts
    WHERE account_type = 'label' AND id IN (SELECT value FROM json_each(?))
  `);
  const bandsQuery = db.prepare<[string], BandRow>('SELECT * FROM bands WHERE band_id IN (SELECT value FROM json_each(?))');
  const detailBandsQuery = db.prepare<[number, string], BandRow>(`
    SELECT bands.*,
      (SELECT COUNT(*) FROM band_cheers WHERE band_id = bands.id) AS cheer_count,
      EXISTS(SELECT 1 FROM band_cheers WHERE band_id = bands.id AND user_id = ?) AS viewer_has_cheered
    FROM bands WHERE band_id IN (SELECT value FROM json_each(?))
  `);
  const venuesQuery = db.prepare<[string], VenueRow>('SELECT * FROM venues WHERE venue_id IN (SELECT value FROM json_each(?))');
  const eventsQuery = db.prepare<[string], EventRow>('SELECT * FROM featured_events WHERE id IN (SELECT value FROM json_each(?))');

  function labelSummaries(rows: { label_account_id: number | null }[]) {
    const ids = rows.map(row => row.label_account_id).filter(id => id != null);
    const labels = ids.length ? labelsQuery.all(jsonIds(ids)) : [];
    return new Map(labels.map(label => [label.id, label]));
  }

  function populateEvents(events: EventRow[], viewer?: { userId: number | null }) {
    const wantedBands = new Set<string>();
    const wantedVenues = new Set<string>();
    const parsed = events.map(event => {
      const lineup = records(event.lineup).map(day => {
        const ids = bandIds(day.bandIds);
        ids.forEach(id => wantedBands.add(String(id)));
        return { ...day, bandIds: ids };
      });
      const stops = records(event.stops).map(stop => {
        const venueId = isId(stop.venue_id) ? stop.venue_id : '';
        if (venueId) wantedVenues.add(String(venueId));
        const ids = bandIds(stop.guestBandIds);
        ids.forEach(id => wantedBands.add(String(id)));
        return { ...stop, venue_id: venueId, guestBandIds: ids };
      });
      return { event, lineup, stops };
    });

    const bands = !wantedBands.size ? [] : viewer
      ? detailBandsQuery.all(viewer.userId ?? -1, JSON.stringify([...wantedBands]))
      : bandsQuery.all(JSON.stringify([...wantedBands]));
    const venues = wantedVenues.size ? venuesQuery.all(JSON.stringify([...wantedVenues])) : [];
    const labels = labelSummaries([...events, ...bands]);
    const bandCards = new Map(bands.map(band => [band.band_id, toBandCard(band, labels.get(band.label_account_id))]));
    const venueCards = new Map(venues.map(venue => [venue.venue_id, toVenueCard(venue)]));
    // Rebuild in the exact original order, including repeated guests and unresolved IDs.
    const cards = (ids: (string | number)[]) => ids.map(id => bandCards.get(String(id))).filter(Boolean);
    return parsed.map(({ event, lineup, stops }) => ({
      ...event,
      label: labels.get(event.label_account_id) ?? null,
      lineup: lineup.map(day => ({ ...day, bands: cards(day.bandIds) })),
      stops: stops.map(stop => ({
        ...stop,
        guestBands: cards(stop.guestBandIds),
        venue: venueCards.get(String(stop.venue_id)) ?? null
      })),
      qr_codes: records(event.qr_codes)
    }));
  }

  function eventsForPosts(posts: { featured_event_id: number | null }[]) {
    const ids = posts.map(post => post.featured_event_id).filter(id => id != null);
    const events = ids.length ? populateEvents(eventsQuery.all(jsonIds(ids))) : [];
    return new Map(events.map(event => [event.id, event]));
  }

  return { labelSummaries, populateEvents, eventsForPosts };
}
