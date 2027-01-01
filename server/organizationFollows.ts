import type Database from 'better-sqlite3';

// One source of truth for the map, event line-ups, the social feed and legacy
// clients. Keep the old table untouched for rollback. Adding created_at and
// copying the legacy rows in ONE transaction means an unfollow stays deleted
// after a restart, even when both old relationships existed.
export function initializeOrganizationFollows(db: Database.Database) {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS org_follows(
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, target INTEGER NOT NULL,
        PRIMARY KEY(user_id,kind,target)
      );
      CREATE INDEX IF NOT EXISTS org_fans ON org_follows(kind,target);
      CREATE TRIGGER IF NOT EXISTS remove_band_follow AFTER DELETE ON bands BEGIN
        DELETE FROM org_follows WHERE kind='band' AND target=OLD.id;
      END;
    `);
    // Liking a band in the old map was not consent to listing it publicly.
    // On conflict, keep the visibility of the existing, explicit follow.
    if (!db.prepare("SELECT 1 FROM pragma_table_info('org_follows') WHERE name='legacy_like'").get())
      db.exec("ALTER TABLE org_follows ADD COLUMN legacy_like INTEGER NOT NULL DEFAULT 0");
    if (db.prepare("SELECT 1 FROM pragma_table_info('org_follows') WHERE name='created_at'").get()) return;
    db.exec("ALTER TABLE org_follows ADD COLUMN created_at TEXT");
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='band_cheers'").get()) {
      db.exec(`
        INSERT INTO org_follows(user_id,kind,target,created_at,legacy_like)
        SELECT c.user_id,'band',c.band_id,c.created_at,1 FROM band_cheers c
        JOIN bands b ON b.id=c.band_id JOIN users u ON u.id=c.user_id
        WHERE u.status!='deleted'
        ON CONFLICT(user_id,kind,target) DO UPDATE SET created_at=excluded.created_at;
      `);
    }
  }).immediate();
}

// Public totals have exactly the same visibility rule as the organization header.
export const bandFans = `(SELECT COUNT(*) FROM org_follows f
  JOIN users u ON u.id=f.user_id AND u.status='active'
  WHERE f.kind='band' AND f.target=bands.id)`;
export const viewerFollowsBand = `EXISTS(SELECT 1 FROM org_follows f
  WHERE f.kind='band' AND f.target=bands.id AND f.user_id=?)`;

export function setOrganizationFollow(db: Database.Database, user: number, kind: string, id: number, following: boolean, legacyLike = false) {
  return db.transaction(() => {
    if (following) {
      db.prepare("INSERT OR IGNORE INTO org_follows(user_id,kind,target,created_at,legacy_like) VALUES(?,?,?,CURRENT_TIMESTAMP,?)")
        .run(user,kind,id,Number(legacyLike));
    } else {
      db.prepare("DELETE FROM org_follows WHERE user_id=? AND kind=? AND target=?").run(user,kind,id);
    }
    const fans = db.prepare(`SELECT COUNT(*) FROM org_follows f
      JOIN users u ON u.id=f.user_id AND u.status='active'
      WHERE f.kind=? AND f.target=?`).pluck().get(kind,id) as number;
    return { ok: true, following, fans };
  })();
}
