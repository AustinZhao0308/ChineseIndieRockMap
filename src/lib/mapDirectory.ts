import { splitLabels } from "../genres/matching";
import type { Province, Band, Venue, Spot, RehearsalRoom } from "../data";
import { normalizeShareLink } from "./shareLinks";

export const categories = { bands: "乐队", venues: "场地", rehearsalRooms: "排练室", spots: "城市角落" };
export type Kind = keyof typeof categories;
export type Entry = Band | Venue | Spot | RehearsalRoom;
export type Hit = { province: string; kind: Kind; item: Entry };
export const kinds = Object.keys(categories) as Kind[];

export function detailKey(kind: Kind, id: number) {
  return kind + "." + id;
}

export function findDetail(data: Record<string, Province>, key: string): Hit | undefined {
  const match = /^(bands|venues|rehearsalRooms|spots)\.([1-9]\d*)$/.exec(key);
  if (!match) return;
  const kind = match[1] as Kind;
  for (const [province, group] of Object.entries(data)) {
    for (const city of group.cities) {
      const item = city[kind]?.find(row => row.dbId === Number(match[2]));
      if (item) return { province, kind, item };
    }
  }
}

const fold = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\s·._-]+/g, "");
export function searchDirectory(data: Record<string, Province>, text: string, filter?: Kind) {
  const tokens = text.trim().split(/\s+/).map(fold).filter(Boolean);
  const results: (Hit & { rank: number })[] = [];
  if (text.trim() && !tokens.some(t => /[\p{L}\p{N}]/u.test(t))) return results;
  for (const [province, group] of Object.entries(data)) {
    for (const city of group.cities) {
      for (const kind of filter ? [filter] : kinds) {
        for (const item of city[kind] ?? []) {
          const names = [item.name_zh, item.name].map(value => fold(value || ""));
          const fields = [...names, ...[province, group.name, city.name, city.name_zh, categories[kind],
            "genre" in item ? item.genreKeywords ?? item.genre : item.address, "type" in item ? item.type : ""].map(value => fold(value || ""))];
          if (!tokens.every(token => fields.some(field => field.includes(token)))) continue;
          const rank = names.includes(tokens.join("")) ? 0 : names.some(name => tokens.every(t => name.includes(t))) ? 1 : 2;
          results.push({ province, kind, item, rank });
        }
      }
    }
  }
  return results.sort((a, b) => a.rank - b.rank);
}

// Interpret old share text at read time. Never rewrite the admin's source fields.
export function publicBandLinks(music?: string, social?: string) {
  const links: { netease?: string; xiaohongshu?: string } = {};
  for (const platform of ["netease", "xiaohongshu"] as const) {
    for (const candidate of platform === "netease" ? [music, social] : [social, music]) {
      if (!candidate?.trim()) continue;
      try {
        links[platform] = normalizeShareLink(candidate, platform);
        break;
      } catch { /* The legacy fields may be transposed. */ }
    }
  }
  return links;
}

export function uniqueGenre(value: string) {
  const seen = new Set<string>();
  return splitLabels(value).filter(tag => {
    const key = tag.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(" / ");
}

export function thumbnail(url: string) {
  return /^\/uploads\/[\w-]+\.(jpe?g|png|webp)$/i.test(url) ? url.replace("/uploads/", "/map-thumbs/") : url;
}

// Draw without replacement. Avoid consecutive repeats across round boundaries.
export function drawBand(bands: readonly { province: string; id: number }[], seen: Set<number>, last?: number) {
  if (!bands.length) return;
  let choices = bands.filter(band => !seen.has(band.id));
  if (!choices.length) {
    seen.clear();
    choices = bands.filter(band => band.id !== last);
  }
  const band = choices.length ? choices[Math.floor(Math.random() * choices.length)] : bands[0];
  seen.add(band.id);
  return band;
}
