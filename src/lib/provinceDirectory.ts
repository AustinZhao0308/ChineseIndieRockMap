import { bandTags, searchableGenres } from "../genres/catalog";
import { publicBandLinks } from "./mapDirectory";
import { provinceData as initialProvinceData, type Province, type City, type Band } from "../data";

type Directory = Record<string, Province>;
type RecordLocation = { province_zh: string; province_id: string; city_zh: string; city_id: string };
type Row = RecordLocation & Record<string, any>;

const bandNames = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

function compareBands(a: Band, b: Band) {
  return (b.cheerCount ?? 0) - (a.cheerCount ?? 0)
    || bandNames.compare((a.name_zh || a.name).trim(), (b.name_zh || b.name).trim());
}

const normalizeName = (name: string) =>
  name?.trim().replace(/(省|市|维吾尔自治区|壮族自治区|回族自治区|自治区|特别行政区|自治州|地区|盟)$/, "") || name;

export function buildDirectory(bands: Row[], venues: Row[], rehearsalRooms: Row[], spots: Row[]): Directory {
  const data: Directory = Object.create(null);
  const cities = new Map<string, Map<string, City>>();

  function cityFor(row: RecordLocation) {
    const province = normalizeName(row.province_zh) || "地区待补";
    const name = normalizeName(row.city_zh) || "城市待补";
    let group = cities.get(province);
    if (!group) {
      group = new Map();
      cities.set(province, group);
      data[province] = { id: row.province_id, name: row.province_id, name_zh: province, cities: [] };
    }
    let city = group.get(name);
    if (!city) {
      city = { name: row.city_id, name_zh: name, bands: [], venues: [], rehearsalRooms: [], spots: [] };
      data[province].cities.push(city);
      group.set(name, city);
    }
    return city;
  }

  // Keep the original city order without cloning sample records that the API replaces.
  for (const province of Object.values(initialProvinceData)) {
    for (const city of province.cities) {
      cityFor({ province_id: province.id, province_zh: province.name_zh, city_id: city.name, city_zh: city.name_zh });
    }
  }
  for (const b of bands) {
    const city = cityFor(b);
    const links = publicBandLinks(b.netease_url, b.xiaohongshu_url);
    const tags = bandTags(b.id, b.genre);
    city.bands.push({
      id: b.band_id,
      name: b.name,
      name_zh: b.name_zh,
      genre: tags.join(" / "),
      genreKeywords: searchableGenres(tags),
      intro: b.intro,
      city: b.city_id,
      city_zh: city.name_zh,
      imageUrl: b.image_url,
      contactInfo: b.contact_info,
      neteaseUrl: links.netease,
      xiaohongshuUrl: links.xiaohongshu,
      labelAccountId: b.label_account_id || b.labelAccountId,
      label: b.label || null,
      dbId: b.id,
      cheerCount: Number(b.cheerCount || 0),
      viewerHasCheered: Boolean(b.viewerHasCheered)
    });
  }
  // Rank the complete city list before search and pagination.
  for (const group of cities.values()) {
    for (const city of group.values()) city.bands.sort(compareBands);
  }
  for (const v of venues) {
    const city = cityFor(v);
    city.venues!.push({
      id: v.venue_id,
      name: v.name,
      name_zh: v.name_zh,
      address: v.address,
      capacity: v.capacity,
      intro: v.intro,
      city: v.city_id,
      city_zh: city.name_zh,
      imageUrl: v.image_url,
      contactInfo: v.contact_info,
      ticketUrl: v.ticket_url,
      dbId: v.id
    });
  }
  for (const r of rehearsalRooms) {
    const city = cityFor(r);
    city.rehearsalRooms!.push({
      id: r.room_id,
      name: r.name,
      name_zh: r.name_zh,
      address: r.address,
      equipment: r.equipment,
      priceInfo: r.price_info,
      intro: r.intro,
      city: r.city_id,
      city_zh: city.name_zh,
      imageUrl: r.image_url,
      contactInfo: r.contact_info,
      dbId: r.id
    });
  }
  for (const s of spots) {
    const city = cityFor(s);
    city.spots!.push({
      id: s.spot_id,
      name: s.name,
      name_zh: s.name_zh,
      type: s.type,
      address: s.address,
      businessHours: s.business_hours,
      intro: s.intro,
      city: s.city_id,
      city_zh: city.name_zh,
      imageUrl: s.image_url,
      contactInfo: s.contact_info,
      socialUrl: s.social_url,
      dbId: s.id
    });
  }
  return data;
}

export type BandUpdate = Pick<Band, "cheerCount" | "viewerHasCheered">;

export function patchBand(data: Directory, bandId: string, updates: BandUpdate): Directory {
  // band_id is unique. Preserve identity for every unaffected city and province.
  for (const [key, province] of Object.entries(data)) {
    for (const [i, city] of province.cities.entries()) {
      const j = city.bands.findIndex(band => band.id === bandId);
      if (j < 0) continue;
      const bands = city.bands.slice();
      bands[j] = { ...bands[j], ...updates };
      bands.sort(compareBands);
      const cities = province.cities.slice();
      cities[i] = { ...city, bands };
      return { ...data, [key]: { ...province, cities } };
    }
  }
  return data;
}
