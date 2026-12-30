import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

// Browser-only drafts have no server-side reference. Never expire an active
// author's files automatically. Start a grace period only after account deletion.
export function studioMedia(db: Database.Database, root: string, uploads: string) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS studio_retired(name TEXT PRIMARY KEY, since TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TRIGGER IF NOT EXISTS retire_studio AFTER UPDATE OF status ON users WHEN NEW.status='deleted' BEGIN
      INSERT OR IGNORE INTO studio_retired(name) SELECT name FROM manuscript_images WHERE user_id=NEW.id;
    END;
    INSERT OR IGNORE INTO studio_retired(name)
      SELECT name FROM manuscript_images m JOIN users u ON u.id=m.user_id WHERE u.status='deleted';
  `);
  const referenced = db.prepare(`SELECT 1 FROM manuscripts WHERE instr(payload,?)
    UNION ALL SELECT 1 FROM posts WHERE instr(body,?) OR instr(cover_image_url,?) LIMIT 1`);
  const candidates = db.prepare(`SELECT m.name, u.status='deleted' AND r.since<=datetime('now','-30 days') eligible
    FROM manuscript_images m JOIN users u ON u.id=m.user_id LEFT JOIN studio_retired r USING(name)`);
  const remove = db.prepare("DELETE FROM manuscript_images WHERE name=?");
  const forget = db.prepare("DELETE FROM studio_retired WHERE name=?");
  return (apply = false) => {
    let reclaimable = 0, protectedDrafts = 0, bytes = 0, removed = 0;
    for (const {name,eligible} of candidates.all() as {name:string;eligible:number}[]) {
      if (!/^studio-[a-f\d-]+\.(jpg|jpeg|webp|png)$/i.test(name)) continue;
      if (apply && (!eligible || removed >= 25)) continue;
      if (fs.existsSync(path.join(uploads,name)) || referenced.get(name,name,name)) continue;
      if (!eligible) { protectedDrafts++; continue; }
      const file = path.join(root,name);
      const stat = fs.lstatSync(file,{throwIfNoEntry:false});
      if (stat && !stat.isFile()) continue;
      reclaimable++;
      bytes += stat?.size ?? 0;
      if (apply) {
        fs.rmSync(file,{force:true});
        remove.run(name);
        forget.run(name);
        removed++;
      }
    }
    return {reclaimable, protectedDrafts, bytes, removed};
  };
}
