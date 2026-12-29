import { bandTags, findGenre } from "./catalog";
import { splitLabels } from "./matching";

export const genreLimit = 100;

// Keep the wire format shared with older clients. Never reinterpret a legacy
// field when a correction only changes other details.
export function selectedGenres(raw: unknown, original?: string, optional = false) {
  if (typeof raw !== "string") throw new Error("请从列表选择音乐风格。");
  if (raw === original) return raw;
  if (optional && !raw.trim()) return "";
  if (raw.length > 8000) throw new Error("风格内容过长。");
  const parts = splitLabels(raw);
  if (!parts.length) throw new Error("请至少选择一种音乐风格。");
  for (const part of parts) {
    if (!findGenre(part)) throw new Error("未收录的风格「" + part.slice(0, 45) + "」，请从列表重新选择。");
  }
  const value = bandTags(undefined, raw).join(" / ");
  if (value.length > genreLimit) throw new Error("风格组合超过 100 个字符，请减少标签。");
  return value;
}
