import { thumbnail } from "../src/lib/mapDirectory";
import { validSubmissionId } from "../src/lib/communitySubmission";
import { communityImageLimit } from "../src/lib/communityImages";
import { initializeOrganizationFollows, setOrganizationFollow } from "./organizationFollows";
import { attendanceOptions, attendanceHistory } from "./attendance";
import { stopTime } from "../src/lib/eventArchive";
import {studioMedia} from "./studioMedia";
import { genres } from "../src/genres/catalog";
import { aliyunScanner, contentSafety, type Scanner } from "./contentSafety";
import type { Express, RequestHandler, Request } from "express";
import type Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import jwt from "jsonwebtoken";
import multer from "multer";

type Guards = {
  login: RequestHandler;
  optional: RequestHandler;
  admin: RequestHandler[];
  limit: RequestHandler;
};
const uid = (req: Request): number =>
  (req as any).appUser?.onboarding ? 0 : (req as any).appUser?.userId || 0;
const clean = (s: unknown) => (typeof s === "string" ? s.trim() : "");
const fold = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{Z}\p{Cf}\s]/gu, "");
const fail = (error: string, status = 400) => {
  throw Object.assign(new Error(error), { status });
};
const handle =
  (fn: RequestHandler): RequestHandler =>
  async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (e: any) {
      if (e.status) res.status(e.status).json({ error: e.message });
      else next(e);
    }
  };
// An organization can be followed before anybody claims its page.
export const followedOrganizations = `FROM org_follows f
  JOIN identity_directory d ON d.kind=f.kind AND d.id=f.target`;

// Legacy likes are visible only to the owner in the full following list.
// The separately opted-in profile preview is still limited to 30 bands.
const listedOrganizations = `${followedOrganizations}
  WHERE f.user_id=@id AND (f.legacy_like=0 OR f.user_id=@me)`;

export function community(
  app: Express,
  db: Database.Database,
  g: Guards,
  uploads: string,
  parse: (v: any) => any,
  scanner: Scanner | undefined = aliyunScanner(process.env),
) {
  initializeOrganizationFollows(db);
  db.exec(`
CREATE TABLE IF NOT EXISTS manuscript_images(name TEXT PRIMARY KEY,user_id INTEGER REFERENCES users);
CREATE TABLE IF NOT EXISTS writers(user_id INTEGER PRIMARY KEY REFERENCES users);
CREATE TABLE IF NOT EXISTS manuscripts(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users,payload TEXT NOT NULL,state TEXT NOT NULL,reason TEXT DEFAULT '',version INTEGER NOT NULL DEFAULT 1,post_id INTEGER UNIQUE REFERENCES posts ON DELETE SET NULL);
CREATE INDEX IF NOT EXISTS manuscripts_owner ON manuscripts(user_id,id);
CREATE TABLE IF NOT EXISTS conversations(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users, article INTEGER UNIQUE REFERENCES posts ON DELETE CASCADE,
 parent INTEGER REFERENCES conversations, quote INTEGER REFERENCES conversations, band INTEGER REFERENCES bands ON DELETE SET NULL,
 text TEXT NOT NULL DEFAULT '',topic TEXT NOT NULL DEFAULT '',state TEXT NOT NULL DEFAULT 'public',reason TEXT DEFAULT '',
 created TEXT DEFAULT CURRENT_TIMESTAMP,nonce TEXT,UNIQUE(user_id,nonce));
CREATE TABLE IF NOT EXISTS submission_fingerprints(item INTEGER PRIMARY KEY REFERENCES conversations ON DELETE CASCADE, digest TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS thread_venues(item INTEGER PRIMARY KEY REFERENCES conversations ON DELETE CASCADE, venue INTEGER REFERENCES venues ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS venue_threads ON thread_venues(venue,item);
CREATE INDEX IF NOT EXISTS quoted_threads ON conversations(quote,id) WHERE quote IS NOT NULL;
CREATE INDEX IF NOT EXISTS conversation_thread ON conversations(parent,state,id);
CREATE INDEX IF NOT EXISTS conversation_user ON conversations(user_id,id);
CREATE INDEX IF NOT EXISTS recent_topics ON conversations(id DESC,topic,user_id) WHERE parent IS NULL AND state='public' AND topic!='';
CREATE INDEX IF NOT EXISTS public_articles ON conversations(parent,state,id DESC) WHERE article IS NOT NULL;
CREATE INDEX IF NOT EXISTS public_bands ON conversations(band,id DESC) WHERE band IS NOT NULL AND state='public';
CREATE INDEX IF NOT EXISTS review_conversations ON conversations(id) WHERE state='pending';
CREATE INDEX IF NOT EXISTS review_manuscripts ON manuscripts(id) WHERE state='pending';
CREATE INDEX IF NOT EXISTS conversation_topic ON conversations(topic,id);
CREATE TABLE IF NOT EXISTS community_media(name TEXT PRIMARY KEY,item INTEGER REFERENCES conversations ON DELETE CASCADE,thumb INTEGER);
CREATE INDEX IF NOT EXISTS media_item ON community_media(item);
CREATE TABLE IF NOT EXISTS community_media_cleanup(item INTEGER PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS queue_removed_media AFTER UPDATE OF state ON conversations
WHEN NEW.state='removed' AND OLD.state!='removed' AND NEW.article IS NULL
AND EXISTS(SELECT 1 FROM community_media WHERE item=NEW.id)
BEGIN
  INSERT OR IGNORE INTO community_media_cleanup VALUES(NEW.id);
END;
-- Article archives can be restored. Only collect public reply photos when a
-- standalone post is permanently removed, retaining private review attachments.
CREATE TRIGGER IF NOT EXISTS queue_removed_thread_media AFTER UPDATE OF state ON conversations
WHEN NEW.state='removed' AND OLD.state!='removed' AND NEW.article IS NULL AND NEW.parent IS NULL
BEGIN
  INSERT OR IGNORE INTO community_media_cleanup
    SELECT id FROM conversations c WHERE parent=NEW.id AND state='public'
      AND EXISTS(SELECT 1 FROM community_media m WHERE m.item=c.id);
END;
CREATE TABLE IF NOT EXISTS returned_media(item INTEGER PRIMARY KEY REFERENCES conversations ON DELETE CASCADE, expires TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS returned_expiry ON returned_media(expires);
CREATE TRIGGER IF NOT EXISTS forget_returned_media AFTER UPDATE OF state ON conversations
WHEN OLD.state='returned' AND NEW.state!='returned'
BEGIN
  DELETE FROM returned_media WHERE item=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS retain_returned_media AFTER UPDATE OF state ON conversations
WHEN NEW.state='returned' AND OLD.state!='returned' AND EXISTS(SELECT 1 FROM community_media WHERE item=NEW.id)
BEGIN
  INSERT OR IGNORE INTO returned_media VALUES(NEW.id,datetime('now','+30 days'));
END;
INSERT OR IGNORE INTO returned_media SELECT id,datetime('now','+30 days') FROM conversations c
 WHERE state='returned' AND EXISTS(SELECT 1 FROM community_media WHERE item=c.id);
CREATE TABLE IF NOT EXISTS community_actions(user_id INTEGER REFERENCES users,kind TEXT,target INTEGER,PRIMARY KEY(user_id,kind,target));
CREATE INDEX IF NOT EXISTS actions_target ON community_actions(target,kind,user_id);
CREATE TABLE IF NOT EXISTS community_rules(word TEXT PRIMARY KEY,action TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS community_reports(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users,item INTEGER REFERENCES conversations ON DELETE CASCADE,reason TEXT,done INTEGER DEFAULT 0,UNIQUE(user_id,item));
CREATE TABLE IF NOT EXISTS community_audit(id INTEGER PRIMARY KEY,actor TEXT,decision TEXT,subject INTEGER,reason TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TRIGGER IF NOT EXISTS article_thread AFTER INSERT ON posts WHEN NEW.content_type='article'
BEGIN INSERT INTO conversations(article) VALUES(NEW.id); END;
CREATE TRIGGER IF NOT EXISTS article_change AFTER UPDATE OF content_type ON posts WHEN NEW.content_type='article' AND NOT EXISTS(SELECT 1 FROM conversations WHERE article=NEW.id)
BEGIN INSERT INTO conversations(article) VALUES(NEW.id); END;
INSERT INTO conversations(article) SELECT id FROM posts WHERE content_type='article' AND NOT EXISTS(SELECT 1 FROM conversations WHERE article=posts.id) ORDER BY id;
CREATE TABLE IF NOT EXISTS listener_affiliations(user_id INTEGER REFERENCES users,kind TEXT,target INTEGER,PRIMARY KEY(user_id,kind,target));
CREATE TABLE IF NOT EXISTS listener_stops(user_id INTEGER REFERENCES users,event INTEGER REFERENCES featured_events(id) ON DELETE CASCADE,
  stop TEXT NOT NULL, state TEXT CHECK(state IN ('want','seen')), date TEXT, label TEXT, PRIMARY KEY(user_id,event,stop));
CREATE TABLE IF NOT EXISTS listener_shows(user_id INTEGER REFERENCES users,event INTEGER,PRIMARY KEY(user_id,event));

CREATE TABLE IF NOT EXISTS hidden_affiliations(user_id INTEGER,kind TEXT,target INTEGER,
 PRIMARY KEY(user_id,kind,target), FOREIGN KEY(user_id,kind,target) REFERENCES listener_affiliations(user_id,kind,target) ON DELETE CASCADE);
CREATE TEMP VIEW public_affiliations AS SELECT f.* FROM listener_affiliations f
 WHERE NOT EXISTS(SELECT 1 FROM hidden_affiliations h WHERE (h.user_id,h.kind,h.target)=(f.user_id,f.kind,f.target));
CREATE TABLE IF NOT EXISTS listener_profiles(user_id INTEGER PRIMARY KEY REFERENCES users, bio TEXT,city TEXT,genres TEXT,showBands INTEGER);
CREATE TABLE IF NOT EXISTS inline_mentions(
  item INTEGER REFERENCES conversations ON DELETE CASCADE, start INTEGER, kind TEXT, target INTEGER, name TEXT,
  PRIMARY KEY(item,start)
);
CREATE TABLE IF NOT EXISTS thread_links(item INTEGER PRIMARY KEY REFERENCES conversations ON DELETE CASCADE,event INTEGER,record INTEGER,replyTo INTEGER,mention INTEGER);
CREATE INDEX IF NOT EXISTS linked_event ON thread_links(event,item);
CREATE INDEX IF NOT EXISTS linked_record ON thread_links(record,item);
CREATE INDEX IF NOT EXISTS linked_reply ON thread_links(replyTo,item) WHERE replyTo IS NOT NULL;
CREATE TABLE IF NOT EXISTS pinned_comments(
  parent INTEGER PRIMARY KEY REFERENCES conversations ON DELETE CASCADE,
  item INTEGER NOT NULL UNIQUE REFERENCES conversations ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS inbox(id INTEGER PRIMARY KEY,recipient INTEGER NOT NULL,actor INTEGER,kind TEXT,item INTEGER,seen INTEGER DEFAULT 0,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS inbox_action ON inbox(actor,kind,item);
CREATE INDEX IF NOT EXISTS inbox_unread ON inbox(recipient,id) WHERE seen=0;
CREATE INDEX IF NOT EXISTS inbox_owner ON inbox(recipient,id);
CREATE TRIGGER IF NOT EXISTS clear_action AFTER DELETE ON community_actions BEGIN
 DELETE FROM inbox WHERE actor=OLD.user_id AND kind=OLD.kind AND (item=OLD.target OR (OLD.kind='follow' AND recipient=OLD.target));
END;
CREATE TRIGGER IF NOT EXISTS notify_article AFTER UPDATE OF state ON manuscripts WHEN OLD.state='pending' AND NEW.state IN ('published','returned')
BEGIN INSERT INTO inbox(recipient,kind) VALUES(NEW.user_id,'article-'||NEW.state); END;
CREATE TABLE IF NOT EXISTS org_signatures(item INTEGER PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,kind TEXT NOT NULL,target INTEGER NOT NULL,name TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS org_feed ON org_signatures(kind,target,item);
CREATE TEMP VIEW public_threads AS SELECT c.id, CASE WHEN o.item IS NULL THEN c.user_id END user_id,
 c.article,c.parent,c.quote,c.band,c.text,c.topic,c.state,c.reason,c.created,c.nonce,coalesce((SELECT name FROM org_signatures WHERE item=c.id),u.display_name,p.source_name,'猫啤') AS author,p.title,p.summary,p.cover_image_url AS cover,b.name AS bandName
FROM conversations c LEFT JOIN org_signatures o ON o.item=c.id LEFT JOIN users u ON c.user_id=u.id LEFT JOIN posts p ON c.article=p.id LEFT JOIN bands b ON c.band=b.id
WHERE c.state='public' AND (o.item IS NOT NULL OR c.user_id IS NULL OR u.status='active') AND
(c.article IS NULL OR (p.content_type='article' AND p.status='published' AND (p.published_at IS NULL OR datetime(p.published_at)<=CURRENT_TIMESTAMP)));
`);
  // Keep the original operator for audit/idempotency. Authority and delivery
  // follow the current approved managers, including after a staff handover.
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='community_recipients'").get()) return;
    db.exec(`
      CREATE VIEW community_managers AS
        SELECT f.user_id,f.kind,f.target FROM listener_affiliations f
        JOIN identity_requests r USING(user_id,kind,target)
        JOIN users u ON u.id=f.user_id
        JOIN identity_directory d ON d.kind=f.kind AND d.id=f.target
        WHERE r.state='approved' AND u.status='active';
      CREATE VIEW community_recipients AS
        SELECT id AS item,user_id FROM conversations c
          WHERE user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM org_signatures WHERE item=c.id)
        UNION ALL
        SELECT o.item,m.user_id FROM org_signatures o JOIN community_managers m USING(kind,target);
      DROP TRIGGER IF EXISTS notify_action;
      DROP TRIGGER IF EXISTS notify_link;
      DROP TRIGGER IF EXISTS notify_publish;
      DROP TRIGGER IF EXISTS notify_result;
      CREATE TRIGGER notify_action AFTER INSERT ON community_actions WHEN NEW.kind IN ('like','repost','follow')
      BEGIN
        INSERT INTO inbox(recipient,actor,kind,item)
        SELECT NEW.target,NEW.user_id,'follow',NULL WHERE NEW.kind='follow' AND NEW.target!=NEW.user_id
        UNION ALL
        SELECT user_id,NEW.user_id,NEW.kind,NEW.target FROM community_recipients
          WHERE NEW.kind!='follow' AND item=NEW.target AND user_id!=NEW.user_id;
      END;
      CREATE TRIGGER notify_result AFTER UPDATE OF state ON conversations
      WHEN OLD.state='pending' AND NEW.state IN ('public','returned')
      BEGIN
        INSERT INTO inbox(recipient,kind,item)
          SELECT user_id,NEW.state,NEW.id FROM community_recipients WHERE item=NEW.id;
      END;
      CREATE VIEW community_deliveries AS
        SELECT c.id,c.user_id actor,t.mention dest,'mention' kind FROM conversations c
          JOIN thread_links t ON t.item=c.id WHERE t.mention IS NOT NULL
        UNION ALL
        SELECT c.id,c.user_id,r.user_id,'reply' FROM conversations c JOIN thread_links t ON t.item=c.id
          JOIN community_recipients r ON r.item=coalesce(t.replyTo,c.parent)
        UNION ALL
        SELECT c.id,c.user_id,r.user_id,'quote' FROM conversations c JOIN community_recipients r ON r.item=c.quote;
      CREATE TRIGGER notify_link AFTER INSERT ON thread_links WHEN (SELECT state FROM conversations WHERE id=NEW.item)='public'
      BEGIN
        INSERT INTO inbox(recipient,actor,kind,item)
          SELECT dest,actor,kind,id FROM community_deliveries WHERE id=NEW.item AND dest!=actor;
      END;
      CREATE TRIGGER notify_publish AFTER UPDATE OF state ON conversations WHEN NEW.state='public' AND OLD.state='pending'
      BEGIN
        INSERT INTO inbox(recipient,actor,kind,item)
          SELECT dest,actor,kind,id FROM community_deliveries WHERE id=NEW.id AND dest!=actor;
      END;
    `);
  })();
  // Only deliver once per person, after the post is visible (including delayed moderation).
  for (const [trigger, when] of [["links","INSERT ON thread_links"],["review","UPDATE OF state ON conversations WHEN OLD.state='pending' AND NEW.state='public'"]]) {
    const item = trigger === "links" ? "NEW.item" : "NEW.id";
    db.exec(`CREATE TRIGGER IF NOT EXISTS mention_${trigger} AFTER ${when}
      BEGIN
        INSERT INTO inbox(recipient,actor,kind,item)
        SELECT DISTINCT m.target,c.user_id,'mention',c.id FROM inline_mentions m JOIN conversations c ON c.id=m.item
        JOIN users u ON u.id=m.target AND u.status='active'
        WHERE m.item=${item} AND c.state='public' AND m.kind='user' AND m.target!=c.user_id
        AND NOT EXISTS(SELECT 1 FROM thread_links WHERE item=c.id AND mention=m.target)
        AND NOT EXISTS(SELECT 1 FROM community_actions WHERE kind='block' AND
          ((user_id=m.target AND target=c.user_id) OR (user_id=c.user_id AND target=m.target)));
      END;`);
  }
  // Stable integer cursors shared by new posts, reposts and both save mechanisms.
  // Historical actions have no timestamp. Preserve their insertion order once.
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='feed_sequence'").get()) return;
    db.exec(`
      CREATE TABLE feed_sequence(seq INTEGER PRIMARY KEY AUTOINCREMENT, actor INTEGER, kind TEXT, item INTEGER, UNIQUE(actor,kind,item));
      INSERT INTO feed_sequence SELECT id,0,'post',id FROM conversations ORDER BY id;
      INSERT OR IGNORE INTO feed_sequence(actor,kind,item) SELECT user_id,kind,target FROM community_actions WHERE kind IN ('save','repost') ORDER BY rowid;
      INSERT OR IGNORE INTO feed_sequence(actor,kind,item) SELECT user_id,'article',post_id FROM user_saved_posts ORDER BY rowid;
      CREATE TRIGGER feed_post AFTER INSERT ON conversations BEGIN
        INSERT INTO feed_sequence(actor,kind,item) VALUES(0,'post',NEW.id);
      END;
      CREATE TRIGGER feed_remove AFTER DELETE ON conversations BEGIN
        DELETE FROM feed_sequence WHERE actor=0 AND kind='post' AND item=OLD.id;
      END;
      CREATE TRIGGER feed_action AFTER INSERT ON community_actions WHEN NEW.kind IN ('save','repost') BEGIN
        INSERT INTO feed_sequence(actor,kind,item) VALUES(NEW.user_id,NEW.kind,NEW.target);
      END;
      CREATE TRIGGER feed_undo AFTER DELETE ON community_actions WHEN OLD.kind IN ('save','repost') BEGIN
        DELETE FROM feed_sequence WHERE actor=OLD.user_id AND kind=OLD.kind AND item=OLD.target;
      END;
      CREATE TRIGGER feed_bookmark AFTER INSERT ON user_saved_posts BEGIN
        INSERT INTO feed_sequence(actor,kind,item) VALUES(NEW.user_id,'article',NEW.post_id);
      END;
      CREATE TRIGGER feed_unbookmark AFTER DELETE ON user_saved_posts BEGIN
        DELETE FROM feed_sequence WHERE actor=OLD.user_id AND kind='article' AND item=OLD.post_id;
      END;
    `);
  })();
  // Queries are fixed templates. Reuse prepared statements when decorating the feed.
  const stmts = new Map<string, Database.Statement>();
  function stmt(sql: string) {
    let query = stmts.get(sql);
    if (!query) {
      query = db.prepare(sql);
      stmts.set(sql, query);
    }
    return query;
  }
  const one = (sql: string, ...args: any[]): any => stmt(sql).get(...args);
  const all = (sql: string, ...args: any[]): any[] => stmt(sql).all(...args);
  const run = (sql: string, ...args: any[]) => db.prepare(sql).run(...args);
  const segmenter = new Intl.Segmenter("zh", { granularity: "grapheme" });
  const tooLong = (value: string, limit: number) =>
    value.length > limit * 16 || (value.length > limit && Array.from(segmenter.segment(value)).length > limit);
  const phone = (id: number) =>
    !!one(
      "SELECT 1 FROM auth_identities WHERE user_id=? AND provider='phone' AND length(trim(provider_subject))>0",
      id,
    );
  const writer = (id: number) =>
    !!one("SELECT 1 FROM writers WHERE user_id=?", id);
  const check = (text: string) => {
    const t = fold(text);
    const hits = all("SELECT * FROM community_rules").filter((r) =>
      t.includes(r.word),
    );
    if (hits.some((r) => r.action === "block"))
      fail("内容含限制词，请修改后提交", 422);
    return hits.length
      ? "关键词复核"
      : /https?:\/\/|私下转账/.test(t)
        ? "链接或交易信息复核"
        : "";
  };
  const root = path.resolve(
    process.env.COMMUNITY_MEDIA_DIR ||
      path.resolve(uploads, "../" + path.basename(uploads) + "-community"),
  );
  const collectStudio = studioMedia(db,root,uploads);
  app.get("/api/admin/studio-media", ...g.admin, (_req,res) => {
    res.set("Cache-Control","no-store").json(collectStudio());
  });
  setInterval(() => {
    try { collectStudio(true); } catch { console.warn("Studio image cleanup pending"); }
  }, 6 * 3600_000).unref();
  // Only process committed removals. Failed unlinks survive a restart.
  function cleanupMedia() {
    run(`INSERT OR IGNORE INTO community_media_cleanup SELECT item FROM returned_media r
      WHERE expires<=CURRENT_TIMESTAMP AND EXISTS(SELECT 1 FROM community_media m WHERE m.item=r.item) LIMIT 25`);
    for (const {item} of all("SELECT item FROM community_media_cleanup LIMIT 25")) {
      if (!one(`SELECT 1 FROM conversations WHERE id=? AND article IS NULL AND
          (state='removed' OR (state='returned' AND id IN (SELECT item FROM returned_media WHERE expires<=CURRENT_TIMESTAMP))
           OR (state='public' AND EXISTS(SELECT 1 FROM conversations root
             WHERE root.id=conversations.parent AND root.article IS NULL AND root.state='removed')))`,item)) {
        run("DELETE FROM community_media_cleanup WHERE item=?",item);
        continue;
      }
      try {
        for (const {name} of all("SELECT name FROM community_media WHERE item=?",item)) {
          if (!/^[a-f0-9-]{36}(-thumb)?\.jpg$/i.test(name)) throw Error("Invalid media path");
          fs.rmSync(path.join(root,name), {force:true});
        }
        run("DELETE FROM community_media WHERE item=?",item);
        run("DELETE FROM community_media_cleanup WHERE item=?",item);
      } catch {
        console.warn("Community media cleanup pending",item);
      }
    }
  }
  setInterval(cleanupMedia, 60000).unref();
  const safety = contentSafety(app, db, g.admin, scanner);
  // Never release unfinished work after a process restart.
  run(
    "UPDATE conversations SET reason='自动审核中断' WHERE state='pending' AND reason='自动审核中'",
  );
  run(
    "UPDATE manuscripts SET reason='自动审核中断' WHERE state='pending' AND reason='自动审核中'",
  );
  db.exec(
    "CREATE INDEX IF NOT EXISTS community_owner_day ON conversations(user_id,created)",
  );
  const publicItem = (id: number) =>
    one("SELECT * FROM public_threads WHERE id=? AND parent IS NULL", id);
  const active = (id: number) =>
    one("SELECT id FROM users WHERE id=? AND status='active'", id);
  const action = (u: number, kind: string, id: number) =>
    !!one(
      "SELECT 1 FROM community_actions WHERE user_id=? AND kind=? AND target=?",
      u,
      kind,
      id,
    );
  const hidden = (u: number, v: number) =>
    !!v && (action(u, "block", v) || action(v, "block", u));
  // Apply visibility and pagination first. Fetch counts and flags for that
  // page in one SQLite call without multiplying media by likes or comments.
  const visibleToViewer = (alias: string, field = "user_id") => `NOT EXISTS (
    SELECT 1 FROM community_actions WHERE kind='block' AND
    ((user_id=@u AND target=${alias}.${field}) OR (user_id=${alias}.${field} AND target=@u)))`;
  const canManage = (alias: string) => `EXISTS (SELECT 1 FROM community_recipients owner
    WHERE owner.item=${alias}.id AND owner.user_id=@u)`;
  const reactionCount = (kind: "like" | "repost", item: string) =>
    `(SELECT count(*) FROM community_actions a JOIN users person ON person.id=a.user_id
      WHERE a.kind='${kind}' AND a.target=${item} AND person.status='active' AND ${visibleToViewer("a")})` +
    (kind === "repost" ? ` + (SELECT count(*) FROM public_threads q WHERE q.quote=${item} AND ${visibleToViewer("q")})` : "");
  const pinned = "EXISTS(SELECT 1 FROM pinned_comments WHERE parent=c.parent AND item=c.id)";
  // Start with the indexed links to this one reply. An unconstrained JOIN
  // makes SQLite rescan the whole conversation for every candidate.
  const directReplies = `(SELECT count(*) FROM thread_links link
    CROSS JOIN public_threads child
    WHERE link.replyTo=c.id AND child.id=link.item AND child.parent=c.parent AND ${visibleToViewer("child")})`;
  // Keep an opaque numeric keyset cursor across web and iOS. Reserve 36 bits
  // for the unique id and 17 for engagement, with the top tier for the pin.
  // Do not use an offset, as a new reply can move the page boundary.
  const stride = 2 ** 36;
  const pinTier = Math.floor(Number.MAX_SAFE_INTEGER / stride);
  const byRelevance = `(CASE WHEN ${pinned} OR c.id=@pinnedRoot THEN ${pinTier}
    ELSE min(${pinTier-1},${reactionCount("like","c.id")} + ${directReplies}) END * ${stride} + c.id)`;
  function pageItems(
    filter: string,
    mine: boolean,
    params: {
      mode: string;
      u: number;
      v: number;
      value: string;
      cursor: number;
      threadIds?: string;
      pinnedRoot?: number;
    },
    sort: "latest" | "oldest" | "relevant" = "latest",
  ) {
    const order = sort === "oldest" ? "ASC" : "DESC";
    const rank = ({
      comments: sort === "relevant" ? byRelevance : "c.id",
      shares: `coalesce((SELECT seq FROM feed_sequence WHERE actor=@v AND kind='repost' AND item=c.id),
        (SELECT seq FROM feed_sequence WHERE actor=0 AND kind='post' AND item=c.id))`,
      saved: "coalesce((SELECT seq FROM feed_sequence WHERE actor=@u AND kind='article' AND item=c.article),(SELECT seq FROM feed_sequence WHERE actor=@u AND kind='save' AND item=c.id))",
      following: `max((SELECT seq FROM feed_sequence WHERE actor=0 AND kind='post' AND item=c.id),
        coalesce((SELECT max(s.seq) FROM community_actions f JOIN feed_sequence s ON s.actor=f.target
          WHERE f.user_id=@u AND f.kind='follow' AND s.kind='repost' AND s.item=c.id),0))`,
    } as Record<string,string>)[params.mode] ?? "c.id";
    const rows = all(
      `
      WITH page AS MATERIALIZED (
        SELECT c.*, ${mine ? "(SELECT name FROM bands WHERE id=c.band) bandName," : ""} ${rank} AS feedRank FROM ${mine ? "conversations" : "public_threads"} c
        WHERE ${filter} AND feedRank${sort === "oldest" ? ">" : "<"}@cursor AND ${mine ? "1" : visibleToViewer("c")}
        ORDER BY feedRank ${order} LIMIT 31
      )
      SELECT c.*,
        EXISTS(SELECT 1 FROM writers WHERE user_id=c.user_id) writer,
        (SELECT display_name FROM users WHERE id=@v AND @mode IN ('profile','shares') AND (id!=c.user_id OR c.user_id IS NULL) AND EXISTS(SELECT 1 FROM community_actions WHERE user_id=@v AND kind='repost' AND target=c.id)) repostBy,
        (SELECT f.display_name FROM community_actions r JOIN users f ON f.id=r.user_id JOIN community_actions z ON z.target=f.id AND z.user_id=@u AND z.kind='follow' WHERE @mode='following' AND r.kind='repost' AND r.target=c.id LIMIT 1) sharedBy,
        o.kind orgKind,o.target orgId,o.name orgName,l.event,l.record,l.replyTo,
        (SELECT json_group_array(json_object('kind',m.kind,'id',m.target,'start',m.start,'name',m.name,
           'username',CASE WHEN m.kind='label' THEN (SELECT username FROM accounts WHERE id=m.target) END) ORDER BY m.start)
         FROM inline_mentions m WHERE m.item=c.id AND
          CASE WHEN m.kind='user' THEN EXISTS(SELECT 1 FROM users u WHERE u.id=m.target AND u.status='active' AND ${visibleToViewer("m","target")})
          ELSE EXISTS(SELECT 1 FROM identity_directory d WHERE d.kind=m.kind AND d.id=m.target) END) inlineData,
        publisher.username labelUsername,publisher.logo_url labelLogo,
        (SELECT published_at FROM posts WHERE id=c.article) articlePublishedAt,
        CASE WHEN o.item IS NOT NULL THEN ${canManage("c")} END manager,
        (SELECT venue FROM thread_venues WHERE item=c.id) venue,
        (SELECT coalesce(nullif(v.name_zh,''),v.name) FROM thread_venues tv JOIN venues v ON tv.venue=v.id WHERE tv.item=c.id) venueName,
        (SELECT expires FROM returned_media WHERE item=c.id) mediaExpiresAt,
        CASE WHEN @mode IN ('replies','mine') THEN (SELECT root.author||' · '||substr(coalesce(root.title,root.text),1,90)
          FROM public_threads root WHERE root.id=c.parent AND ${visibleToViewer('root')}) END parentPreview,
        CASE WHEN @mode='mine' AND l.mention IS NOT NULL THEN 1 END hadMention,
        (SELECT title FROM featured_events WHERE id=l.event) eventTitle,
        (SELECT title FROM releases WHERE id=l.record AND status='published') recordTitle,
        (SELECT slug FROM releases WHERE id=l.record AND status='published') recordSlug,
        (SELECT json_object('id',m.id,'name',m.display_name) FROM users m WHERE id=l.mention AND status='active' AND NOT EXISTS(SELECT 1 FROM community_actions WHERE kind='block' AND ((user_id=@u AND target=m.id) OR (target=@u AND user_id=m.id)))) mentionData,
        (SELECT author FROM public_threads r WHERE r.id=l.replyTo AND ${visibleToViewer("r")}) replyName,
        CASE WHEN c.parent IS NOT NULL THEN ${pinned} END pinned,
        CASE WHEN c.parent IS NOT NULL THEN ${directReplies} END directReplies,
        (SELECT '/api/avatars/'||version FROM user_avatars WHERE user_id=c.user_id) avatarUrl,
        (SELECT json_group_array(name ORDER BY rowid) FROM community_media WHERE item=c.id AND thumb=0) media,
        ${reactionCount("like","c.id")} likes,
        ${reactionCount("repost","c.id")} reposts,
        (SELECT count(*) FROM public_threads reply WHERE parent=c.id AND ${visibleToViewer("reply")}) comments,
        EXISTS(SELECT 1 FROM community_actions WHERE user_id=@u AND kind='like' AND target=c.id) liked,
        EXISTS(SELECT 1 FROM community_actions WHERE user_id=@u AND kind='follow' AND target=c.user_id) following,
        EXISTS(SELECT 1 FROM community_actions WHERE user_id=@u AND kind='repost' AND target=c.id) reposted,
        CASE WHEN c.article IS NOT NULL THEN EXISTS(SELECT 1 FROM user_saved_posts WHERE user_id=@u AND post_id=c.article)
          ELSE EXISTS(SELECT 1 FROM community_actions WHERE user_id=@u AND kind='save' AND target=c.id) END saved,
        (SELECT q.author||' · '||substr(coalesce(q.title,q.text),1,120) FROM public_threads q
          WHERE q.id=c.quote AND q.parent IS NULL AND ${visibleToViewer("q")}) excerpt
      FROM page c LEFT JOIN org_signatures o ON o.item=c.id LEFT JOIN accounts publisher ON o.kind='label' AND publisher.id=o.target
        AND publisher.account_type='label' AND publisher.status='active'
      LEFT JOIN thread_links l ON l.item=c.id ORDER BY c.feedRank ${order}`,
      params,
    );
    const items = rows
      .slice(0, 30)
      .map(
        ({
          feedRank,
          nonce,
          state,
          reason,
          user_id,
          media,
          liked,
          saved,
          following,
          reposted,
          manager,
          pinned,
          directReplies,
          inlineData, mentionData,
          labelLogo,
          ...safe
        }) => ({
          ...safe,
          mentions: JSON.parse(inlineData),
          mention: mentionData ? JSON.parse(mentionData) : null,
          userId: user_id,
          liked: !!liked,
          saved: !!saved,
          following: !!following,
          reposted: !!reposted,
          ...(safe.parent
            ? { pinned: !!pinned, directReplies }
            : { canPin: state === "public" && !!params.u && (safe.orgKind ? !!manager : user_id === params.u) }),
          images: JSON.parse(media).map(
            (name: string) => "/api/community/image/" + name,
          ),
          ...(mine ? { author: "我", state, reason } : {}),
          ...(safe.orgKind
            ? {
                author: safe.orgName,
                ownSignature: !!manager,
                userId: null,
                avatarUrl: labelLogo ?? null,
                writer: 0,
                following: false,
              }
            : {}),
        }),
      );
    return { items, next: rows.length > 30 ? rows[29].feedRank : null };
  }
  function recentTopics(u: number) {
    // First try a bounded scan in recency order. With only a few recurring
    // topics, jump to each distinct key instead of scanning all older posts.
    const recent = all(
      `SELECT c.topic FROM public_threads c
      WHERE c.parent IS NULL AND c.topic!='' AND ${visibleToViewer("c")}
      ORDER BY c.id DESC LIMIT 128`,
      { u },
    );
    const names = [...new Set(recent.map((r) => r.topic))];
    if (recent.length < 128 || names.length >= 40) return names.slice(0, 40);
    return all(
      `WITH RECURSIVE keys(topic) AS (
      SELECT min(topic) FROM conversations WHERE topic>''
      UNION ALL SELECT (SELECT min(c.topic) FROM conversations c WHERE c.topic>keys.topic) FROM keys WHERE topic IS NOT NULL
    ), latest AS MATERIALIZED (
      SELECT keys.topic,(SELECT c.id FROM public_threads c WHERE c.topic=keys.topic
        AND c.parent IS NULL AND ${visibleToViewer("c")} ORDER BY c.id DESC LIMIT 1) id
      FROM keys WHERE keys.topic IS NOT NULL
    ) SELECT topic FROM latest WHERE id IS NOT NULL ORDER BY id DESC LIMIT 40`,
      { u },
    ).map((r) => r.topic);
  }
  app.use(
    ["/api/community", "/api/studio", "/api/moderation"],
    (_, res, next) => {
      res.set("Cache-Control", "private, no-store");
      next();
    },
  );
  const write = [g.login, g.limit];
  const signature = (user: number, raw: any) => {
    if (raw == null) return null;
    if (!Number.isSafeInteger(raw.id) || typeof raw.kind !== "string")
      fail("署名无效");
    const row = one(
      `SELECT d.kind,d.id,d.name FROM identity_directory d
      JOIN listener_affiliations f ON f.kind=d.kind AND f.target=d.id
      JOIN identity_requests r ON r.user_id=f.user_id AND r.kind=f.kind AND r.target=f.target
      WHERE f.user_id=? AND d.kind=? AND d.id=? AND r.state='approved'`,
      user,
      raw.kind,
      raw.id,
    );
    if (!row) fail("署名权限已变更，请重新选择", 403);
    return row;
  };
  const signedBy = (item: any) =>
    one("SELECT kind,target id FROM org_signatures WHERE item=?", item);
  const orgFields = `SELECT d.*,CASE WHEN d.kind='label' THEN (SELECT username FROM accounts WHERE id=d.id) END username,
    EXISTS(SELECT 1 FROM org_follows WHERE kind=d.kind AND target=d.id AND user_id=@user) following,
    (SELECT count(*) FROM org_follows f JOIN users u ON u.id=f.user_id AND u.status='active' WHERE f.kind=d.kind AND f.target=d.id) fans
    FROM identity_directory d`;
  app.get("/api/community/organizations", g.optional, (req, res) => {
    const q = clean(req.query.q).slice(0, 60);
    res.json({
      items: all(
        orgFields +
          ` WHERE instr(lower(d.name),lower(@q))>0
      ORDER BY following DESC,fans DESC,d.name LIMIT 40`,
        { user: uid(req), q },
      ),
    });
  });
  const orgPath = "/api/community/organizations/:kind/:id";
  app.get(orgPath, g.optional, (req, res) => {
    const org = one(orgFields + " WHERE d.kind=@kind AND d.id=@id", {
      user: uid(req),
      kind: req.params.kind,
      id: Number(req.params.id),
    });
    if (!org) return res.status(404).json({ error: "主页不存在" });
    if (org.kind === "label") Object.assign(org,{ display_name: org.name, status: "active" });
    res.json(org);
  });
  app.post(
    orgPath,
    ...write,
    handle((req, res) => {
      const { kind, id } = req.params;
      if (
        typeof req.body?.following !== "boolean" ||
        !one(
          "SELECT 1 FROM identity_directory WHERE kind=? AND id=?",
          kind,
          Number(id),
        )
      )
        fail("关注对象无效");
      res.json(setOrganizationFollow(db, uid(req), kind, Number(id), req.body.following));
    }),
  );
  const affiliations = (id: number) =>
    all(
      `SELECT b.id,coalesce(nullif(b.name_zh,''),b.name) name,'band' kind FROM public_affiliations f JOIN bands b ON f.target=b.id WHERE f.kind='band' AND f.user_id=?
    UNION ALL SELECT v.id,coalesce(nullif(v.name_zh,''),v.name) name,'venue' kind FROM public_affiliations f JOIN venues v ON f.target=v.id WHERE f.kind='venue' AND f.user_id=?
    UNION ALL SELECT a.id,a.display_name name,'label' kind FROM public_affiliations f JOIN accounts a ON f.target=a.id WHERE f.kind='label' AND a.status='active' AND a.account_type='label' AND f.user_id=?`,
      id,
      id,
      id,
    );
  app.get("/api/moderation/identities", ...g.admin, (_req, res) => {
    res.json({
      items: all(
        `SELECT id,name,'band' kind FROM bands UNION ALL SELECT id,name,'venue' FROM venues UNION ALL SELECT id,display_name name,'label' kind FROM accounts WHERE account_type='label' AND status='active' ORDER BY name`,
      ),
    });
  });
  app.get("/api/community/attended", g.login, handle((req, res) => {
    const me = uid(req);
    const event = req.query.event == null ? null : Number(req.query.event);
    if (!me || (event !== null && !Number.isSafeInteger(event))) fail("请检查演出");
    const saved = all("SELECT * FROM listener_stops WHERE user_id=? AND (? IS NULL OR event=?)", me, event, event);
    const legacy = new Set(all("SELECT event FROM listener_shows WHERE user_id=?", me).map(s => s.event));
    const events = event === null
      ? all(`SELECT id,title,date_str,stops,status FROM featured_events WHERE id IN
        (SELECT event FROM listener_stops WHERE user_id=? UNION SELECT event FROM listener_shows WHERE user_id=?)`, me, me)
      : all("SELECT id,title,date_str,stops,status FROM featured_events WHERE id=?", event);
    const byEvent = new Map<number, typeof saved>();
    for (const mark of saved) {
      if (!byEvent.has(mark.event)) byEvent.set(mark.event, []);
      byEvent.get(mark.event)!.push(mark);
    }
    const history = events.map(e => attendanceHistory(e, byEvent.get(e.id) ?? [], legacy.has(e.id)));
    const marks = history.flatMap(h => h.marks).sort((a,b) => (stopTime(b.date) || 0) - (stopTime(a.date) || 0));
    const items = Array.from(new Map(marks.filter(m => m.state === "seen")
      .map(({id,name}) => [id,{id,name}])).values());
    res.set("Cache-Control", "private, no-store").json({items, marks, options: event === null ? [] : history[0]?.options || []});
  }));
  app.post("/api/community/attended", ...write, handle((req, res) => {
    const { id, enabled, stop, state = "seen" } = req.body || {};
    const me = uid(req);
    if (!me || typeof enabled !== "boolean" || !Number.isSafeInteger(id) ||
      (stop !== undefined && typeof stop !== "string")) fail("请检查演出");
    const event = one("SELECT id,title,date_str,stops,status FROM featured_events WHERE id=?", id);
    if (!event) fail("演出不存在", 404);
    const choices = attendanceOptions(event);
    const choice = stop === undefined && choices.length === 1 ? choices[0] : choices.find(s => s.stop === stop);
    if (enabled && (!choice?.allowed || state !== choice.allowed))
      fail("该场次暂时无法这样标记，请刷新演出后重试", 409);
    db.transaction(() => {
      if (enabled && choice) {
        run(`INSERT INTO listener_stops(user_id,event,stop,state,date,label) VALUES(?,?,?,?,?,?)
          ON CONFLICT(user_id,event,stop) DO UPDATE SET state=excluded.state,date=excluded.date,label=excluded.label`,
          me, id, choice.stop, state, choice.date, choice.label);
      } else if (choice || stop) {
        run("DELETE FROM listener_stops WHERE user_id=? AND event=? AND stop=?", me, id, choice?.stop ?? stop);
      } else if (stop === undefined && !one("SELECT 1 FROM listener_shows WHERE user_id=? AND event=?",me,id)) {
        fail("请选择对应场次后再取消",409);
      }
      if ((enabled && state === "seen") || (!enabled && (!stop || (choices.length === 1 && choice))))
        run("DELETE FROM listener_shows WHERE user_id=? AND event=?",me,id);
    })();
    res.json({ok:true});
  }));
  const personFields = `u.id,u.display_name name,('/api/avatars/'||a.version) avatarUrl,
    EXISTS(SELECT 1 FROM writers WHERE user_id=u.id) writer,
    EXISTS(SELECT 1 FROM community_actions WHERE user_id=@me AND kind='follow' AND target=u.id) following`;
  const peopleFrom =
    " FROM users u LEFT JOIN user_avatars a ON a.user_id=u.id ";
  const visiblePerson = `u.status='active' AND NOT EXISTS(SELECT 1 FROM community_actions WHERE kind='block'
    AND ((user_id=u.id AND target=@me) OR (target=u.id AND user_id=@me)))`;
  const allowedGenres = genres.map((g) => g.name);
  app.get("/api/community/options", (_req, res) =>
    res.json({ genres: allowedGenres }),
  );
  app.get("/api/community/mentions",g.login,handle((req,res)=>{
    const q = clean(req.query.q).slice(0,60), kind = clean(req.query.kind);
    if (kind === "user") return res.json({items:all(`SELECT ${personFields},'user' kind,
      (SELECT group_concat(role,' · ') FROM (
        SELECT DISTINCT CASE f.kind WHEN 'band' THEN '乐队成员' WHEN 'venue' THEN '场地' ELSE '厂牌' END role
        FROM public_affiliations f JOIN community_managers cm USING(user_id,kind,target) WHERE f.user_id=u.id
      )) roles
      ${peopleFrom} WHERE ${visiblePerson} AND instr(lower(u.display_name),lower(@q))>0
      ORDER BY following DESC,writer DESC,u.id DESC LIMIT 40`,{me:uid(req),q})});
    if (!["band","venue","label"].includes(kind)) fail("请选择提及类型");
    const table = kind==="label" ? "accounts" : kind==="band" ? "bands" : "venues";
    const image = kind==="label" ? "logo_url" : "image_url";
    const alias = kind==="label" ? "username" : "name";
    res.json({items:all(`SELECT d.*,a.${image} avatarUrl,
      EXISTS(SELECT 1 FROM community_managers cm WHERE cm.kind=d.kind AND cm.target=d.id) verified
      FROM identity_directory d JOIN ${table} a ON a.id=d.id WHERE d.kind=? AND
      instr(lower(d.name||' '||coalesce(a.${alias},'')||' '||coalesce(d.city,'')),lower(?))>0
      ORDER BY verified DESC,d.name COLLATE NOCASE LIMIT 40`,kind,q)});
  }));
  app.get("/api/community/links", g.optional, (req, res) => {
    const q = clean(req.query.q).slice(0, 60);
    const records = req.query.kind === "record";
    if (req.query.kind === "band" || req.query.kind === "venue") {
      const table = req.query.kind === "band" ? "bands" : "venues";
      return res.json({items: all(`SELECT id,coalesce(nullif(name_zh,''),name) name,city_zh city
        FROM ${table} WHERE instr(lower(coalesce(name,'')||' '||coalesce(name_zh,'')||' '||coalesce(city_zh,'')),lower(?))>0
        ORDER BY name COLLATE NOCASE,id LIMIT 40`,q)});
    }
    res.json({
      items: all(
        records
          ? "SELECT r.id,r.title||' · '||b.name name FROM releases r JOIN bands b ON b.id=r.band_id WHERE r.status='published' AND instr(lower(r.title||' '||b.name),lower(?)) ORDER BY r.id DESC LIMIT 40"
          : "SELECT id,title name FROM featured_events WHERE instr(lower(title),lower(?)) ORDER BY id DESC LIMIT 40",
        q,
      ),
    });
  });
  app.get(
    "/api/community/person/:id",
    g.optional,
    handle((req, res) => {
      const id = Number(req.params.id),
        me = uid(req);
      if (!Number.isSafeInteger(id) || hidden(me, id)) fail("用户不可见", 404);
      const p = one(
        `SELECT ${personFields},coalesce(l.bio,'') bio,coalesce(l.city,'') city,l.genres,l.showBands
       ${peopleFrom} LEFT JOIN listener_profiles l ON l.user_id=u.id WHERE u.id=@id AND ${visiblePerson}`,
        { me, id },
      );
      if (!p) fail("用户不可见", 404);
      const count = (fans: boolean) =>
        one(
          `SELECT count(*) n FROM community_actions f JOIN users u ON u.id=${fans ? "f.user_id" : "f.target"} WHERE f.kind='follow' AND ${fans ? "f.target" : "f.user_id"}=@id AND ${visiblePerson}`,
          { me, id },
        ).n;
      res.json({
        ...p,
        identities: affiliations(id),
        genres: JSON.parse(p.genres || "[]"),
        fans: count(true),
        follows: count(false) + one(`SELECT count(*) n ${listedOrganizations}`, {id, me}).n,
        bands: p.showBands
          ? all(
              "SELECT b.id,coalesce(nullif(b.name_zh,''),b.name) name FROM org_follows f JOIN bands b ON f.target=b.id WHERE f.kind='band' AND f.user_id=? ORDER BY f.created_at DESC,f.rowid DESC LIMIT 30",
              id,
            )
          : [],
      });
    }),
  );
  app.post(
    "/api/account/profile",
    ...write,
    handle(async (req, res) => {
      const id = uid(req),
        name = clean(req.body?.name),
        bio = clean(req.body?.bio),
        city = clean(req.body?.city),
        tags = req.body?.genres;
      if (!id || !active(id)) fail("请先登录", 403);
      if (tooLong(name,30)) fail("昵称不能超过 30 个字符");
      if (tooLong(city,30)) fail("城市不能超过 30 个字符");
      if (tooLong(bio,160)) fail("个人简介不能超过 160 个字符");
      if (
        !name ||
        !Array.isArray(tags) ||
        tags.length > 8 ||
        tags.some((t) => !allowedGenres.includes(t))
      )
        fail("请检查昵称、简介、城市和风格");
      const text = [name, bio, city].join("\n");
      const old = one(
        "SELECT display_name,coalesce(bio,'') bio,coalesce(city,'') city FROM users LEFT JOIN listener_profiles ON user_id=id WHERE id=?",
        id,
      );
      if (name !== old.display_name || bio !== old.bio || city !== old.city) {
        if (check(text)) fail("请修改个人资料中的链接或受限内容", 422);
        if (!safety.enabled) fail("审核暂不可用", 503);
        if (
          one(
            "SELECT count(*) n FROM safety_usage WHERE subject=? AND day=date('now','+8 hours')",
            "profile:" + id,
          ).n >= 10
        )
          fail("今天资料修改次数已达上限", 429);
        const reason = await safety.review(
          "profile:" + id,
          text,
          async function* () {},
        );
        if (reason)
          fail(
            reason.endsWith("文字")
              ? "资料未通过审核，请修改后重试"
              : "审核暂不可用，请稍后再试",
            422,
          );
      }
      if (!active(id)) fail("账号已失效", 403);
      db.transaction(() => {
        run("UPDATE users SET display_name=? WHERE id=?", name, id);
        run(
          "INSERT OR REPLACE INTO listener_profiles VALUES(?,?,?,?,?)",
          id,
          bio,
          city,
          JSON.stringify([...new Set(tags)]),
          req.body.showBands === true ? 1 : 0,
        );
      })();
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/community/people/:kind/:id",
    g.optional,
    handle((req, res) => {
      const { kind } = req.params,
        id = Number(req.params.id),
        me = uid(req);
      const offset = Math.max(0, Number(req.query.offset) | 0);
      const q = clean(req.query.q).slice(0, 60);
      if (kind === "likes") {
        const p = one("SELECT * FROM public_threads WHERE id=?", id);
        const parent = p?.parent ? publicItem(p.parent) : null;
        if (
          !p ||
          hidden(me, p.user_id) ||
          (p.parent && (!parent || hidden(me, parent.user_id)))
        )
          fail("内容不可见", 404);
      } else if (kind !== "search" && (!active(id) || hidden(me, id)))
        fail("用户不可见", 404);
      if (!["search", "likes", "follows", "fans"].includes(kind))
        fail("未知列表");
      const where =
        kind === "search"
          ? "instr(lower(u.display_name),lower(@q))>0"
          : kind === "likes"
            ? "u.id IN (SELECT user_id FROM community_actions WHERE kind='like' AND target=@id)"
            : kind === "fans"
              ? "u.id IN (SELECT user_id FROM community_actions WHERE kind='follow' AND target=@id)"
              : "u.id IN (SELECT target FROM community_actions WHERE kind='follow' AND user_id=@id)";
      // Older clients treat every ID as a user. Only return other types to aware clients.
      const mixed = kind === "follows" && req.query.includeOrganizations === "1";
      const people = `SELECT ${personFields} ${peopleFrom} WHERE ${visiblePerson} AND ${where}`;
      const sql = mixed ? `SELECT person.*, 'user' kind FROM (${people}) person
        UNION ALL
        SELECT d.id,d.name,CASE d.kind
          WHEN 'band' THEN (SELECT image_url FROM bands WHERE id=d.id)
          WHEN 'venue' THEN (SELECT image_url FROM venues WHERE id=d.id)
          WHEN 'label' THEN (SELECT logo_url FROM accounts WHERE id=d.id AND account_type='label' AND status='active')
        END avatarUrl,0 writer,
          EXISTS(SELECT 1 FROM org_follows mine WHERE mine.user_id=@me AND mine.kind=d.kind AND mine.target=d.id) following,d.kind
        ${listedOrganizations}
        ORDER BY name COLLATE NOCASE,kind,id` : people + " ORDER BY u.id DESC";
      const items = all(sql + " LIMIT 41 OFFSET @offset", { me, id, q, offset });
      if (mixed) for (const item of items) {
        if (item.kind === "user") continue;
        const image = clean(item.avatarUrl);
        item.avatarUrl = image ? thumbnail(image) : null;
      }
      res.json({ items: items.slice(0, 40), hasMore: items.length > 40 });
    }),
  );
  const inboxSource = `FROM inbox n LEFT JOIN users u ON n.actor=u.id LEFT JOIN conversations c ON n.item=c.id
      LEFT JOIN org_signatures o ON o.item=c.id AND n.kind IN ('reply','mention','quote')
      WHERE recipient=@me
      AND (n.actor IS NULL OR o.item IS NOT NULL OR (${visiblePerson}))
      AND (n.item IS NULL OR n.kind='mention' OR EXISTS (
        SELECT 1 FROM community_recipients r WHERE r.user_id=@me AND r.item=CASE
          WHEN n.kind='reply' THEN coalesce((SELECT replyTo FROM thread_links WHERE item=c.id),c.parent)
          WHEN n.kind='quote' THEN c.quote ELSE n.item END))
      AND (n.kind NOT IN ('like','repost') OR EXISTS(SELECT 1 FROM public_threads t WHERE t.id=c.id AND ${visibleToViewer("t").replaceAll("@u","@me")}))
      AND (n.item IS NULL OR (c.state='returned' AND n.kind='returned') OR
      (c.state='public' AND EXISTS(SELECT 1 FROM public_threads t WHERE t.id=coalesce(c.parent,c.id) AND ${visibleToViewer("t").replaceAll("@u", "@me")})))
`;
  const messageCategory = `CASE WHEN n.kind='follow' THEN 'follow'
    WHEN n.kind='reply' THEN 'reply' WHEN n.kind IN ('like','mention','repost','quote') THEN 'social'
    ELSE 'system' END`;
  function inboxCategory(value: unknown) {
    if (value == null || value === "all") return "all";
    if (typeof value !== "string" || !["reply","follow","social","system"].includes(value)) fail("未知消息分类");
    return value;
  }
  app.get("/api/community/unread", g.login, handle((req,res) => {
    const me = uid(req);
    if (!me) fail("请先登录",401);
    const unread = all(`SELECT category,count(*) total,max(id) latest FROM (
      SELECT n.id,${messageCategory} category
      ${inboxSource} AND n.seen=0) GROUP BY category`, {me});
    res.json({counts:Object.fromEntries(unread.map(r=>[r.category,r.total])),
      lastFollow:unread.find(r=>r.category==="follow")?.latest ?? null});
  }));
  app.get(
    "/api/community/inbox",
    g.login,
    handle((req, res) => {
      const me = uid(req);
      if (!me) fail("请先登录", 401);
      const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
      const category = inboxCategory(req.query.category);
      const items = all(
        `SELECT n.id,n.kind,n.created,n.seen,CASE WHEN c.parent IS NOT NULL THEN c.id END replyId,CASE WHEN o.item IS NULL THEN n.actor END actor,coalesce(o.name,u.display_name) name,coalesce(c.parent,c.id) item,substr(c.text,1,60) excerpt
      ${inboxSource} AND n.id<@before
      AND (@category='all' OR ${messageCategory}=@category)
      ORDER BY n.id DESC LIMIT 101`,
        { me, before, category },
      );
      res.json({ items: items.slice(0,100), next: items.length>100 ? items[99].id : null });
    }),
  );
  app.post("/api/community/read", ...write, handle((req, res) => {
    if (Number.isSafeInteger(req.body?.id)) {
      run("UPDATE inbox SET seen=1 WHERE recipient=? AND id=?",uid(req),req.body.id);
      return res.json({ok:true});
    }
    const category = inboxCategory(req.body?.category);
    run(
      `UPDATE inbox AS n SET seen=1 WHERE recipient=? AND id<=? AND (?='all' OR ${messageCategory}=?)`,
      uid(req),
      Number(req.body?.through) || 0,
      category, category,
    );
    res.json({ ok: true });
  }));
  app.get("/api/community/blocked", g.login, (req, res) =>
    res.json(
      all(
        "SELECT u.id,u.display_name name FROM users u JOIN community_actions a ON a.target=u.id WHERE a.user_id=? AND a.kind='block' AND u.status='active'",
        uid(req),
      ),
    ),
  );
  app.get(
    "/api/community/list/:mode/:value/:cursor",
    g.optional,
    handle((req, res) => {
      const { mode, value, cursor } = req.params,
        u = uid(req),
        v = Number(value) || 0;
      const filters: Record<string, string> = {
        latest: "article IS NULL",
        orgband:
          "c.id IN (SELECT item FROM org_signatures WHERE kind='band' AND target=@v)",
        orgvenue:
          "c.id IN (SELECT item FROM org_signatures WHERE kind='venue' AND target=@v)",
        orglabel:
          "c.id IN (SELECT item FROM org_signatures WHERE kind='label' AND target=@v)",
        home: "1",
        search:
          "length(@value) BETWEEN 1 AND 60 AND instr(lower(text||' '||topic||' '||coalesce(title,'' )||' '||coalesce(summary,'')),lower(@value))>0",
        event: "id IN (SELECT item FROM thread_links WHERE event=@v)",
        record: "id IN (SELECT item FROM thread_links WHERE record=@v)",
        replies: `c.user_id=@v AND c.id NOT IN (SELECT item FROM org_signatures) AND c.parent IS NOT NULL AND EXISTS(
          SELECT 1 FROM public_threads root WHERE root.id=c.parent AND root.parent IS NULL AND ${visibleToViewer("root")})`,
        originals:
          "c.user_id=@v AND c.id NOT IN (SELECT item FROM org_signatures) AND article IS NULL",
        authored:
          "c.user_id=@v AND c.id NOT IN (SELECT item FROM org_signatures) AND article IS NOT NULL",
        shares: `(c.id IN (SELECT target FROM community_actions WHERE kind='repost' AND user_id=@v)
          OR (c.quote IS NOT NULL AND c.user_id=@v))`,

        articles: "article IS NOT NULL",
        topic: "topic=@value",
        band: "band=@v",
        item: `c.id=@v AND (c.parent IS NULL OR EXISTS(SELECT 1 FROM public_threads root
          WHERE root.id=c.parent AND root.parent IS NULL AND ${visibleToViewer("root")}))`,
        article: "article=@v",
        topics: "0",
        profile: `NOT EXISTS(SELECT 1 FROM community_actions WHERE kind='block' AND ((user_id=@u AND target=@v) OR (user_id=@v AND target=@u)))
          AND c.id IN (SELECT id FROM conversations WHERE user_id=@v AND id NOT IN (SELECT item FROM org_signatures) AND parent IS NULL AND id<@cursor
          UNION ALL SELECT target FROM community_actions WHERE user_id=@v AND kind='repost' AND target<@cursor)`,
        following: `c.id IN (
          SELECT p.id FROM community_actions f JOIN conversations p ON p.user_id=f.target
            WHERE f.user_id=@u AND f.kind='follow' AND p.parent IS NULL AND p.id NOT IN (SELECT item FROM org_signatures)
          UNION ALL SELECT s.item FROM org_follows f JOIN org_signatures s USING(kind,target) WHERE f.user_id=@u
          UNION ALL SELECT r.target FROM community_actions f JOIN community_actions r ON r.user_id=f.target
            WHERE f.user_id=@u AND f.kind='follow' AND r.kind='repost')`,
        saved: `c.id IN (SELECT target FROM community_actions WHERE user_id=@u AND kind='save'
          UNION ALL SELECT p.id FROM user_saved_posts s JOIN conversations p ON p.article=s.post_id WHERE s.user_id=@u)`,
        comments: "parent=@v",
        mine: `${canManage("c")} AND state IN ('pending','returned')`,
      };
      if (["mine", "following", "saved"].includes(mode) && !u)
        fail("请先登录", 401);
      if (!Object.hasOwn(filters, mode)) fail("未知栏目");
      if (
        ["shares", "originals", "authored", "replies"].includes(mode) &&
        (!active(v) || hidden(u, v))
      )
        fail("用户不可见", 404);
      let pageCursor = Number(cursor) || Number.MAX_SAFE_INTEGER;
      let sort: "latest" | "oldest" | "relevant" = "latest";
      if (mode === "comments") {
        const p = publicItem(v);
        if (!p || hidden(u, p.user_id)) fail("内容不可见", 404);
        if (!Number.isSafeInteger(Number(cursor)) || Number(cursor) < 0) fail("无效的回复分页");
        // Notification/share links must open on the requested reply even
        // when a different order was selected in the original conversation.
        if (req.query.focus == null) {
          if (req.query.sort === "oldest" || req.query.sort === "relevant") sort = req.query.sort;
          else if (req.query.sort != null && req.query.sort !== "latest") fail("未知的回复排序");
          if (sort === "oldest") pageCursor = Number(cursor);
        } else if (!Number(cursor)) {
          const focus = Number(req.query.focus);
          if (!Number.isSafeInteger(focus) ||
            !one(`SELECT 1 FROM public_threads r WHERE r.parent=@v AND r.id=@focus AND ${visibleToViewer("r")}`,{u,v,focus}))
            fail("这条回复已不可见",404);
          pageCursor = focus + 1;
        }
      }
      // Old clients still consume the flat feed. Resolve only visible edges so
      // a removed or blocked parent never swallows its remaining replies.
      let threadIds: string | undefined;
      const totals = new Map<number,number>();
      let focusRoot: number | undefined;
      let pinnedRoot = 0;
      if (mode === "comments" && req.query.threaded === "1") {
        const branch = Number(req.query.branch || 0);
        const focus = Number(req.query.focus || 0);
        if (!Number.isSafeInteger(branch) || branch < 0 || (branch && focus)) fail("无效的回复分组");
        const roots = new Map<number,number>();
        const ids: number[] = [];
        const edges = all(`SELECT c.id,l.replyTo FROM public_threads c LEFT JOIN thread_links l ON l.item=c.id
          WHERE c.parent=@v AND ${visibleToViewer("c")} ORDER BY c.id`,{u,v});
        for (const {id,replyTo} of edges) {
          const root = roots.get(replyTo) ?? id;
          roots.set(id,root);
          if (root !== id) totals.set(root,(totals.get(root) ?? 0)+1);
          if (branch ? root===branch && id!==root : id===root) ids.push(id);
        }
        if (!branch && sort === "relevant") {
          const pin = one("SELECT item FROM pinned_comments WHERE parent=?",v);
          pinnedRoot = roots.get(pin?.item) ?? 0;
        }
        if (branch && roots.get(branch)!==branch) fail("这条评论已不可见",404);
        if (focus) {
          focusRoot = roots.get(focus);
          if (!focusRoot) fail("这条回复已不可见",404);
          threadIds = JSON.stringify([focusRoot,focus]);
          pageCursor = 0;
          sort = "oldest";
        } else threadIds = JSON.stringify(ids);
        filters.comments += " AND c.id IN (SELECT value FROM json_each(@threadIds))";
      }
      const mine = mode === "mine";
      const filter =
        (mine || mode === "comments" || mode === "replies" || mode === "item"
          ? ""
          : "parent IS NULL AND ") + filters[mode];
      const page = mode === "topics"
          ? { items: [], next: null }
          : pageItems(filter, mine, {
              mode,
              u,
              v,
              value:
                mode === "search" && req.query.q
                  ? clean(req.query.q).slice(0, 60)
                  : value,
              cursor: pageCursor, threadIds, pinnedRoot,
            }, sort);
      if (threadIds) for (const item of page.items) {
        Object.assign(item, { threadCount: totals.get(item.id) ?? 0,
          nested: !!req.query.branch || (!!focusRoot && item.id !== focusRoot) });
      }
      res.json({
        ...page,
        canPost: !!u && phone(u),
        writer: !!u && writer(u),
        topics: mode === "comments" || mode === "mine" ? [] : recentTopics(u),
      });
    }),
  );
  app.get("/api/community/image/:name", g.optional, (req, res) => {
    const name = req.params.name;
    res.set("Cache-Control",uid(req) ? "private, no-store" : "private, no-cache").vary("Authorization");
    const allowed = one(
      `SELECT 1 FROM community_media m WHERE m.name=@name AND (
       EXISTS(SELECT 1 FROM public_threads c WHERE c.id=m.item AND ${visibleToViewer("c")}
          AND (c.parent IS NULL OR EXISTS(SELECT 1 FROM public_threads root
            WHERE root.id=c.parent AND root.parent IS NULL AND ${visibleToViewer("root")})))
       OR EXISTS(SELECT 1 FROM conversations c WHERE c.id=m.item AND c.state IN ('pending','returned')
          AND ${canManage("c")} AND NOT EXISTS(SELECT 1 FROM returned_media WHERE item=c.id AND expires<=CURRENT_TIMESTAMP)))`,
      {name,u:uid(req)},
    );
    if (!allowed) return res.sendStatus(404);
    res.sendFile(path.join(root, name));
  });
  app.get("/api/moderation/image/:name", ...g.admin, (req, res) => {
    if (!one("SELECT item FROM community_media WHERE name=?", req.params.name))
      return res.sendStatus(404);
    res.sendFile(path.join(root, req.params.name));
  });
  async function verify(data: Buffer, kb: number, edge: number) {
    if (!data.length || data.length > kb * 1024) fail("图片体积超限");
    try {
      const sharp = (await import("sharp")).default;
      const img = sharp(data, { limitInputPixels: edge * edge });
      const m = await img.metadata();
      if (
        !["webp", "jpeg", "png"].includes(m.format) ||
        Math.max(m.width, m.height) > edge ||
        m.exif ||
        m.pages > 1
      )
        throw Error();
      // Decode to validate the file without computing channel histograms.
      await img.resize(1, 1, { fit: "fill" }).raw().toBuffer();
      return m.format === "jpeg" ? "jpg" : m.format;
    } catch {
      fail("无法校验图片，请重新选择图片", 422);
    }
  }
  db.exec(`CREATE TABLE IF NOT EXISTS user_avatars(
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    version TEXT UNIQUE, image BLOB, revision TEXT NOT NULL,
    day TEXT, attempts INTEGER NOT NULL DEFAULT 0)`);
  app.get("/api/avatars/:version", (req, res) => {
    const row = one(
      "SELECT image FROM user_avatars JOIN users ON users.id=user_id WHERE version=? AND users.status='active'",
      req.params.version,
    );
    if (!row) return res.sendStatus(404);
    res
      .set("Cache-Control", "public, max-age=300")
      .type("jpeg")
      .send(row.image);
  });
  app.post(
    "/api/account/avatar",
    ...write,
    handle(async (req, res) => {
      const id = uid(req);
      if (!id || !active(id)) fail("请先完成登录", 403);
      const revision = randomUUID();
      if (req.body?.remove === true) {
        if (req.body.image != null) fail("请选择上传或移除其中一项", 400);
        if (!one("SELECT 1 FROM user_avatars WHERE user_id=?", id))
          fail("未收到头像图片。请在网站或 App 设置页重新选择并保存。", 409);
        run(
          "UPDATE user_avatars SET version=NULL,image=NULL,revision=? WHERE user_id=?",
          revision,
          id,
        );
        return res.json({ avatarUrl: null });
      }
      const data = clean(req.body?.image);
      if (!data || data.length > 140000) fail("请选择 100 KB 以内的头像");
      if (!safety.enabled) fail("图片审核暂不可用，请稍后再试", 503);
      const input = Buffer.from(data, "base64");
      await verify(input, 100, 800);
      const day = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
      // A newer upload or removal invalidates any review still in flight.
      const reserved = db
        .prepare(
          `INSERT INTO user_avatars(user_id,revision,day,attempts)
        VALUES(?,?,?,1) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,
        attempts=CASE WHEN day=excluded.day THEN attempts+1 ELSE 1 END,
        day=excluded.day WHERE day!=excluded.day OR attempts<10`,
        )
        .run(id, revision, day);
      if (!reserved.changes) fail("今天更换头像次数已达上限", 429);
      const sharp = (await import("sharp")).default;
      const image = await sharp(input, { limitInputPixels: 800 * 800 })
        .resize(320, 320)
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 82 })
        .toBuffer();
      const reason = await safety.review(
        "avatar:" + id,
        "",
        async function* () {
          yield image;
        },
      );
      if (reason.endsWith(" · 图片")) fail("头像未通过审核，请换一张图片", 422);
      if (reason) fail("图片审核暂不可用，请稍后再试", 503);
      const version = randomUUID();
      const result = db
        .prepare(
          `UPDATE user_avatars SET image=?,version=? WHERE user_id=? AND revision=?
        AND EXISTS(SELECT 1 FROM users WHERE id=user_id AND status='active')`,
        )
        .run(image, version, id, revision);
      if (!result.changes) fail("头像已变更，请刷新重试", 409);
      res.json({ avatarUrl: "/api/avatars/" + version });
    }),
  );

  const submission = (user: number, nonce: string) => one(
    `SELECT c.id,c.state,c.text,f.digest FROM conversations c
     LEFT JOIN submission_fingerprints f ON f.item=c.id WHERE c.user_id=? AND c.nonce=?`, user,nonce);
  // Positions count UTF-16 code units in the trimmed plain text (DOM and UITextView).
  const mentionsOf = (body:any) => {
    const list = body.mentions ?? [];
    if (!Array.isArray(list) || list.length>20) fail("一次最多提及 20 次");
    return list.map((m:any)=>({kind:clean(m?.kind),id:m?.id,start:m?.start,name:m?.name}));
  };
  const fingerprint = (body: any) => createHash("sha256").update(JSON.stringify([
    clean(body.text),clean(body.topic).replace(/^#+/, ""),body.parent,body.quote,body.band,
    body.event,body.record,body.mention,body.replyTo,body.venue,
    body.identity?.kind,body.identity?.id,(body.images ?? []).map((pair:any) => clean(pair?.image)),
    ...(mentionsOf(body).length ? [mentionsOf(body)] : []),
  ])).digest("hex");
  const conflict = (row: any) => ({
    id:row.id,state:row.state,code:"nonce_conflict",previous:row.state==="removed" ? "" : row.text,
    error:row.state==="removed" ? "原内容已删除，请确认后另发" : "已提交过其他版本，请核对后另发",
  });
  // Match all fields on a lost response. Equal text alone cannot identify an
  // attachment, a reply target or the organization that signed a submission.
  app.post("/api/community/submission/:nonce",...write,handle((req,res) => {
    const row = submission(uid(req),req.params.nonce);
    if (!row) return res.status(404).json({error:"暂无提交记录"});
    signature(uid(req), signedBy(row.id));
    if (!Array.isArray(req.body?.images ?? []) || req.body?.images?.length > communityImageLimit || req.params.nonce !== req.body?.nonce)
      fail("请检查提交记录");
    if (row.digest !== fingerprint(req.body) || !["public","pending","returned"].includes(row.state))
      return res.status(409).json(conflict(row));
    res.json({id:row.id,state:row.state});
  }));
  app.get("/api/community/submission/:nonce",g.login,handle((req,res) => {
    const row = submission(uid(req),req.params.nonce);
    if (!row) return res.status(404).json({error:"暂无提交记录"});
    signature(uid(req), signedBy(row.id));
    res.json({id:row.id,state:row.state,text:row.state==="removed" ? "" : row.text});
  }));
  function associationsVisible(
    user: number, parent?: number, quote?: number, replyTo?: number, mention?: number,
  ) {
    if (parent || quote) {
      const root = publicItem((parent || quote)!);
      if (!root || hidden(user,root.user_id)) return false;
    }
    if (replyTo) {
      const reply = one("SELECT user_id FROM public_threads WHERE id=? AND parent=?",replyTo,parent);
      if (!reply || hidden(user,reply.user_id)) return false;
    }
    return !mention || (!!active(mention) && !hidden(user,mention));
  }
  app.post(
    "/api/community/publish",
    ...write,
    handle(async (req, res) => {
      const u = uid(req);

      const { event, record, mention, replyTo, venue } = req.body || {};
      const { parent, quote, band, images = [], nonce } = req.body || {};
      // Only standalone posts require a verified number. Linked posts still
      // pass the same visibility, rate limit and moderation checks below.
      const standalone = !parent && !quote;
      if (standalone && !phone(u)) fail("绑定并验证手机号后才能发布", 403);
      const text = clean(req.body?.text),
        topic = clean(req.body?.topic).replace(/^#+/, "");
      if (tooLong(topic,40)) fail("话题不能超过 40 个字符");
      if (tooLong(text,parent ? 300 : 500)) fail(parent ? "评论不能超过 300 个字符" : "动态不能超过 500 个字符");
      if (!text) fail(parent ? "请填写回复内容" : "请填写正文");
      if (!Array.isArray(images)) fail("配图格式异常，请重新选择图片");
      if (images.length > communityImageLimit) fail(`最多添加 ${communityImageLimit} 张图片`);
      if (!validSubmissionId(nonce)) fail("提交编号无效，请刷新页面后重试");
      if (
        [parent, quote, band, event, record, mention, replyTo, venue].some(
          (x) => x != null && (!Number.isSafeInteger(x) || x <= 0),
        ) ||
        (parent &&
          (quote || band || event || record || venue || topic)) ||
        (replyTo && !parent)
      )
        fail("无效关联");
      if (topic.includes("/") || topic === "." || topic === "..")
        fail("话题名称不能使用路径符号");
      // A nonce identifies a single immutable submission, not every subsequent
      // edit to the client's local draft. Never acknowledge a different body.
      const digest = fingerprint(req.body);
      const duplicate = () => submission(u,nonce);
      const replay = () => {
        const row = duplicate();
        if (!row) return false;
        const {id,state} = row;
        signature(u, signedBy(id));
        if (row.digest !== digest || !["public","pending","returned"].includes(state)) {
          res.status(409).json(conflict(row));
        } else res.json({id,state});
        return true;
      };
      if (replay()) return;
      const files: { name: string; data: Buffer; thumb: number }[] = [];
      for (const pair of images) {
        const key = randomUUID();
        const data = Buffer.from(clean(pair?.image), "base64");
        if ((await verify(data, 300, 1600)) !== "jpg")
          fail("动态图片请使用 JPEG");
        const sharp = (await import("sharp")).default;
        const thumb = await sharp(data)
          .resize(480, 480, { fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 72 })
          .toBuffer();
        files.push(
          { name: key + ".jpg", data, thumb: 0 },
          { name: key + "-thumb.jpg", data: thumb, thumb: 1 },
        );
      }
      if (replay()) return;
      if (!active(u) || (standalone && !phone(u))) fail("请重新验证账号", 403);
      if (parent || quote) {
        const original = publicItem(parent || quote);
        if (!original || hidden(u, original.user_id)) fail("原帖不可见", 404);
      }
      if (band && !one("SELECT id FROM bands WHERE id=?", band))
        fail("乐队不存在");
      if (mention && (!active(mention) || hidden(u, mention)))
        fail("无法提及该用户");
      if (replyTo) {
        const r = one(
          "SELECT user_id FROM public_threads WHERE id=? AND parent=?",
          replyTo,
          parent,
        );
        if (!r || hidden(u, r.user_id)) fail("该评论已不可见");
      }
      if (venue && !one("SELECT id FROM venues WHERE id=?", venue))
        fail("未找到场地");
      if (event && !one("SELECT id FROM featured_events WHERE id=?", event))
        fail("未找到演出");
      if (
        record &&
        !one(
          "SELECT id FROM releases WHERE id=? AND status='published'",
          record,
        )
      )
        fail("未找到唱片");
      const reason =
        check(topic + " " + text) ||
        (safety.enabled ? "自动审核中" : images.length ? "图片待核对" : "");
      const state = reason ? "pending" : "public";
      try {
        const id = db.transaction(() => {
          if (safety.enabled) {
            const usage = one(
              `SELECT count(*) FILTER(WHERE parent IS NULL) posts,count(parent) replies,
              coalesce(sum((SELECT count(*) FROM community_media m WHERE m.item=c.id AND thumb=0)),0) images
              FROM conversations c WHERE c.user_id=? AND c.created>=datetime('now','+8 hours','start of day','-8 hours')`,
              u,
            );
            if (parent ? usage.replies >= 100 : usage.posts >= 20)
              fail("今日发布次数已达上限", 429);
            if (usage.images + images.length > 50)
              fail("今日上传图片已达上限", 429);
          }
          const id = run(
            "INSERT INTO conversations(user_id,parent,quote,band,text,topic,state,reason,nonce) VALUES(?,?,?,?,?,?,?,?,?)",
            u,
            parent ?? null,
            quote ?? null,
            band ?? null,
            text,
            topic,
            state,
            reason,
            nonce,
          ).lastInsertRowid;
          const org = signature(u, req.body.identity);
          if (org)
            run(
              "INSERT INTO org_signatures VALUES(?,?,?,?)",
              id,
              org.kind,
              org.id,
              org.name,
            );
          run("INSERT INTO submission_fingerprints VALUES(?,?)",id,digest);
          let end = 0;
          for (const m of mentionsOf(req.body)) {
            if (!Number.isSafeInteger(m.start) || m.start<end || !Number.isSafeInteger(m.id) || m.id<=0 ||
                !["user","band","venue","label"].includes(m.kind)) fail("提及位置无效");
            const target = m.kind==="user" ? one("SELECT display_name name FROM users WHERE id=? AND status='active'",m.id)
              : one("SELECT name FROM identity_directory WHERE kind=? AND id=?",m.kind,m.id);
            if (!target || target.name!==m.name || !text.startsWith("@"+target.name,m.start) ||
                (m.kind==="user" && hidden(u,m.id))) fail("提及对象已变更，请重新选择");
            end=m.start+1+target.name.length;
            run("INSERT INTO inline_mentions VALUES(?,?,?,?,?)",id,m.start,m.kind,m.id,m.name);
          }
          if (venue) run("INSERT INTO thread_venues VALUES(?,?)",id,venue);
          run(
            "INSERT INTO thread_links VALUES(?,?,?,?,?)",
            id,
            event ?? null,
            record ?? null,
            replyTo ?? null,
            mention ?? null,
          );
          if (files.length) fs.mkdirSync(root, { recursive: true });
          for (const f of files) {
            fs.writeFileSync(path.join(root, f.name), f.data, { flag: "wx" });
            run(
              "INSERT INTO community_media VALUES(?,?,?)",
              f.name,
              id,
              f.thumb,
            );
          }
          return id;
        })();
        if (reason !== "自动审核中") return res.json({ id, state });
        // Keep the client contract. Return pending for slow calls, finish privately.
        const finish = async () => {
          const result = await safety.review(
            (parent ? "评论 #" : "动态 #") + id,
            topic + " " + text,
            async function* () {
              for (const file of files) if (!file.thumb) yield file.data;
            },
          );
          let next = result;
          if (!next) {
            if (
              !active(u) ||
              (standalone && !phone(u)) ||
              !associationsVisible(u,parent,quote,replyTo,mention)
            )
              next = "账号或原帖状态变化";
            else
              try {
                signature(u, signedBy(id));
                next = check(topic + " " + text);
              } catch {
                next = "关键词复核";
              }
          }
          const status = next.startsWith("高风险")
            ? "returned"
            : next
              ? "pending"
              : "public";
          run(
            "UPDATE conversations SET state=?,reason=? WHERE id=? AND state='pending' AND reason='自动审核中'",
            status,
            next,
            id,
          );
        };
        const done = finish().catch(() => {
          run(
            "UPDATE conversations SET reason='自动审核异常' WHERE id=? AND reason='自动审核中'",
            id,
          );
        });
        await Promise.race([
          done,
          new Promise((resolve) => setTimeout(resolve, 2500).unref()),
        ]);
        if (!replay()) fail("提交状态已变化，请刷新核对",409);
        return;
      } catch (e) {
        if (duplicate()) throw e;
        for (const f of files)
          fs.rmSync(path.join(root, f.name), { force: true });
        throw e;
      }
    }),
  );
  app.post(
    "/api/community/action",
    ...write,
    handle((req, res) => {
      if (!uid(req)) fail("请先完成登录", 403);
      const { kind, target, enabled, reason } = req.body || {},
        u = uid(req);
      if (
        !Number.isSafeInteger(target) ||
        target <= 0 ||
        typeof enabled !== "boolean"
      )
        fail("无效操作");
      if (["follow", "block"].includes(kind)) {
        if (
          target === u ||
          !active(target) ||
          (kind === "follow" && hidden(u, target))
        )
          fail("无法操作此用户");
        if (kind === "block" && enabled)
          run(
            "DELETE FROM community_actions WHERE kind='follow' AND ((user_id=? AND target=?) OR (user_id=? AND target=?))",
            u,
            target,
            target,
            u,
          );
      } else if (kind === "delete") {
        const expected = req.body.expectedState ?? null;
        if (expected !== null && !["pending","returned","public"].includes(expected)) fail("无效的内容状态");
        const removed = run(
          `UPDATE conversations AS c SET state='removed' WHERE id=@id
           AND (@expected IS NULL OR state=@expected)
           AND state!='removed' AND article IS NULL AND ${canManage("c")}`,
          {id:target,u,expected},
        );
        if (!removed.changes) {
          if (expected && one(`SELECT 1 FROM conversations c WHERE id=@id AND article IS NULL
            AND state!='removed' AND ${canManage("c")}`, {id:target,u}))
            fail("审核状态已变化，未删除内容，请刷新后确认",409);
          fail("内容已删除或没有管理权限",403);
        }
        cleanupMedia();
        return res.json({ ok: true });
      } else {
        const p = one("SELECT * FROM public_threads WHERE id=?", target);
        const parent = p?.parent ? publicItem(p.parent) : null;
        if (!p || hidden(u, p.user_id) || (p.parent && (!parent || hidden(u,parent.user_id))))
          fail("内容不可见", 404);
        if (kind === "pin") {
          if (!parent) fail("仅可置顶回复");
          if (!one("SELECT 1 FROM community_recipients WHERE item=? AND user_id=?", parent.id, u))
            fail("仅主帖作者可置顶回复", 403);
          // The parent is resolved from the public reply. A stale unpin must
          // never clear a different reply selected by another manager.
          run(enabled
            ? "INSERT INTO pinned_comments(parent,item) VALUES(?,?) ON CONFLICT(parent) DO UPDATE SET item=excluded.item"
            : "DELETE FROM pinned_comments WHERE parent=? AND item=?", parent.id, target);
          return res.json({ ok: true });
        }
        if (kind === "save" && p.article) {
          run(
            enabled
              ? "INSERT OR IGNORE INTO user_saved_posts(user_id,post_id) VALUES(?,?)"
              : "DELETE FROM user_saved_posts WHERE user_id=? AND post_id=?",
            u,
            p.article,
          );
          return res.json({ ok: true });
        }
        if (kind === "report") {
          if (tooLong(clean(reason),200)) fail("举报原因最多 200 个字符");
          run(
            "INSERT OR IGNORE INTO community_reports(user_id,item,reason) VALUES(?,?,?)",
            u,
            target,
            clean(reason) || "申请复核",
          );
          return res.json({ ok: true });
        }
        if (
          !["like", "save", "repost"].includes(kind) ||
          (p.parent && kind !== "like")
        )
          fail("无效操作");

      }
      run(
        enabled
          ? "INSERT OR IGNORE INTO community_actions VALUES(?,?,?)"
          : "DELETE FROM community_actions WHERE user_id=? AND kind=? AND target=?",
        u,
        kind,
        target,
      );
      const count =
        kind === "like" || kind === "repost"
          ? one(`SELECT ${reactionCount(kind,"@id")} n`,{id:target,u}).n
          : undefined;
      res.json({ ok: true, count });
    }),
  );
  const author: RequestHandler = (req, res, next) =>
    writer(uid(req))
      ? next()
      : res.status(403).json({ error: "尚未开通文章作者权限" });
  // Draft files stay outside the public uploads tree. The existing rich text
  // editor renders ordinary img tags, so grant a short-lived, read-only cookie
  // scoped to previews. It cannot authenticate any API request.
  const previewKey = randomUUID();
  const preview =
    (staff: boolean): RequestHandler =>
    (req, res, next) => {
      const ticket = jwt.sign(
        { reader: staff ? "moderator" : uid(req) },
        previewKey,
        { expiresIn: "15m" },
      );
      res.cookie("studioPreview", ticket, {
        path: "/uploads",
        httpOnly: true,
        sameSite: "strict",
        secure: req.secure || req.get("x-forwarded-proto") === "https",
        maxAge: 900000,
      });
      next();
    };
  app.get("/uploads/studio-:key", (req, res) => {
    const file = "studio-" + req.params.key;
    res.set("Cache-Control", "private, no-store");
    const row = one("SELECT user_id FROM manuscript_images WHERE name=?", file);
    if (!row) return res.sendStatus(404);
    try {
      const ticket =
        req.headers.cookie?.match(/(?:^|; *)studioPreview=([^;]+)/)?.[1] || "";
      const { reader } = jwt.verify(ticket, previewKey) as jwt.JwtPayload;
      if (
        reader === "moderator" ||
        (reader === row.user_id && writer(reader) && active(reader))
      )
        return res.sendFile(path.join(root, file));
    } catch {}
    res.sendStatus(404);
  });
  function imagesIn(p: any, u: number) {
    const sources = [
      p.coverImageURL,
      ...Array.from(
        String(p.body).matchAll(/<img\b[^>]*\bsrc="([^"]+)"/gi),
        (m) => m[1],
      ),
    ].filter(Boolean);
    const files = [
      ...new Set(sources.map((url) => url.slice("/uploads/".length))),
    ];
    for (const name of files)
      if (
        !one(
          "SELECT 1 FROM manuscript_images WHERE name=? AND user_id=?",
          name,
          u,
        )
      )
        fail("请重新上传本人稿件的图片");
    return files;
  }
  const studio = [g.login, author, preview(false)];
  const manuscript = (r: any) => ({
    ...JSON.parse(r.payload),
    id: r.id,
    state: r.state,
    reason: r.reason,
    updatedAt: String(r.version),
    status: "draft",
  });
  // Legacy manuscripts predate synchronization from the editorial workspace.
  // A detached publication stays readable by its author but cannot be resubmitted.
  const studioState = `CASE WHEN m.state IN ('published','archived') THEN
    CASE WHEN p.status='published' AND p.content_type='article' THEN 'published' ELSE 'archived' END
    ELSE m.state END`;
  app.get("/api/studio/posts", ...studio, (req, res) =>
    res.json({
      posts: all(
        `SELECT m.id,${studioState} state,m.reason,CAST(m.version AS TEXT) updatedAt,
          coalesce(p.title,json_extract(m.payload,'$.title')) title,
          coalesce(p.summary,json_extract(m.payload,'$.summary')) summary
          FROM manuscripts m LEFT JOIN posts p ON p.id=m.post_id
          WHERE m.user_id=? ORDER BY m.id DESC`,
        uid(req),
      ),
    }),
  );
  app.get("/api/studio/posts/:id", ...studio, (req, res) => {
    const row = one(
      `SELECT m.id,m.payload,m.reason,m.version,m.post_id,${studioState} state
        FROM manuscripts m LEFT JOIN posts p ON p.id=m.post_id WHERE m.user_id=? AND m.id=?`,
      uid(req),
      req.params.id,
    );
    if (!row) return res.status(404).json({ error: "未找到稿件" });
    const post = manuscript(row);
    if (row.post_id) {
      const current = one(`SELECT title,summary,body,slug,cover_image_url coverImageURL,
        source_name sourceName,external_url externalURL,featured_event_id featuredEventId,
        city_zh city,tags_json tagsJSON,published_at publishedAt FROM posts WHERE id=?`,row.post_id);
      if (current) Object.assign(post,current,{tags:JSON.parse(current.tagsJSON || "[]")});
    }
    res.json({ post });
  });
  const save: RequestHandler = handle((req, res) => {
    const u = uid(req),
      v = req.body || {},
      submit = v.status === "published";
    const name = one(
      "SELECT display_name FROM users WHERE id=?",
      u,
    ).display_name;
    const identity = signature(u, v.identity);
    if (submit && !clean(v.title)) fail("请补全文章标题");
    let p;
    try {
      p = parse({
        ...v,
        contentType: "article",
        sourceName: identity?.name || name,
        sortOrder: 0,
        status: "draft",
        publishedAt: null,
      });
    } catch {
      fail("请核对文章标题和关联演出");
    }
    const sources = imagesIn(p, u);
    if (submit && (!p.summary || !p.body.replace(/<[^>]*>/g, "").trim()))
      fail("请补全摘要和正文");
    if (
      (p.coverImageURL &&
        !/^\/uploads\/[a-z0-9_./-]+$/i.test(p.coverImageURL)) ||
      (p.externalURL && !/^https?:\/\//i.test(p.externalURL))
    )
      fail("链接格式错误");
    if (submit)
      check(
        [
          p.title,
          p.summary,
          p.body.replace(/<[^>]*>/g, ""),
          p.tagsJSON,
          p.city,
          p.externalURL,
        ].join(" "),
      );
    const data = JSON.stringify({
      ...p,
      identity,
      tags: JSON.parse(p.tagsJSON),
    });
    if (submit && !phone(u)) fail("请先绑定手机号再提交文章", 403);
    const state = submit ? "pending" : "draft";
    const scanArticle = (id: number | bigint, version: number) => {
      if (!submit || !safety.enabled) return;
      run(
        "UPDATE manuscripts SET reason='自动审核中' WHERE id=? AND version=?",
        id,
        version,
      );
      const content = [
        p.title,
        p.summary,
        p.body.replace(/<[^>]*>/g, " "),
        p.city,
        p.tagsJSON,
        p.externalURL,
      ].join(" ");
      const recover = () => {
        try {
          run("UPDATE manuscripts SET reason='自动审核异常' WHERE id=? AND version=? AND state='pending' AND reason='自动审核中'",id,version);
        } catch { console.error("Article moderation recovery failed",id); }
      };
      const watchdog = setTimeout(recover, 180_000);
      watchdog.unref();
      void safety
        .review("文章 #" + id, content, async function* () {
          for (const name of sources)
            yield await fs.promises.readFile(path.join(root, name));
        })
        .then((reason) => {
          run(
            "UPDATE manuscripts SET reason=? WHERE id=? AND version=? AND state='pending' AND reason='自动审核中'",
            reason || "机审通过，待编辑复核",
            id,
            version,
          );
        })
        .catch(recover).finally(() => clearTimeout(watchdog));
    };
    if (req.method === "POST") {
      const id = run(
        "INSERT INTO manuscripts(user_id,payload,state) VALUES(?,?,?)",
        u,
        data,
        state,
      ).lastInsertRowid;
      scanArticle(id, 1);
      return res.json({ id, updatedAt: "1" });
    }
    const saved = one(
      "UPDATE manuscripts SET payload=?,state=?,reason='',version=version+1 WHERE id=? AND user_id=? AND version=? AND state IN ('draft','returned') RETURNING id,version",
      data,
      state,
      req.params.id,
      u,
      clean(v.expectedUpdatedAt),
    );
    if (!saved) fail("稿件已更新或当前不可编辑，请刷新核对", 409);
    scanArticle(saved.id, saved.version);
    res.json({ id: saved.id, updatedAt: String(saved.version) });
  });
  app.post("/api/studio/posts", ...studio, g.limit, save);
  app.put("/api/studio/posts/:id", ...studio, g.limit, save);
  app.post(
    "/api/studio/image/:target",
    ...studio,
    g.limit,
    multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: 400 * 1024, files: 1, parts: 3 },
    }).single("image"),
    handle(async (req, res) => {
      const data = req.file?.buffer;
      if (!data) fail("请选择图片");
      const cover = req.params.target === "cover";
      const ext = await verify(data, cover ? 300 : 400, cover ? 1600 : 1920);
      const name = "studio-" + randomUUID() + "." + ext;
      fs.mkdirSync(root, { recursive: true });
      await fs.promises.writeFile(path.join(root, name), data!, { flag: "wx" });
      run("INSERT INTO manuscript_images VALUES(?,?)", name, uid(req));
      res.json({ url: "/uploads/" + name });
    }),
  );
  app.get("/api/moderation", ...g.admin, preview(true), (req, res) => {
    const query = clean(req.query.q).slice(0, 60);
    const users =
      req.query.scope === "queue"
        ? []
        : all(
            "SELECT id,display_name name,EXISTS(SELECT 1 FROM writers WHERE user_id=users.id) writer FROM users WHERE status='active' AND (id=? OR instr(display_name,?)>0) ORDER BY writer DESC,id DESC LIMIT 50",
            query,
            query,
          );
    if (req.query.scope === "users")
      return res.json({
        users: users.map((u) => ({ ...u, identities: affiliations(u.id) })),
      });
    res.json({
      users,
      posts: all(
        "SELECT m.* FROM manuscripts m JOIN writers w ON w.user_id=m.user_id WHERE state='pending' AND reason!='自动审核中' ORDER BY id LIMIT 50",
      ).map(manuscript),
      rules: all("SELECT * FROM community_rules"),
      pending:
        all(`SELECT c.id,c.text,c.topic,c.reason,c.parent,c.created,u.display_name author,
        o.kind orgKind,o.name orgName,
        (SELECT coalesce(nullif(name_zh,''),name) FROM bands WHERE id=c.band) bandName,
        (SELECT coalesce(nullif(v.name_zh,''),v.name) FROM thread_venues tv JOIN venues v ON v.id=tv.venue WHERE tv.item=c.id) venueName,
        (SELECT title FROM featured_events WHERE id=l.event) eventTitle,
        (SELECT title FROM releases WHERE id=l.record AND status='published') recordTitle,
        (SELECT display_name FROM users WHERE id=l.mention AND status='active') mentionName,
        (SELECT author||' · '||substr(coalesce(title,text),1,500) FROM public_threads WHERE id=c.parent) parentPreview,
        (SELECT author||' · '||substr(coalesce(title,text),1,500) FROM public_threads WHERE id=c.quote) quotePreview,
        (SELECT author||' · '||substr(text,1,300) FROM public_threads WHERE id=l.replyTo) replyPreview,
        (SELECT json_group_array(json_object('name',name) ORDER BY rowid)
         FROM community_media WHERE item=c.id AND thumb=0) images
        FROM conversations c LEFT JOIN users u ON u.id=c.user_id
        LEFT JOIN org_signatures o ON o.item=c.id LEFT JOIN thread_links l ON l.item=c.id
        WHERE c.state='pending' AND c.reason!='自动审核中' ORDER BY c.id LIMIT 50`).map(
          (c) => ({ ...c, images: JSON.parse(c.images) }),
        ),
      reports: all(
        "SELECT r.id,r.reason,r.item,c.parent,c.text,p.title FROM community_reports r JOIN conversations c ON c.id=r.item LEFT JOIN posts p ON p.id=c.article WHERE done=0 LIMIT 50",
      ),
    });
  });
  app.post(
    "/api/moderation",
    ...g.admin,
    g.limit,
    handle((req, res) => {
      const { kind, id, version } = req.body || {},
        reason = clean(req.body?.reason).slice(0, 250);
      const actor = (req as any).user.username || "admin";
      const promoted: string[] = [];
      try {
        db.transaction(() => {
          if (kind === "block" || kind === "review" || kind === "forget") {
            const word = fold(reason);
            if (!word || word.length > 60) fail("请输入有效关键词");
            if (kind === "forget")
              run("DELETE FROM community_rules WHERE word=?", word);
            else
              run(
                "INSERT OR REPLACE INTO community_rules VALUES(?,?)",
                word,
                kind,
              );
          } else {
            if (!Number.isSafeInteger(id) || id <= 0) fail("无效编号");
            if (["return", "reject", "remove"].includes(kind) && !reason)
              fail("请填写处理理由");
            if (kind === "verify" || kind === "unverify") {
              const [type, value] = reason.split(":");
              const target = Number(value);
              if (
                !active(id) ||
                !Number.isSafeInteger(target) ||
                !["band", "label", "venue"].includes(type)
              )
                fail("请检查关联身份");
              if (kind === "unverify" && one("SELECT 1 FROM identity_requests WHERE user_id=? AND kind=? AND target=? AND state='approved'",id,type,target))
                fail("请在用户与角色中单独设置展示或解绑",409);
              if (
                kind === "verify" &&
                !one(
                  type === "band"
                    ? "SELECT 1 FROM bands WHERE id=?"
                    : type === "venue"
                      ? "SELECT 1 FROM venues WHERE id=?"
                      : "SELECT 1 FROM accounts WHERE id=? AND status='active' AND account_type='label'",
                  target,
                )
              )
                fail("关联对象不存在");
              run(
                kind === "verify"
                  ? "INSERT OR IGNORE INTO listener_affiliations VALUES(?,?,?)"
                  : "DELETE FROM listener_affiliations WHERE user_id=? AND kind=? AND target=?",
                id,
                type,
                target,
              );
            } else if (kind === "grant" || kind === "revoke") {
              if (!active(id)) fail("用户不存在");
              if (kind === "grant")
                run("INSERT OR IGNORE INTO writers VALUES(?)", id);
              else {
                run("DELETE FROM writers WHERE user_id=?", id);
                run(
                  "UPDATE manuscripts SET state='returned',reason='作者权限已撤销',version=version+1 WHERE user_id=? AND state='pending'",
                  id,
                );
              }
            } else if (kind === "approve" || kind === "return") {
              const m = one(
                "SELECT * FROM manuscripts WHERE id=? AND version=? AND state='pending' AND reason!='自动审核中'",
                id,
                clean(version),
              );
              if (!m || !writer(m.user_id) || !active(m.user_id))
                fail("稿件已处理或权限已变化", 409);
              let postId = null;
              if (kind === "approve") {
                const p = manuscript(m);
                const org = signature(m.user_id, p.identity);
                if (org) p.sourceName = org.name;
                check(
                  [
                    p.title,
                    p.summary,
                    p.body.replace(/<[^>]*>/g, ""),
                    p.tagsJSON,
                    p.city,
                    p.externalURL,
                  ].join(" "),
                );
                for (const name of imagesIn(p, m.user_id)) {
                  if (!fs.existsSync(path.join(uploads, name))) {
                    try {
                      fs.linkSync(
                        path.join(root, name),
                        path.join(uploads, name),
                      );
                    } catch (err: any) {
                      if (err.code !== "EXDEV") throw err;
                      fs.copyFileSync(
                        path.join(root, name),
                        path.join(uploads, name),
                        fs.constants.COPYFILE_EXCL,
                      );
                    }
                    promoted.push(name);
                  }
                }
                postId = run(
                  `INSERT INTO posts(slug,content_type,status,title,summary,body,cover_image_url,source_name,external_url,featured_event_id,city_zh,tags_json,published_at)
 VALUES(?,'article','published',?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`,
                  "article-" + randomUUID(),
                  p.title,
                  p.summary,
                  p.body,
                  p.coverImageURL,
                  p.sourceName,
                  p.externalURL,
                  p.featuredEventId,
                  p.city,
                  p.tagsJSON,
                ).lastInsertRowid;
                run(
                  "UPDATE conversations SET user_id=? WHERE article=?",
                  m.user_id,
                  postId,
                );
                if (org)
                  run(
                    "INSERT INTO org_signatures SELECT id,?,?,? FROM conversations WHERE article=?",
                    org.kind,
                    org.id,
                    org.name,
                    postId,
                  );
              }
              run(
                "UPDATE manuscripts SET state=?,reason=?,post_id=?,version=version+1 WHERE id=?",
                postId ? "published" : "returned",
                reason,
                postId,
                id,
              );
            } else if (kind === "allow" || kind === "reject") {
              const c = one(
                "SELECT * FROM conversations WHERE id=? AND state='pending' AND reason!='自动审核中'",
                id,
              );
              if (!c) fail("内容已处理", 409);
              const links = one("SELECT replyTo,mention FROM thread_links WHERE item=?",id);
              if (kind === "allow") signature(c.user_id, signedBy(id));
              if (kind === "allow") check(c.topic + " " + c.text);
              if (
                kind === "allow" &&
                (!active(c.user_id) ||
                  (!c.parent && !c.quote && !phone(c.user_id)) ||
                  !associationsVisible(c.user_id,c.parent,c.quote,links?.replyTo,links?.mention))
              )
                fail("用户或原帖状态已变化", 409);
              run(
                "UPDATE conversations SET state=?,reason=? WHERE id=?",
                kind === "allow" ? "public" : "returned",
                reason,
                id,
              );
            } else if (kind === "dismiss" || kind === "remove") {
              const r = one(
                "UPDATE community_reports SET done=1 WHERE id=? AND done=0 RETURNING item",
                id,
              );
              if (!r) fail("举报已处理", 409);
              if (kind === "remove") {
                run(
                  "UPDATE posts SET status='archived',updated_at=CURRENT_TIMESTAMP WHERE id=(SELECT article FROM conversations WHERE id=?)",
                  r.item,
                );
                run(
                  "UPDATE conversations SET state='removed',reason=? WHERE id=?",
                  reason,
                  r.item,
                );
              }
            } else fail("未知操作");
          }
          run(
            "INSERT INTO community_audit(actor,decision,subject,reason) VALUES(?,?,?,?)",
            actor,
            kind,
            id ?? null,
            reason,
          );
        })();
      } catch (e) {
        for (const file of promoted)
          fs.rmSync(path.join(uploads, file), { force: true });
        throw e;
      }
      cleanupMedia();
      res.json({ ok: true });
    }),
  );
  return cleanupMedia;
}
