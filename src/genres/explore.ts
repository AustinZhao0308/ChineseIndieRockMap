import { bandTags, findGenre, genres, type Genre } from "./catalog";
import { normalizeLabel } from "./matching";
import relations from "./relations.json";

export type BandRow = {
  id: number; name: string; name_zh: string; city_zh: string; genre: string;
  image_url?: string | null; cheerCount?: number;
};
export type Artist = {
  id: number; title: string; city: string; image?: string | null; tags: readonly string[]; cheers: number;
};
export type Network = Map<string, Artist[]>;
export type Neighbor = { genre: Genre; kind: string };
const order = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

function compare(a: Artist, b: Artist) {
  return b.cheers - a.cheers || order.compare(a.title, b.title) || a.id - b.id;
}

export function groupBands(bands: BandRow[]) {
  const groups: Network = new Map();
  for (const band of bands) {
    if (!band || !Number.isSafeInteger(band.id) || typeof band.genre !== "string") continue;
    const tags = bandTags(band.id, band.genre);
    const artist = {
      id: band.id, title: (band.name_zh || band.name || "").trim(), tags,
      city: band.city_zh?.trim().replace(/市$/, "") || "", image: band.image_url, cheers: Number(band.cheerCount) || 0,
    };
    for (const tag of tags) {
      if (!findGenre(tag)) continue;
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag)!.push(artist);
    }
  }
  for (const artists of groups.values()) artists.sort(compare);
  return groups;
}

// Only this route imports the graph. Preserve direction and distinguish
// subgenres from influences, fusions and editorial scene associations.
const incoming = new Map<string, Neighbor[]>();
const outgoing = new Map<string, Neighbor[]>();
function add(map: Map<string, Neighbor[]>, key: string, kind: string, name: string) {
  if (!map.has(key)) map.set(key, []);
  map.get(key)!.push({ genre: findGenre(name)!, kind });
}
for (const [origin, kind, target] of relations) {
  add(outgoing, origin, kind, target);
  add(incoming, target, kind, origin);
}

export function connections(name: string, groups: Network) {
  const priority = ["分支", "融合", "场景", "地域", "影响", "关联"];
  function ranked(map: Map<string, Neighbor[]>) {
    return [...(map.get(name) ?? [])].sort((a, b) =>
      Number(groups.has(b.genre.name)) - Number(groups.has(a.genre.name))
      || priority.indexOf(a.kind) - priority.indexOf(b.kind)
      || (groups.get(b.genre.name)?.length ?? 0) - (groups.get(a.genre.name)?.length ?? 0)
      || a.genre.name.localeCompare(b.genre.name, "en"));
  }
  return { parents: ranked(incoming), children: ranked(outgoing) };
}

export function withSubgenres(name: string, groups: Network) {
  const artists = new Map<number, Artist>();
  const visited = new Set([name]);
  for (const key of visited) {
    for (const band of groups.get(key) ?? []) artists.set(band.id, band);
    for (const { kind, genre } of outgoing.get(key) ?? []) {
      if (kind === "分支") visited.add(genre.name);
    }
  }
  return [...artists.values()].sort(compare);
}

const vocabulary = genres.map(genre => ({
  genre, keys: [genre.name, genre.zh, ...genre.aliases].filter(Boolean).map(normalizeLabel),
}));
export function searchGenres(phrase: string, groups: Network, all: boolean) {
  const q = normalizeLabel(phrase);
  return vocabulary.flatMap(({ genre, keys }) => {
    const count = groups.get(genre.name)?.length ?? 0;
    if (!q && !all && !count) return [];
    const rank = !q || keys.includes(q) ? 0 : keys.some(key => key.startsWith(q)) ? 1 : 2;
    if (rank === 2 && !keys.some(key => key.includes(q))) return [];
    return [{ genre, count, rank }];
  }).sort((a, b) => a.rank - b.rank || b.count - a.count || a.genre.name.localeCompare(b.genre.name, "en"));
}
