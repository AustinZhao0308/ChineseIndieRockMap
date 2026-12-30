export type ContentType = "event" | "article" | "note";
export type ContentStatus = "draft" | "published" | "archived";

export type Post = {
  id: number;
  slug: string;
  contentType: ContentType;
  status: ContentStatus;
  hasDraft?: boolean;
  liveStatus?: ContentStatus;
  title: string;
  summary: string;
  body: string;
  coverImageURL?: string;
  sourceName?: string;
  externalURL?: string;
  city?: string;
  tags: string[];
  sortOrder?: number;
  featuredEventId?: number | null;
  publishedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};

export type PostDraft = Omit<Post, "id"> & {identity?:{kind:string;id:number;name:string}};
export type EventOption = { id: number; title: string; slug?: string };

export const contentTypeMeta: Record<ContentType, { label: string; description: string }> = {
  event: { label: "旧版演出", description: "历史内容类型；新内容请用文章或图文，并在右侧可选关联演出。" },
  article: { label: "文章", description: "适合报道、采访、导览和较完整的文字内容。" },
  note: { label: "图文", description: "适合类似公众号图文的封面、图片和段落混排。" }
};

export const composerContentTypes: ContentType[] = ["article", "note"];

export const emptyDraft = (contentType: ContentType = "article"): PostDraft => ({
  slug: "",
  contentType,
  status: "draft",
  title: "",
  summary: "",
  body: "",
  coverImageURL: "",
  sourceName: "Catbeer",
  externalURL: "",
  city: "",
  tags: [],
  sortOrder: 0,
  featuredEventId: null,
  publishedAt: null,
  createdAt: null,
  updatedAt: null
});

export const tokenHeaders = (token: string | null, key = "adminToken") => {
  if (!token || localStorage.getItem(key) !== token) throw new Error("账号已切换，请重新打开页面。");
  return { Authorization: `Bearer ${token}` };
};

export const postStatus = (post: Post) => {
  if (post.status === "archived") return "archived" as const;
  if (post.status === "published" && post.publishedAt && new Date(post.publishedAt).getTime() > Date.now()) return "scheduled" as const;
  return post.status;
};

export const statusMeta = {
  draft: { label: "草稿", className: "text-white/48 border-white/12 bg-white/[0.035]" },
  published: { label: "已发布", className: "text-[#b8e5c2] border-[#4f9b62]/35 bg-[#4f9b62]/10" },
  scheduled: { label: "定时发布", className: "text-[#ffd08a] border-[#b67a20]/35 bg-[#b67a20]/10" },
  archived: { label: "已归档", className: "text-white/42 border-white/10 bg-black/15" }
};

const postDate = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" });
const postTime = new Intl.DateTimeFormat("zh-CN", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false
});

export const formatPostDate = (value?: string | null, withTime = false) => {
  if (!value) return "未发布";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "未设置";
  return (withTime ? postTime : postDate).format(date);
};

export const dateTimeInputValue = (value?: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
};

export const serializeDraft = (draft: PostDraft) => ({
  ...draft,
  tags: draft.tags.map(tag => tag.trim()).filter(Boolean),
  publishedAt: draft.publishedAt || null
});
