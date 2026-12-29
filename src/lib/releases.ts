import { normalizeShareLink } from "./shareLinks";

export const releaseKinds = { album: "专辑", ep: "EP", single: "单曲" } as const;
const musicNames = {
  netease: "网易云音乐", qq: "QQ 音乐", spotify: "Spotify", apple: "Apple Music", bandcamp: "Bandcamp",
  kugou: "酷狗音乐", kuwo: "酷我音乐", qishui: "汽水音乐", migu: "咪咕音乐", streetvoice: "街声 StreetVoice",
  soundcloud: "SoundCloud", youtubeMusic: "YouTube Music", tidal: "TIDAL", amazon: "Amazon Music",
  deezer: "Deezer", audiomack: "Audiomack",
} as const;
const socialNames = {
  xiaohongshu: "小红书", bilibili: "哔哩哔哩", douyin: "抖音", instagram: "Instagram", threads: "Threads",
  weibo: "微博", youtube: "YouTube", tiktok: "TikTok", x: "X (Twitter)", facebook: "Facebook",
} as const;
export const linkPlatforms = {
  ...musicNames, ...socialNames, website: "官网", player: "互动播放器", other: "其他",
} as const;
export const musicPlatforms: readonly Platform[] = Object.keys(musicNames) as Platform[];
export const socialPlatforms: readonly Platform[] = Object.keys(socialNames) as Platform[];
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

const platformHosts: Record<keyof typeof musicNames | keyof typeof socialNames, string[]> = {
  netease: ["music.163.com", "163cn.tv"],
  xiaohongshu: ["xiaohongshu.com", "xhslink.com"],
  spotify: ["spotify.com", "spotify.link"],
  apple: ["music.apple.com", "itunes.apple.com"],
  bandcamp: ["bandcamp.com"],
  qq: ["y.qq.com"],
  kugou: ["kugou.com"],
  qishui: ["qishui.douyin.com"],
  migu: ["music.migu.cn"],
  streetvoice: ["streetvoice.com", "streetvoice.cn"],
  soundcloud: ["soundcloud.com", "snd.sc"],
  youtubeMusic: ["music.youtube.com"],
  tidal: ["tidal.com"],
  kuwo: ["kuwo.cn"],
  amazon: ["music.amazon.com", "music.amazon.co.uk", "music.amazon.de", "music.amazon.fr", "music.amazon.it", "music.amazon.es",
    "music.amazon.co.jp", "music.amazon.com.au", "music.amazon.ca", "music.amazon.in", "music.amazon.com.br", "music.amazon.com.mx"],
  deezer: ["deezer.com", "dzr.page.link"],
  audiomack: ["audiomack.com"],
  bilibili: ["bilibili.com", "b23.tv"],
  weibo: ["weibo.com", "weibo.cn"],
  douyin: ["douyin.com", "iesdouyin.com"],
  instagram: ["instagram.com", "instagr.am"],
  threads: ["threads.com", "threads.net"],
  tiktok: ["tiktok.com"],
  x: ["x.com", "twitter.com"],
  facebook: ["facebook.com", "fb.me"],
  youtube: ["youtube.com", "youtu.be"],
};

export function detectCatalogPlatform(value: string): Platform {
  if (studioPath.test(value.trim())) return "player";
  const url = normalizeShareLink(value, "web");
  const hostname = new URL(url).hostname.toLowerCase();
  // Match music subdomains (YouTube Music, 汽水音乐) before their social parent domains.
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

export function normalizeBandLink(value: string, platform: Platform) {
  if (platform === "player") throw new Error("互动播放器请添加在发行作品的链接里。");
  const url = normalizeCatalogLink(value, platform);
  if (url && Object.hasOwn(platformHosts, platform) && detectCatalogPlatform(url) !== platform) {
    throw new Error(`请填写${linkPlatforms[platform]}的网址，或选择对应的平台。`);
  }
  return url;
}

// New artist links must match the selected platform. Preserve unedited
// historical values and the existing release editor's more flexible format.
export function readCatalogLinks(input: unknown, band: boolean, original?: CatalogLink[]): CatalogLink[] {
  if (!Array.isArray(input) || input.length > 30) throw new Error("最多可填写 30 条平台链接。");
  const legacy = new Set<string>();
  const urls = new Set<string>();
  return input.map((row, index) => {
    const { platform, label = "", url } = row ?? {};
    const prefix = `第 ${index + 1} 条链接`;
    if (typeof platform !== "string" || !Object.hasOwn(linkPlatforms, platform) || (band && platform === "player")) {
      throw new Error(`${prefix}的平台无效。`);
    }
    const key = platform as Platform;
    const fixed = band && (key === "netease" || key === "xiaohongshu");
    if (fixed && legacy.has(key)) throw new Error("网易云音乐和小红书各填一个艺人主页链接。");
    if (fixed) legacy.add(key);
    if (typeof label !== "string" || label.trim().length > 45 || (key === "other" && !label.trim())) {
      throw new Error(`${prefix}请填写有效的按钮名称，最多 45 个字符。`);
    }
    const name = fixed ? "" : label.trim();
    try {
      if (typeof url !== "string" || !url.trim()) throw new Error("请填写网址。");
      const unchanged = original?.some(link => link.platform === key && link.url === url && link.label === name);
      if (!unchanged && url.trim().length > 2048) throw new Error("网址最多 2048 个字符。");
      const href = unchanged ? url : band ? normalizeBandLink(url, key) : normalizeCatalogLink(url, key);
      if (!unchanged && href.length > 2048) throw new Error("网址最多 2048 个字符。");
      if (band && urls.has(href)) throw new Error("这条网址已添加，请不要重复填写。");
      urls.add(href);
      return { platform: key, label: name, url: href };
    } catch (error) {
      throw new Error(`${prefix}：${(error as Error).message}`);
    }
  });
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

// The map and the artist page share the same listening and social shortcuts.
export function orderBandLinks(links: CatalogLink[]) {
  const valid = links.filter(link => /^https?:\/\//i.test(link?.url));
  const primary = valid.find(link => link.platform === "netease") ?? valid.find(link => musicPlatforms.includes(link.platform));
  const social = valid.find(link => link.platform === "xiaohongshu") ?? valid.find(link => socialPlatforms.includes(link.platform));
  const ordered: CatalogLink[] = [];
  for (const link of [primary, social, ...valid]) {
    if (link && !ordered.some(row => row.url === link.url)) ordered.push(link);
  }
  return { primary, ordered };
}
