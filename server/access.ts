import type Database from "better-sqlite3";
import type { Express, RequestHandler } from "express";
import bcrypt from "bcryptjs";
import type { createSessions } from "./sessions";

// Personal sessions never double as staff credentials.
export function accountAccess(
  db: Database.Database,
  sessions: ReturnType<typeof createSessions>,
  secret: string,
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_owners(user_id INTEGER PRIMARY KEY REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS platform_roles(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      admin_id INTEGER UNIQUE REFERENCES admin_users(id) ON DELETE RESTRICT
    );
    CREATE VIEW IF NOT EXISTS active_platform_roles AS
      SELECT r.id,r.user_id,r.admin_id FROM platform_roles r
      JOIN users u ON u.id=r.user_id AND u.status='active'
      LEFT JOIN admin_users a ON a.id=r.admin_id
      WHERE a.status='active' OR (r.admin_id IS NULL AND EXISTS(
        SELECT 1 FROM password_credentials WHERE user_id=r.user_id));
    CREATE TRIGGER IF NOT EXISTS drop_platform_role AFTER UPDATE OF status ON users
      WHEN NEW.status!='active' BEGIN DELETE FROM platform_roles WHERE user_id=OLD.id; END;
  `);
  const owner = (id: number) =>
    !!db.prepare("SELECT 1 FROM platform_owners WHERE user_id=?").get(id);
  const unified = () => !!db.prepare("SELECT 1 FROM platform_owners").get();
  const find =
    db.prepare(`SELECT r.id,r.user_id,r.admin_id,a.username,u.display_name,
    CASE WHEN r.admin_id IS NULL THEN c.password_hash ELSE a.password_hash END hash
    FROM active_platform_roles r JOIN users u ON u.id=r.user_id
    LEFT JOIN admin_users a ON a.id=r.admin_id AND a.status='active'
    LEFT JOIN password_credentials c ON c.user_id=u.id
    WHERE r.user_id=?`);
  const role = (id: number) =>
    find.get(id) as
      | {
          id: number;
          user_id: number;
          admin_id: number | null;
          username: string | null;
          display_name: string;
          hash: string;
        }
      | undefined;
  const parent = db.prepare(
    "SELECT 1 FROM login_sessions WHERE sid=? AND principal=? AND revoked=0 AND expires>? AND seen+idle>?",
  );
  const valid = (p: any) => {
    if (p.accessId === undefined) return false;
    const r = role(p.memberId),
      now = Date.now();
    return (
      r?.id === p.accessId &&
      !!parent.get(p.parentSid, "user:" + p.memberId, now, now)
    );
  };
  const audit = (actor: string, decision: string, id: number) =>
    db
      .prepare(
        "INSERT INTO community_audit(actor,decision,subject,reason) VALUES(?,?,?,'')",
      )
      .run(actor, decision, id);
  function register(
    app: Express,
    login: RequestHandler,
    admin: RequestHandler[],
    limit: RequestHandler,
  ) {
    app.post(
      "/api/account/platform",
      login,
      limit,
      async (req: any, res, next) => {
        try {
          const { action, username, password } = req.body || {},
            u = req.appUser.userId;
          if (
            typeof password !== "string" ||
            !password ||
            !["link", "enter"].includes(action)
          )
            return res.sendStatus(400);
          if (action === "link" && unified()) return res.sendStatus(403);
          const original =
            action === "link" && typeof username === "string"
              ? (db
                  .prepare(
                    "SELECT id,password_hash hash FROM admin_users WHERE username=? AND status='active'",
                  )
                  .get(username.trim()) as any)
              : undefined;
          const previous = action === "enter" ? role(u) : undefined;
          const hash = original?.hash || previous?.hash;
          if (!hash || !(await bcrypt.compare(password, hash)))
            return res
              .status(403)
              .json({ error: "身份验证失败，请检查账号和密码" });
          if (
            !sessions.valid(req.appUser, req.headers.authorization.slice(7)) ||
            !db
              .prepare("SELECT 1 FROM users WHERE id=? AND status='active'")
              .get(u)
          )
            return res.sendStatus(401);
          if (original) {
            const linked = db
              .transaction(() => {
                if (
                  !db
                    .prepare(
                      `INSERT OR IGNORE INTO platform_roles(user_id,admin_id)
              SELECT ?,id FROM admin_users WHERE id=? AND status='active' AND password_hash=?`,
                    )
                    .run(u, original.id, hash).changes
                )
                  return false;
                audit("user:" + u, "link-admin", u);
                return true;
              })
              .immediate();
            if (!linked)
              return res
                .status(409)
                .json({ error: "账号已关联或已发生变化，请检查绑定状态" });
            return res.json({ ok: true });
          }
          const r = role(u);
          if (!r || r.id !== previous?.id || r.hash !== hash)
            return res.sendStatus(403);
          const token = sessions.issue(
            {
              role: "admin",
              delegated: !r.admin_id && !owner(u),
              memberId: u,
              parentSid: req.appUser.sid,
              accessId: r.id,
              username: r.username || "member/" + r.id,
              displayName: r.display_name,
            },
            secret,
          );
          res.set("Cache-Control", "no-store").json({ token });
        } catch (e) {
          next(e);
        }
      },
    );
    app.post("/api/admin/platform", ...admin, (req: any, res) => {
      const actor = req.claims,
        { userId, action } = req.body || {};
      if (
        !Number.isSafeInteger(userId) ||
        !["grant", "revoke"].includes(action)
      )
        return res.sendStatus(400);
      if (owner(userId))
        return res.status(403).json({ error: "不能撤销主管理员权限" });
      if (
        actor.accessId &&
        !role(actor.memberId)?.admin_id &&
        !owner(actor.memberId)
      )
        return res.status(403).json({ error: "仅原平台管理员可分配管理权限" });
      const ok = db
        .transaction(() => {
          const result =
            action === "grant"
              ? db
                  .prepare(
                    `INSERT OR IGNORE INTO platform_roles(user_id)
             SELECT u.id FROM users u JOIN password_credentials c ON c.user_id=u.id
             WHERE u.id=? AND u.status='active'`,
                  )
                  .run(userId)
              : db
                  .prepare(
                    "DELETE FROM platform_roles WHERE user_id=? AND (admin_id IS NULL OR admin_id=(SELECT id FROM admin_users WHERE username=?))",
                  )
                  .run(userId, actor.username);
          if (result.changes)
            audit("admin:" + actor.username, action + "-admin", userId);
          return !!result.changes;
        })
        .immediate();
      if (!ok)
        return res
          .status(409)
          .json({ error: "权限已变更、账号未设置密码或不允许此操作" });
      res.json({ ok: true });
    });
  }
  return { register, valid, role, owner, unified };
}
