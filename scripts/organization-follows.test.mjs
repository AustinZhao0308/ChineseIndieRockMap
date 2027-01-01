import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { initializeOrganizationFollows, setOrganizationFollow, bandFans, viewerFollowsBand } from "../server/organizationFollows.ts";

test("one-time follow migration deduplicates bands, preserves other identities and cannot resurrect a removed follow", t => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,status);
    CREATE TABLE bands(id INTEGER PRIMARY KEY);
    CREATE TABLE org_follows(user_id INTEGER,kind TEXT,target INTEGER,PRIMARY KEY(user_id,kind,target));
    CREATE TABLE band_cheers(user_id,band_id,created_at);
    INSERT INTO users VALUES (1,'active'),(2,'active'),(3,'suspended'),(4,'deleted');
    INSERT INTO bands VALUES (1),(2),(3);
    INSERT INTO org_follows VALUES (1,'label',2),(1,'venue',2),(1,'band',2),(1,'band',3);
    INSERT INTO band_cheers VALUES (1,1,'2026-01-02'),(1,2,'2026-01-01'),(2,2,'2026-02-01'),
      (3,2,'2026-01-03'),(4,1,'2026-03-01'),(9,1,'2026-03-04'),(1,99,'2026-03-05');
  `);
  initializeOrganizationFollows(db);
  const rows = () => db.prepare("SELECT target FROM org_follows WHERE user_id=1 AND kind='band' ORDER BY created_at DESC").pluck().all();
  const band = () => db.prepare(`SELECT ${bandFans} fans, ${viewerFollowsBand} following FROM bands WHERE id=2`).get(1);
  assert.deepEqual(db.prepare("SELECT legacy_like FROM org_follows WHERE user_id=1 AND kind='band' ORDER BY target").pluck().all(), [1,0,0]);
  assert.deepEqual(rows(), [1,2,3]);
  assert.deepEqual(band(), { fans:2, following:1 });
  assert.equal(db.prepare("SELECT count(*) FROM org_follows WHERE user_id=4 OR user_id=9").pluck().get(), 0);
  assert.equal(setOrganizationFollow(db,1,"band",2,true).fans, 2);
  assert.deepEqual(rows(), [1,2,3]);
  setOrganizationFollow(db,1,"band",2,false);
  initializeOrganizationFollows(db);
  assert.deepEqual(rows(), [1,3]);
  assert.deepEqual(band(), { fans:1, following:0 });
  setOrganizationFollow(db,1,"band",2,true);
  assert.deepEqual(rows(), [2,1,3]);
  db.exec("DELETE FROM bands WHERE id=2");
  assert.deepEqual(db.prepare("SELECT kind FROM org_follows WHERE target=2 ORDER BY kind").pluck().all(), ["label","venue"]);
});
