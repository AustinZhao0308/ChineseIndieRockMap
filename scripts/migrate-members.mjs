import Database from "better-sqlite3";
import assert from "node:assert/strict";
export function migrate(db) {
  return db
    .transaction(() => {
      db.exec(
        "CREATE TABLE IF NOT EXISTS platform_owners(user_id INTEGER PRIMARY KEY REFERENCES users(id))",
      );
      if (db.prepare("SELECT 1 FROM platform_owners").get())
        return "Already migrated";
      const admins = db
        .prepare(
          "SELECT id,username,display_name FROM admin_users WHERE status='active'",
        )
        .all();
      assert.equal(admins.length, 1);
      const admin = admins[0];
      assert.equal(admin.display_name, "Catbeer Admin");
      assert(
        !db
          .prepare("SELECT 1 FROM platform_roles WHERE admin_id IS NOT NULL")
          .get(),
      );
      assert(
        !db
          .prepare(
            `SELECT 1 FROM accounts a WHERE status='active' AND
      (account_type!='label' OR NOT EXISTS(SELECT 1 FROM identity_requests r
      JOIN users u ON u.id=r.user_id AND u.status='active'
      JOIN listener_affiliations f ON f.user_id=u.id AND f.kind=r.kind AND f.target=r.target
      WHERE r.kind='label' AND r.target=a.id AND r.state='approved'))`,
          )
          .get(),
        "Unassigned organization",
      );
      const id = db
        .prepare("INSERT INTO users(display_name) VALUES(?)")
        .run(admin.display_name).lastInsertRowid;
      db.prepare(
        `INSERT INTO password_credentials(user_id,username,username_normalized,password_hash,updated_at)
      SELECT ?,username,?,password_hash,CURRENT_TIMESTAMP FROM admin_users WHERE id=?`,
      ).run(id, admin.username.trim().toLocaleLowerCase("zh-CN"), admin.id);
      db.prepare("INSERT INTO platform_roles(user_id) VALUES(?)").run(id);
      db.prepare("INSERT INTO platform_owners VALUES(?)").run(id);
      assert(
        db
          .prepare(
            `SELECT 1 FROM active_platform_roles r JOIN password_credentials c USING(user_id)
      JOIN admin_users a ON a.username=c.username AND c.password_hash=a.password_hash WHERE r.user_id=?`,
          )
          .get(id),
      );
      db.exec(
        "UPDATE admin_users SET status='disabled',password_hash='!migrated' WHERE status='active'; UPDATE accounts SET password_hash='!members-only'",
      );
      return "Personal owner verified";
    })
    .immediate();
}
if (process.argv[1]?.endsWith("/migrate-members.mjs")) {
  const db = new Database(process.argv[2], { fileMustExist: true });
  console.log(migrate(db));
  db.close();
}
