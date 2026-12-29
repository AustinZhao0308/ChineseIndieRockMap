import labels from "./labels.json";
import overrides from "./overrides.json";
import { createMatcher, normalizeLabel, sourceKey } from "./matching";

export const genres = labels.map(([name, zh, ...aliases]) => ({
  name, zh, aliases, slug: normalizeLabel(name).replaceAll(" ", "-"),
}));
export type Genre = typeof genres[number];

const byName = new Map(genres.map(g => [g.name, g]));
const bySlug = new Map(genres.map(g => [g.slug, g]));
const { resolve, match } = createMatcher(labels);
const reviewed = new Map((overrides as [number, string, string[]][]).map(([id, original, tags]) => [id, { original, tags }]));

export function findGenre(value: string) {
  return byName.get(value) ?? byName.get(resolve(value) ?? "");
}
export function genreFromSlug(slug: string) {
  return bySlug.get(slug) ?? findGenre(slug) ?? findGenre(slug.replaceAll("-", " "));
}
export function genrePath(genre: Genre) {
  return "/genres/" + encodeURIComponent(genre.slug);
}

// An editor's decision is specific to the band AND its original field.
// A subsequent edit takes precedence, even if the band ID is unchanged.
export function bandTags(id: number | undefined, raw: string): readonly string[] {
  const entry = id && reviewed.get(id);
  if (entry && entry.original === sourceKey(raw)) return entry.tags;
  return match(raw);
}

export function searchableGenres(tags: readonly string[]) {
  return tags.flatMap(name => {
    const g = byName.get(name);
    return g ? [g.name, g.zh, ...g.aliases] : [name];
  }).join(" ");
}

export const vocabulary = genres.map(genre => ({
  genre, keys: [genre.name, genre.zh, ...genre.aliases].filter(Boolean).map(normalizeLabel),
}));
