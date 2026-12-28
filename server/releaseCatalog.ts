import { publicBandLinks, uniqueGenre } from "../src/lib/mapDirectory";
import type { Application, RequestHandler } from "express";
import type Database from "better-sqlite3";
import { linkPlatforms, normalizeCatalogLink, normalizeCover, releaseKinds, type BandHub, type CatalogLink, type Platform, type Release } from "../src/lib/releases";

const slugPattern = /^(?!\d+$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const bandProjection = "id, COALESCE(public_slug, CAST(id AS TEXT)) AS slug, name, name_zh, city_zh, image_url, intro, genre";
const publicBandPath = (slug: string) => "/bands/" + encodeURIComponent(slug);
const adminRoot = "/api/admin/music-catalog";

function field(value: unknown, label: string, max: number, required = false) {
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) {
    throw new Error(`${label}${required ? "必填，且" : ""}最多 ${max} 个字符。`);
  }
  return value.trim();
}

function readLinks(input: unknown, band: boolean): CatalogLink[] {
  if (!Array.isArray(input) || input.length > 30) throw new Error("最多可填写 30 条平台链接。");
  return input.map((row, index) => {
    const { platform, label, url } = row ?? {};
    if (typeof platform !== "string" || !Object.hasOwn(linkPlatforms, platform) || (band && platform === "player")) {
      throw new Error(`第 ${index + 1} 条链接的平台无效。`);
    }
    const key = platform as Platform;
    const name = field(label ?? "", "按钮名称", 45, key === "other");
    try {
      return { platform: key, label: name, url: normalizeCatalogLink(field(url, "网址", 2048, true), key) };
    } catch (error) {
      throw new Error(`第 ${index + 1} 条链接：${(error as Error).message}`);
    }
  });
}

export function saveBandHub(db: Database.Database, id: number, input: { slug?: unknown; links?: unknown }) {
  const band = db.prepare("SELECT public_slug FROM bands WHERE id = ?").get(id) as { public_slug: string | null } | undefined;
  if (!band) throw new Error("找不到这支乐队。");
  const slug = field(input.slug ?? "", "乐队地址", 100);
  if (slug && !slugPattern.test(slug)) throw new Error("地址只接受小写字母、数字、连字符，不能全为数字。");
  if (band.public_slug && slug !== band.public_slug) throw new Error("乐队主页地址已固定。");
  const links = readLinks(input.links, true);
  const legacy = links.filter(link => link.platform === "netease" || link.platform === "xiaohongshu");
  if (new Set(legacy.map(link => link.platform)).size !== legacy.length) throw new Error("网易云音乐和小红书各填一个艺人主页链接。");
  db.prepare("UPDATE bands SET public_slug = ?, netease_url = ?, xiaohongshu_url = ? WHERE id = ?").run(
    slug || null, legacy.find(link => link.platform === "netease")?.url ?? null,
    legacy.find(link => link.platform === "xiaohongshu")?.url ?? null, id,
  );
  db.prepare("DELETE FROM band_links WHERE band_id = ?").run(id);
  const insert = db.prepare("INSERT INTO band_links (band_id, position, platform, label, url) VALUES (?, ?, ?, ?, ?)");
  links.filter(link => !legacy.includes(link)).forEach((link, position) => insert.run(id, position, link.platform, link.label, link.url));
}

export function registerReleaseCatalog(app: Application, db: Database.Database, assertLogin: RequestHandler, assertAdmin: RequestHandler) {
  const columns = db.pragma("table_info(bands)") as { name: string }[];
  if (!columns.some(column => column.name === "public_slug")) db.exec("ALTER TABLE bands ADD COLUMN public_slug TEXT");
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_band_public_slug ON bands(public_slug);
    CREATE TABLE IF NOT EXISTS releases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      band_id INTEGER NOT NULL REFERENCES bands(id) ON DELETE RESTRICT,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('album','ep','single')),
      release_date TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      cover_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
      published_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_releases_by_band ON releases(band_id,status,release_date);
    CREATE TABLE IF NOT EXISTS release_links (
      release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      platform TEXT NOT NULL,
      label TEXT NOT NULL,
      url TEXT NOT NULL,
      PRIMARY KEY (release_id, position)
    );
    CREATE TABLE IF NOT EXISTS band_links (
      band_id INTEGER NOT NULL REFERENCES bands(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      platform TEXT NOT NULL,
      label TEXT NOT NULL,
      url TEXT NOT NULL,
      PRIMARY KEY (band_id, position)
    );
  `);

  function findBand(key: string) {
    return (/^\d+$/.test(key)
      ? db.prepare(`SELECT ${bandProjection} FROM bands WHERE id = ?`).get(Number(key))
      : db.prepare(`SELECT ${bandProjection} FROM bands WHERE public_slug = ?`).get(key)) as BandHub | undefined;
  }

  function getBandLinks(id: number, forEditing = false) {
    const rows = db.prepare("SELECT platform, label, url FROM band_links WHERE band_id = ? ORDER BY position").all(id) as CatalogLink[];
    const legacy = db.prepare("SELECT netease_url, xiaohongshu_url FROM bands WHERE id = ?").get(id) as
      { netease_url: string | null; xiaohongshu_url: string | null };
    if (!forEditing) {
      const links = publicBandLinks(legacy.netease_url, legacy.xiaohongshu_url);
      for (const platform of ["netease", "xiaohongshu"] as const) {
        const url = links[platform];
        if (url && !rows.some(row => row.url === url)) rows.push({ platform, label: "", url });
      }
      return rows;
    }
    for (const platform of ["netease", "xiaohongshu"] as const) {
      const url = legacy[`${platform}_url`];
      if (!url) continue;
      try { rows.push({ platform, label: "", url: normalizeCatalogLink(url, platform) }); } catch { rows.push({ platform, label: "", url }); }
    }
    return rows;
  }

  const getReleaseLinks = (id: number) => db.prepare("SELECT platform, label, url FROM release_links WHERE release_id = ? ORDER BY position").all(id) as CatalogLink[];
  const findPublicRelease = (slug: string) => db.prepare("SELECT * FROM releases WHERE slug = ? AND status = 'published'").get(slug) as Release | undefined;
  const bandReleases = (id: number) => db.prepare("SELECT * FROM releases WHERE band_id = ? AND status = 'published' ORDER BY release_date DESC, id DESC").all(id);

  app.get("/api/band-hubs/:key", (req, res) => {
    const band = findBand(req.params.key);
    if (!band) return res.status(404).json({ error: "找不到这支乐队。" });
    res.json({ band: { ...band, genre: uniqueGenre(band.genre) }, links: getBandLinks(band.id), releases: bandReleases(band.id) });
  });

  app.get("/api/releases/:slug", (req, res) => {
    const release = findPublicRelease(req.params.slug);
    if (!release) return res.status(404).json({ error: "这张作品尚未公开，或地址已失效。" });
    const band = findBand(String(release.band_id));
    if (!band) return res.status(404).json({ error: "找不到关联乐队。" });
    res.json({ release, band, links: getReleaseLinks(release.id) });
  });

  app.get(adminRoot, assertLogin, assertAdmin, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      bands: db.prepare(`SELECT ${bandProjection} FROM bands ORDER BY name_zh COLLATE NOCASE, id`).all(),
      releases: db.prepare("SELECT * FROM releases ORDER BY id DESC").all(),
    });
  });

  app.get(adminRoot + "/bands/:id", assertLogin, assertAdmin, (req, res) => {
    const band = findBand(req.params.id);
    if (!band) return res.status(404).json({ error: "找不到这支乐队。" });
    res.setHeader("Cache-Control", "no-store");
    res.json({ band, links: getBandLinks(band.id, true) });
  });

  app.get(adminRoot + "/releases/:id", assertLogin, assertAdmin, (req, res) => {
    const release = db.prepare("SELECT * FROM releases WHERE id = ?").get(req.params.id) as Release | undefined;
    if (!release) return res.status(404).json({ error: "找不到这张作品。" });
    res.setHeader("Cache-Control", "no-store");
    res.json({ release, band: findBand(String(release.band_id)), links: getReleaseLinks(release.id) });
  });

  const saveRelease = db.transaction((id: number | null, body: Record<string, unknown>) => {
    const bandId = Number(body.band_id);
    if (!Number.isSafeInteger(bandId) || !findBand(String(bandId))) throw new Error("请选择已收录的乐队。");
    const title = field(body.title, "作品名", 150, true);
    const slug = field(body.slug, "作品地址", 100, true);
    if (!slugPattern.test(slug)) throw new Error("地址只接受小写字母、数字、连字符，不能全为数字。");
    const kind = body.kind;
    if (typeof kind !== "string" || !Object.hasOwn(releaseKinds, kind)) throw new Error("请选择发行类型。");
    const status = body.status;
    if (status !== "draft" && status !== "published" && status !== "archived") throw new Error("发布状态无效。");
    const date = field(body.release_date ?? "", "发行日期", 10);
    if (date) {
      const parsed = new Date(date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new Error("发行日期无效。");
    }
    const description = field(body.description ?? "", "作品简介", 4000);
    const cover = normalizeCover(field(body.cover_url ?? "", "封面地址", 2048));
    const links = readLinks(body.links, false);
    if (id != null) {
      const old = db.prepare("SELECT slug, published_at FROM releases WHERE id = ?").get(id) as { slug: string; published_at: string | null } | undefined;
      if (!old) throw new Error("找不到这张作品。");
      if (old.published_at && old.slug !== slug) throw new Error("作品已对外公布，不能修改分享地址。");
      db.prepare(`UPDATE releases SET band_id=?, slug=?, title=?, kind=?, release_date=?, description=?, cover_url=?, status=?,
        published_at = COALESCE(published_at, CASE WHEN ? = 'published' THEN CURRENT_TIMESTAMP END) WHERE id=?`)
        .run(bandId, slug, title, kind, date, description, cover, status, status, id);
    } else {
      id = Number(db.prepare(`INSERT INTO releases (band_id,slug,title,kind,release_date,description,cover_url,status,published_at)
        VALUES (?,?,?,?,?,?,?,?,CASE WHEN ? = 'published' THEN CURRENT_TIMESTAMP END)`)
        .run(bandId, slug, title, kind, date, description, cover, status, status).lastInsertRowid);
    }
    db.prepare("DELETE FROM release_links WHERE release_id = ?").run(id);
    const insert = db.prepare("INSERT INTO release_links (release_id,position,platform,label,url) VALUES (?,?,?,?,?)");
    links.forEach((link, position) => insert.run(id, position, link.platform, link.label, link.url));
    return id;
  });

  app.post(adminRoot + "/releases", assertLogin, assertAdmin, (req, res) => {
    try { res.status(201).json({ id: saveRelease.immediate(null, req.body) }); } catch (error) { sendEditError(res, error); }
  });
  app.put(adminRoot + "/releases/:id", assertLogin, assertAdmin, (req, res) => {
    try { res.json({ id: saveRelease.immediate(Number(req.params.id), req.body) }); } catch (error) { sendEditError(res, error); }
  });

  return (pathname: string) => {
    const match = /^\/(bands|releases)\/([a-z0-9-]+)\/?$/.exec(pathname);
    if (!match) return null;
    if (match[1] === "bands") {
      const band = findBand(match[2]);
      return band && { title: band.name_zh, description: band.intro || band.genre, image: band.image_url, path: publicBandPath(band.slug) };
    }
    const release = findPublicRelease(match[2]);
    const band = release && findBand(String(release.band_id));
    return release && band && { title: `${release.title} · ${band.name_zh}`, description: release.description || band.intro,
      image: release.cover_url, path: "/releases/" + release.slug };
  };
}

function sendEditError(res: import("express").Response, error: unknown) {
  const message = (error as Error).message;
  if ((error as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") return res.status(409).json({ error: "这个分享地址已被使用。" });
  if ((error as { code?: string }).code?.startsWith("SQLITE_")) return res.status(500).json({ error: "保存失败，请稍后重试。" });
  res.status(400).json({ error: message || "资料有误。" });
}

export function catalogMetadata(html: string, meta: { title: string; description: string; image: string | null; path: string }, origin: string) {
  const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
  const absolute = (value: string) => {
    try {
      const url = new URL(value, origin);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch { return ""; }
  };
  const properties = { "og:title": meta.title, "og:description": meta.description.slice(0, 180),
    "og:image": meta.image ? absolute(meta.image) : "", "og:url": absolute(meta.path), "og:type": "website" };
  const tags = Object.entries(properties).filter(([, value]) => value)
    .map(([name, value]) => `<meta property="${name}" content="${escape(value)}">`).join("\n");
  return html.replace(/<title>.*?<\/title>/s, () => `<title>${escape(meta.title)} · 独立摇滚地图</title>`)
    .replace("</head>", () => `${tags}\n</head>`);
}
