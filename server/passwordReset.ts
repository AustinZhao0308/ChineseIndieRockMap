import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Express, RequestHandler } from "express";
import type Database from "better-sqlite3";
import type { createSessions } from "./sessions";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export function passwordReset(
  app: Express,
  db: Database.Database,
  sessions: ReturnType<typeof createSessions>,
  admin: RequestHandler[],
  limit: RequestHandler,
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS password_resets(
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      digest TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL, issuer TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS cancel_reset_change AFTER UPDATE OF password_hash ON password_credentials BEGIN
      DELETE FROM password_resets WHERE user_id=NEW.user_id;
    END;
    CREATE TRIGGER IF NOT EXISTS cancel_reset_delete AFTER DELETE ON password_credentials BEGIN
      DELETE FROM password_resets WHERE user_id=OLD.user_id;
    END;
    CREATE TRIGGER IF NOT EXISTS cancel_reset_promotion AFTER INSERT ON platform_roles BEGIN
      DELETE FROM password_resets WHERE user_id=NEW.user_id;
    END;
  `);
  const eligible = `SELECT c.user_id FROM password_credentials c JOIN users u ON u.id=c.user_id
    WHERE u.status='active' AND NOT EXISTS(SELECT 1 FROM platform_roles WHERE user_id=u.id)`;
  const find = db.prepare(
    `SELECT user_id FROM password_resets WHERE digest=? AND expires>? AND user_id IN (${eligible})`,
  );
  const audit = db.prepare(
    "INSERT INTO community_audit(actor,decision,subject,reason) VALUES(?,?,?,'')",
  );
  app.post("/api/admin/password-reset", ...admin, (req: any, res) => {
    const { userId, action } = req.body || {};
    if (req.claims.delegated)
      return res.status(403).json({ error: "仅原平台管理员可协助重置" });
    if (!Number.isSafeInteger(userId) || !["issue", "cancel"].includes(action))
      return res.status(400).json({ error: "请求无效" });
    if (!db.prepare(eligible + " AND u.id=?").get(userId))
      return res
        .status(403)
        .json({ error: "无法重置管理员或未设置密码的账号" });
    const actor = "admin:" + req.claims.username;
    const code = randomBytes(32).toString("base64url"),
      expires = Date.now() + 15 * 60000;
    db.transaction(() => {
      db.prepare(
        "DELETE FROM password_resets WHERE user_id=? OR expires<=?",
      ).run(userId, Date.now());
      if (action === "issue")
        db.prepare("INSERT INTO password_resets VALUES(?,?,?,?)").run(
          userId,
          digest(code),
          expires,
          actor,
        );
      audit.run(actor, "password-reset:" + action, userId);
    })();
    res
      .set("Cache-Control", "no-store")
      .json(action === "issue" ? { code, expires } : { ok: true });
  });
  app.post("/api/auth/password/reset", limit, async (req, res, next) => {
    try {
      const { code, password } = req.body || {};
      const invalid = () =>
        res.status(400).json({ error: "重置链接已失效，请联系管理员重新获取" });
      if (typeof code !== "string" || !/^[\w-]{43}$/.test(code))
        return invalid();
      const key = digest(code);
      if (!find.get(key, Date.now())) return invalid();
      if (
        typeof password !== "string" ||
        password.trim().length < 8 ||
        Buffer.byteLength(password) > 72
      )
        return res
          .status(400)
          .json({ error: "密码至少 8 个字符，最多 72 字节" });
      const hash = await bcrypt.hash(password, 12);
      const ok = db
        .transaction(() => {
          const target = find.get(key, Date.now()) as
            | { user_id: number }
            | undefined;
          if (!target) return false;
          const id = target.user_id;
          db.prepare(
            "UPDATE password_credentials SET password_hash=?,updated_at=CURRENT_TIMESTAMP WHERE user_id=?",
          ).run(hash, id);
          sessions.revokeAll("user:" + id);
          audit.run("user:" + id, "password-reset:complete", id);
          return true;
        })
        .immediate();
      if (!ok) return invalid();
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });
}
