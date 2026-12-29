import { normalizeShareLink } from "./shareLinks";
import { readCatalogLinks, type CatalogLink } from "./releases";
import { selectedGenres } from "../genres/selection";
export const submissionLabels = {
  band: "乐队",
  venue: "场地",
  room: "排练房",
  spot: "城市角落",
};

export type SubmissionKind = keyof typeof submissionLabels;
type TextKey = "name_zh" | "name" | "intro" | "image_url" | "contact_info" | "genre" | "netease_url" | "xiaohongshu_url"
  | "address" | "capacity" | "ticket_url" | "equipment" | "price_info" | "type" | "business_hours" | "social_url"
  | "province_id" | "city_id" | "province_zh" | "city_zh" | "submission_note";
export type SubmissionFields = Partial<Record<TextKey, string>> & { links?: CatalogLink[] };
export type Region = { en: string; zh: string; cities: { en: string; zh: string }[] };
export type SubmissionField = {
  key: TextKey;
  label: string;
  max: number;
  required?: boolean;
  multiline?: boolean;
  link?: "netease" | "xiaohongshu" | "web";
};

export const contactMethods = {
  email: { label: "邮箱", placeholder: "name@example.com" },
  wechat: { label: "微信", placeholder: "填写微信号" },
  phone: { label: "电话", placeholder: "填写电话号码" },
  other: { label: "其他", placeholder: "填写公开联系方式" },
};

export function parseMapContact(value: string): { method: keyof typeof contactMethods | ""; value: string } {
  for (const method of Object.keys(contactMethods) as (keyof typeof contactMethods)[]) {
    if (value.startsWith(method + ":")) return { method, value: value.slice(method.length + 1) };
  }
  if (!value.trim()) return { method: "", value: "" };
  return { method: value.includes("@") ? "email" : "wechat", value: value.trim() };
}

function validateContact(input: string) {
  const contact = parseMapContact(input);
  const { method } = contact;
  const value = contact.value.trim();
  if (!method) return "";
  if (!value) throw new Error("请填写所选的联系方式，或选择不公开。");
  if (method === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error("请输入有效的邮箱地址。");
  if (method === "phone" && (!/^\+?[\d ()-]+$/.test(value) || value.replace(/\D/g, "").length < 5)) throw new Error("请输入有效的电话号码。");
  return `${method}:${value}`;
}

const commonFields: SubmissionField[] = [
  { key: "name_zh", label: "地图显示名称", max: 100, required: true },
  { key: "name", label: "英文名或别名", max: 100 },
  { key: "intro", label: "简介", max: 3000, required: true, multiline: true },
  { key: "image_url", label: "公开图片链接", max: 2048, link: "web" },
  { key: "contact_info", label: "可公开的联系方式", max: 300 },
];

const address: SubmissionField = { key: "address", label: "地址", max: 300, required: true };
const categoryFields: Record<SubmissionKind, SubmissionField[]> = {
  band: [
    { key: "genre", label: "音乐风格", max: 100, required: true },
    { key: "netease_url", label: "网易云音乐链接", max: 2048, link: "netease" },
    { key: "xiaohongshu_url", label: "小红书链接", max: 2048, link: "xiaohongshu" },
  ],
  venue: [
    address,
    { key: "capacity", label: "容纳人数", max: 7 },
    { key: "ticket_url", label: "购票链接", max: 2048, link: "web" },
  ],
  room: [
    address,
    { key: "equipment", label: "设备情况", max: 600, multiline: true },
    { key: "price_info", label: "收费说明", max: 300 },
  ],
  spot: [
    address,
    { key: "type", label: "城市角落类型", max: 100, required: true },
    { key: "business_hours", label: "营业时间", max: 150 },
    { key: "social_url", label: "社交平台或官网链接", max: 2048, link: "web" },
  ],
};

export const fieldsFor = (kind: SubmissionKind) => [...commonFields, ...categoryFields[kind]];

export function mapEntrySnapshot(kind: SubmissionKind, entry: Record<string, unknown>): SubmissionFields {
  const keys = ["province_id", "city_id", ...fieldsFor(kind).map(field => field.key)];
  const fields: SubmissionFields = Object.fromEntries(keys.map(key => [key, String(entry[key] ?? "")]));
  if (kind === "band" && Array.isArray(entry.links)) fields.links = entry.links;
  return fields;
}

// Older drafts only know the two original columns. Keep them intact until
// a reviewer explicitly changes links. A present empty list means “remove all”.
export function submissionLinks(entry: Record<string, unknown>, extra: CatalogLink[] = []): CatalogLink[] {
  if (Array.isArray(entry.links)) return entry.links;
  const links: CatalogLink[] = [];
  for (const platform of ["netease", "xiaohongshu"] as const) {
    const url = entry[platform + "_url"];
    if (typeof url === "string" && url.trim()) links.push({ platform, label: "", url });
  }
  return links.concat(extra.filter(link => !isLegacyLink(link)));
}

export function isLegacyLink(link: CatalogLink) {
  return link.platform === "netease" || link.platform === "xiaohongshu";
}

export function isSubmissionKind(value: unknown): value is SubmissionKind {
  return typeof value === "string" && Object.hasOwn(submissionLabels, value);
}

export function validateSubmission(kind: SubmissionKind, input: unknown, regions: Region[], existing?: Record<string, unknown> | null) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("请填写报名资料。");
  const raw = input as Record<string, unknown>;
  const province = regions.find(region => region.en === raw.province_id);
  const city = province?.cities.find(item => item.en === raw.city_id);
  const snapshot = existing && mapEntrySnapshot(kind, existing);
  const sameRegion = snapshot && raw.province_id === snapshot.province_id && raw.city_id === snapshot.city_id;
  if (!sameRegion && (!province || !city)) throw new Error("请选择有效的省份和城市。");
  const values: SubmissionFields = sameRegion ? {
    province_id: snapshot.province_id, city_id: snapshot.city_id,
    province_zh: String(existing.province_zh ?? ""), city_zh: String(existing.city_zh ?? ""),
  } : { province_id: province!.en, province_zh: province!.zh, city_id: city!.en, city_zh: city!.zh };
  if (kind === "band" && raw.links !== undefined) {
    try {
      const previous = submissionLinks(snapshot ?? {});
      values.links = Array.isArray(raw.links) && sameSubmissionLinks(previous, raw.links)
        ? previous : readCatalogLinks(raw.links, true, previous);
    } catch (error) {
      throw new Error(`平台链接：${(error as Error).message}`);
    }
    values.netease_url = values.links.find(link => link.platform === "netease")?.url ?? "";
    values.xiaohongshu_url = values.links.find(link => link.platform === "xiaohongshu")?.url ?? "";
  }
  for (const field of fieldsFor(kind)) {
    if (values.links && (field.key === "netease_url" || field.key === "xiaohongshu_url")) continue;
    const original = raw[field.key];
    if (original != null && typeof original !== "string") throw new Error(`${field.label}格式不正确。`);
    if (snapshot && original === snapshot[field.key]) {
      values[field.key] = snapshot[field.key];
      continue;
    }
    let value = typeof original === "string" ? original.trim() : "";
    if (field.key === "genre" && !value) throw new Error("请至少选择一种音乐风格。");
    if (field.required && !value) throw new Error(`请填写${field.label}。`);
    if (field.key === "genre") value = selectedGenres(value);
    if (field.link && value) {
      if (value.length > 8000) throw new Error(`${field.label}的分享文案过长。`);
      try {
        value = normalizeShareLink(value, field.link);
      } catch (error) {
        throw new Error(`${field.label}：${(error as Error).message}`);
      }
    }
    if (value.length > field.max) throw new Error(`${field.label}最多填写 ${field.max} 个字符。`);
    if (field.key === "capacity" && value && !/^[1-9]\d*$/.test(value)) throw new Error("容纳人数请填写正整数。");
    values[field.key] = field.key === "contact_info" ? validateContact(value) : value;
  }
  if (raw.submission_note != null && (typeof raw.submission_note !== "string" || raw.submission_note.trim().length > 500)) {
    throw new Error("审核说明最多填写 500 个字符。");
  }
  values.submission_note = typeof raw.submission_note === "string" ? raw.submission_note.trim() : "";
  if (!snapshot || raw.name !== snapshot.name) values.name ||= values.name_zh;
  return values;
}

export function changedMapKeys(kind: SubmissionKind, values: SubmissionFields, original: SubmissionFields, file = false) {
  const grouped = kind === "band" && values.links !== undefined;
  const keys = ["province_id", "city_id", ...fieldsFor(kind).map(field => field.key)];
  const changes = keys.filter(key => {
    if (grouped && (key === "netease_url" || key === "xiaohongshu_url")) return false;
    const next = (values[key] ?? "").trim();
    if (key === "image_url") return file || Boolean(next && next !== original[key]);
    return next !== (original[key] ?? "").trim();
  });
  if (grouped && !sameSubmissionLinks(values.links, submissionLinks(original))) changes.push("links");
  return changes;
}

export function sameSubmissionLinks(a: CatalogLink[], b: CatalogLink[]) {
  return a.length === b.length && a.every((link, index) => {
    const other = b[index];
    return link.platform === other?.platform && link.url === other.url && link.label === other.label;
  });
}
