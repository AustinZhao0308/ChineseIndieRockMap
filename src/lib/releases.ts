import { normalizeShareLink } from "./mapSubmissions";

export const releaseKinds = { album: "专辑", ep: "EP", single: "单曲" } as const;
export const linkPlatforms = {
  netease: "网易云音乐", spotify: "Spotify", apple: "Apple Music", bandcamp: "Bandcamp",
  qq: "QQ 音乐", kuwo: "酷我音乐", amazon: "Amazon Music", deezer: "Deezer", audiomack: "Audiomack",
  xiaohongshu: "小红书", bilibili: "哔哩哔哩", weibo: "微博",
  instagram: "Instagram", youtube: "YouTube", website: "官网", player: "互动播放器", other: "其他",
} as const;
export type Platform = keyof typeof linkPlatforms;
export type CatalogLink = { platform: Platform; label: string; url: string };
export type ReleaseKind = keyof typeof releaseKinds;
export type ReleaseStatus = "draft" | "published" | "archived";
export type Release = {
  id: number; band_id: number; slug: string; title: string;
  kind: ReleaseKind; release_date: string; description: string;
  cover_url: string; status: ReleaseStatus; published_at?: string | null;
};
export type BandHub = {
  id: number; slug: string; name: string; name_zh: string; city_zh: string;
  image_url: string | null; intro: string; genre: string;
};
export type ReleasePageData = { release: Release; band: BandHub; links: CatalogLink[] };
export type BandPageData = { band: BandHub; releases: Release[]; links: CatalogLink[] };

const studioPath = /^\/player-sites\/[\w-]+(?:\/[\w.-]+)*\/?$/;
const uploadPath = /^\/uploads\/(?:[\w.-]+\/)*[\w.-]+$/;

const platformHosts: Partial<Record<Platform, string[]>> = {
  netease: ["music.163.com", "163cn.tv"],
  xiaohongshu: ["xiaohongshu.com", "xhslink.com"],
  spotify: ["spotify.com", "spotify.link"],
  apple: ["music.apple.com", "itunes.apple.com"],
  bandcamp: ["bandcamp.com"],
  qq: ["y.qq.com", "c.y.qq.com"],
  kuwo: ["kuwo.cn"],
  amazon: ["music.amazon.com", "music.amazon.co.uk", "music.amazon.de", "music.amazon.fr", "music.amazon.it", "music.amazon.es",
    "music.amazon.co.jp", "music.amazon.com.au", "music.amazon.ca", "music.amazon.in", "music.amazon.com.br", "music.amazon.com.mx"],
  deezer: ["deezer.com", "dzr.page.link"],
  audiomack: ["audiomack.com"],
  bilibili: ["bilibili.com", "b23.tv"],
  weibo: ["weibo.com", "weibo.cn"],
  instagram: ["instagram.com"],
  youtube: ["youtube.com", "youtu.be"],
};

export function detectCatalogPlatform(value: string): Platform {
  if (studioPath.test(value.trim())) return "player";
  const url = normalizeShareLink(value, "web");
  const hostname = new URL(url).hostname.toLowerCase();
  for (const [platform, hosts] of Object.entries(platformHosts)) {
    if (hosts.some(host => hostname === host || hostname.endsWith("." + host))) return platform as Platform;
  }
  return "website";
}

export function normalizeCatalogLink(value: string, platform: Platform) {
  const input = value.trim();
  if (platform === "player" && studioPath.test(input) && !input.split("/").some(part => part.startsWith("."))) return input;
  return normalizeShareLink(input, platform === "netease" || platform === "xiaohongshu" ? platform : "web");
}

export function normalizeCover(value: string) {
  const input = value.trim();
  if (!input || (uploadPath.test(input) && !input.split("/").some(part => part.startsWith(".")))) return input;
  return normalizeCatalogLink(input, "website");
}

export async function catalogRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || (response.status === 401 ? "请重新登录。" : "无法读取资料，请稍后重试。"));
  }
  return await response.json() as T;
}
