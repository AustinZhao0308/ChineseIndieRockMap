import fallback from "../pic/停靠在.JPG";

export function resolvePosterUrl(url?: string) {
  return !url || url.includes("停靠在.JPG") ? fallback : url;
}
