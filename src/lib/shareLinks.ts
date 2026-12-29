export function normalizeShareLink(value: string, platform: "netease" | "xiaohongshu" | "web") {
  if (!value.trim()) return "";
  const found = new Set<string>();
  const matches = value.matchAll(/https?:\/\/[^\s<>"'“”‘’〈〉《》【】「」『』（）。，、；！？：\u200b-\u200f\ufeff]+/gi);
  for (const [candidate] of matches) {
    try {
      const url = new URL(candidate.replace(/[.,;!?\])}]+$/, ""));
      const host = url.hostname.toLowerCase();
      if (url.username || url.password || !host.includes(".")) continue;
      if (platform === "netease" && host !== "music.163.com" && !host.endsWith(".music.163.com") && host !== "163cn.tv") continue;
      if (platform === "xiaohongshu" && host !== "xiaohongshu.com" && !host.endsWith(".xiaohongshu.com") && host !== "xhslink.com" && !host.endsWith(".xhslink.com")) continue;
      found.add(url.href);
    } catch {
      // A share message may contain other text that resembles a URL.
    }
  }
  if (found.size !== 1) throw new Error(found.size ? "识别到多个链接，请只保留一个。" : "未识别到有效链接，请从平台重新复制分享链接。");
  return [...found][0];
}
