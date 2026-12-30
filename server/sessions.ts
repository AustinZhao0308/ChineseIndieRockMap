import jwt from "jsonwebtoken";
import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

const day = 86400000;
type Claims = jwt.JwtPayload & { role: string };
function principal(p: Claims) {
  if (p.role === "admin" && p.delegated) return "delegated:" + p.accessId;
  if (p.role === "admin") return "admin:" + p.username;
  if (p.role === "user") return "user:" + p.userId;
  return "account:" + p.accountId;
}
export function createSessions(db: Database.Database, now = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS login_sessions(
 id INTEGER PRIMARY KEY AUTOINCREMENT,sid TEXT UNIQUE NOT NULL,principal TEXT NOT NULL,client TEXT NOT NULL,
 created INTEGER NOT NULL, seen INTEGER NOT NULL,idle INTEGER NOT NULL,expires INTEGER NOT NULL,confirmed INTEGER NOT NULL,revoked INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS login_cutoffs(principal TEXT PRIMARY KEY, until_ms INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS sessions_owner ON login_sessions(principal);
 CREATE TABLE IF NOT EXISTS user_activity(principal TEXT PRIMARY KEY,seen INTEGER NOT NULL);
 INSERT INTO user_activity SELECT principal,max(seen) FROM login_sessions
 WHERE principal LIKE 'user:%' GROUP BY principal
 ON CONFLICT(principal) DO UPDATE SET seen=max(seen,excluded.seen);`);
  // Activity outlives the disposable authentication sessions. Only track
  // actual user activity, never moves to revoked/expired sessions.
  for (const event of ["INSERT", "UPDATE OF seen"]) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS activity_${event.split(" ")[0]} AFTER ${event} ON login_sessions
      WHEN NEW.principal LIKE 'user:%' AND NEW.revoked=0 BEGIN
        INSERT INTO user_activity VALUES(NEW.principal,NEW.seen)
        ON CONFLICT(principal) DO UPDATE SET seen=max(seen,excluded.seen);
      END;`);
  }
  const add = db.prepare(
    "INSERT OR IGNORE INTO login_sessions(sid,principal,client,created,seen,idle,expires,confirmed) VALUES(?,?,?,?,?,?,?,?)",
  );
  const find = db.prepare(
    "SELECT seen,idle,expires FROM login_sessions WHERE sid=? AND principal=? AND revoked=0",
  );
  const touch = db.prepare(
    "UPDATE login_sessions SET seen=? WHERE sid=? AND revoked=0",
  );
  function issue(p: Claims, key: string, ios = false) {
    const [idle, max] =
      p.role === "admin"
        ? [7, 30]
        : p.role === "user"
          ? ios
            ? [90, 365]
            : [30, 180]
          : [14, 90];
    const sid = randomUUID(),
      t = now(),
      expires = t + max * day;
    const token = jwt.sign(
      { ...p, sid, iat: Math.floor(t / 1000), exp: Math.floor(expires / 1000) },
      key,
    );
    db.prepare(
      "DELETE FROM login_sessions WHERE expires<=? OR (client!='legacy' AND (revoked=1 OR seen+idle<=?))",
    ).run(t, t);
    add.run(
      sid,
      principal(p),
      ios ? "iOS" : "Web",
      t,
      t,
      idle * day,
      expires,
      t,
    );
    return token;
  }
  // Call only after verifying the signature. Legacy tokens retain their original expiry.
  function valid(p: Claims, token: string) {
    const t = now();
    if (!p.sid) {
      const created = (p.iat || 0) * 1000,
        expires = p.exp ? p.exp * 1000 : created + day;
      if (expires <= t) return false;
      p.sid = createHash("sha256").update(token).digest("hex");
      if (
        db
          .prepare(
            "SELECT 1 FROM login_cutoffs WHERE principal=? AND until_ms>=?",
          )
          .get(principal(p), created) &&
        !find.get(p.sid, principal(p))
      )
        return false;
      add.run(
        p.sid,
        principal(p),
        "legacy",
        created,
        t,
        expires - created,
        expires,
        created,
      );
    }
    const row = find.get(p.sid, principal(p)) as
      | { seen: number; idle: number; expires: number }
      | undefined;
    if (!row || row.expires <= t || row.seen + row.idle <= t) return false;
    if (t - row.seen >= 60000) touch.run(t, p.sid);
    return true;
  }
  const revokeAll = db.transaction((owner: string, except = "") => {
    db.prepare(
      "INSERT OR REPLACE INTO login_cutoffs(principal,until_ms) VALUES(?,?)",
    ).run(owner, now());
    db.prepare(
      "UPDATE login_sessions SET revoked=1 WHERE principal=? AND sid<>?",
    ).run(owner, except);
  });
  return {
    principal,
    issue,
    valid,
    recent: (sid: string) =>
      !!db
        .prepare(
          "SELECT 1 FROM login_sessions WHERE sid=? AND revoked=0 AND confirmed>?",
        )
        .get(sid, now() - 600000),
    confirm: (sid: string) =>
      db
        .prepare(
          "UPDATE login_sessions SET confirmed=? WHERE sid=? AND revoked=0",
        )
        .run(now(), sid),
    revoke: (sid: string) =>
      db.prepare("UPDATE login_sessions SET revoked=1 WHERE sid=?").run(sid),
    revokeAll,
    others: (p: Claims) => revokeAll(principal(p), p.sid),
  };
}
