import type { Express, RequestHandler } from "express";
import type Database from "better-sqlite3";
import { randomUUID, createHash } from "node:crypto";
import {
  fieldsFor,
  mapEntrySnapshot,
  validateSubmission,
  isLegacyLink,
  submissionLinks,
  type Region,
} from "../src/lib/mapSubmissions";
import { extraBandLinks, replaceExtraBandLinks } from "./releaseCatalog";
import { genres } from "../src/genres/catalog";

export function claims(
  app: Express,
  db: Database.Database,
  regions: Region[],
  login: RequestHandler,
  admin: RequestHandler[],
  requireRecent: RequestHandler,
  limit: RequestHandler,
) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS identity_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users ON DELETE CASCADE,
    kind TEXT NOT NULL,target INTEGER NOT NULL, proof TEXT NOT NULL,state TEXT NOT NULL,
    reason TEXT DEFAULT '',created TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE UNIQUE INDEX IF NOT EXISTS current_identity ON identity_requests(user_id,kind,target) WHERE state IN ('pending','approved');
  CREATE TRIGGER IF NOT EXISTS revoke_identity AFTER DELETE ON listener_affiliations BEGIN
    DELETE FROM identity_requests WHERE user_id=OLD.user_id AND kind=OLD.kind AND target=OLD.target;
  END;
  CREATE VIEW IF NOT EXISTS identity_directory AS
    SELECT id,'band' kind,coalesce(nullif(name_zh,''),name) name,city_zh city FROM bands
    UNION ALL SELECT id,'venue',coalesce(nullif(name_zh,''),name),city_zh FROM venues
    UNION ALL SELECT id,'label',display_name,'' FROM accounts WHERE status='active' AND account_type='label';
  CREATE TRIGGER IF NOT EXISTS remove_label_grants AFTER UPDATE OF status,account_type ON accounts
    WHEN NEW.status!='active' OR NEW.account_type!='label' BEGIN
      DELETE FROM listener_affiliations WHERE kind='label' AND target=OLD.id;
      DELETE FROM identity_requests WHERE kind='label' AND target=OLD.id;
    END;`);
  for (const [table, kind] of [
    ["bands", "band"],
    ["venues", "venue"],
    ["accounts", "label"],
  ])
    db.exec(`
    CREATE TRIGGER IF NOT EXISTS drop_${kind}_grants AFTER DELETE ON ${table} BEGIN
      DELETE FROM listener_affiliations WHERE kind='${kind}' AND target=OLD.id;
      DELETE FROM identity_requests WHERE kind='${kind}' AND target=OLD.id;
    END;`);
  const all = (sql: string, ...args: any[]) =>
    db.prepare(sql).all(...args) as any[];
  const one = (sql: string, ...args: any[]) =>
    db.prepare(sql).get(...args) as any;
  const run = (sql: string, ...args: any[]) => db.prepare(sql).run(...args);
  const fail = (error: string, status = 400): never => {
    throw Object.assign(new Error(error), { status });
  };
  const mutate =
    (fn: (req: any) => unknown): RequestHandler =>
    (req, res, next) => {
      try {
        res.json(db.transaction(() => fn(req)).immediate());
      } catch (e: any) {
        if (e.status) res.status(e.status).json({ error: e.message });
        else next(e);
      }
    };
  const audit = (actor: string, decision: string, id: number, detail: string) =>
    run(
      "INSERT INTO community_audit(actor,decision,subject,reason) VALUES(?,?,?,?)",
      actor,
      decision,
      id,
      detail,
    );
  const directory = () => all("SELECT * FROM identity_directory ORDER BY name");
  const requests = (
    admin = false,
  ) => `SELECT ${admin ? "r.proof," : ""}r.id,r.user_id userId,u.display_name nickname,r.kind,r.target,d.name,d.city,r.state,r.reason,r.created
    FROM identity_requests r JOIN identity_directory d ON d.kind=r.kind AND d.id=r.target JOIN users u ON u.id=r.user_id`;
  const bound = (user: number) =>
    all(
      `SELECT d.*,EXISTS(SELECT 1 FROM hidden_affiliations h WHERE (h.user_id,h.kind,h.target)=(f.user_id,f.kind,f.target)) hidden,EXISTS(SELECT 1 FROM identity_requests r WHERE r.user_id=f.user_id AND r.kind=f.kind AND r.target=f.target AND r.state='approved') managed
    FROM listener_affiliations f JOIN identity_directory d ON d.kind=f.kind AND d.id=f.target WHERE f.user_id=?`,
      user,
    );
  app.get("/api/admin/claims", ...admin, (req, res) => {
    res.json({
      pending: all(
        requests(true) +
          " WHERE r.state='pending' AND u.status='active' ORDER BY r.id",
      ),
      options: req.query.user ? directory() : [],
      bound: req.query.user ? bound(Number(req.query.user)) : [],
    });
  });
  app.get("/api/account/signatures", login, (req: any, res) => {
    res.json(
      bound(req.appUser.userId)
        .filter((i) => i.managed)
        .map(({ id, name, kind }) => ({ id, name, kind })),
    );
  });
  app.get("/api/account/claims", login, (req: any, res) => {
    const u = req.appUser.userId,
      identities = bound(u);
    const label = identities.some((d) => d.kind === "label" && d.managed);
    res.json({
      platformAdmin: !!one(
        `SELECT 1 FROM active_platform_roles WHERE user_id=?`,
        u,
      ),
      writer: !!one("SELECT 1 FROM writers WHERE user_id=?", u),
      bound: identities,
      options: directory(),
      requests: all(
        requests() +
          " WHERE r.user_id=? AND r.state!='approved' ORDER BY r.id DESC",
        u,
      ),
      regions: label ? regions : [],
      genres: identities.length ? genres.map((g) => g.name) : [],
      bands: label
        ? all(
            "SELECT id,label_account_id labelId,coalesce(nullif(name_zh,''),name) name FROM bands WHERE label_account_id IN (SELECT target FROM identity_requests WHERE user_id=? AND kind='label' AND state='approved')",
            u,
          )
        : [],
    });
  });
  app.post(
    "/api/account/claims",
    login,
    limit,
    mutate((req) => {
      const u = req.appUser.userId,
        { kind, target, proof, action, id } = req.body || {};
      if (action === "withdraw") {
        if (!Number.isSafeInteger(id)) fail("无效的申请");
        if (
          !run(
            "DELETE FROM identity_requests WHERE id=? AND user_id=? AND state!='approved'",
            id,
            u,
          ).changes
        )
          fail("申请状态已变更", 409);
        return { ok: true };
      }
      if (
        !Number.isSafeInteger(target) ||
        typeof kind !== "string" ||
        !one(
          "SELECT 1 FROM identity_directory WHERE kind=? AND id=?",
          kind,
          target,
        )
      )
        fail("请重新选择身份");
      if (action === "leave") {
        if (
          !run(
            "DELETE FROM listener_affiliations WHERE user_id=? AND kind=? AND target=?",
            u,
            kind,
            target,
          ).changes
        )
          fail("未绑定该身份", 403);
        audit("user:" + u, "leave", u, kind + ":" + target);
        return { ok: true };
      }
      if (
        action !== "apply" ||
        typeof proof !== "string" ||
        !proof.trim() ||
        proof.length > 500
      )
        fail("请填写核实说明，最多 500 个字");
      if (
        one(
          "SELECT count(*) n FROM identity_requests WHERE user_id=? AND state='pending'",
          u,
        ).n >= 5
      )
        fail("请等待现有申请处理完成");
      if (
        one(
          "SELECT 1 FROM identity_requests WHERE user_id=? AND kind=? AND target=? AND state IN ('pending','approved')",
          u,
          kind,
          target,
        )
      )
        fail("已提交或已绑定", 409);
      run(
        "DELETE FROM identity_requests WHERE user_id=? AND kind=? AND target=?",
        u,
        kind,
        target,
      );
      return {
        ok: true,
        id: run(
          "INSERT INTO identity_requests(user_id,kind,target,proof,state) VALUES(?,?,?,?,'pending')",
          u,
          kind,
          target,
          proof.trim(),
        ).lastInsertRowid,
      };
    }),
  );
  app.post(
    "/api/admin/claims",
    ...admin,
    requireRecent,
    limit,
    mutate((req) => {
      const { action, id, reason } = req.body || {};
      const review = action === "approve" || action === "reject";
      if (review && !Number.isSafeInteger(id)) fail("无效的申请");
      const row = review
        ? one(
            "SELECT user_id userId,kind,target FROM identity_requests WHERE id=? AND state='pending'",
            id,
          )
        : req.body;
      if (!row) fail("申请已处理或已撤回", 409);
      const batch = action === "bindMany";
      const entries = batch ? row.items : [row];
      if (!Array.isArray(entries) || !entries.length || entries.length > 30)
        fail("请选择 1 至 30 个身份");
      const seen = new Set<string>();
      for (const entry of entries) {
        const u = row.userId;
        const { kind, target } = entry || {};
        if (
          !Number.isSafeInteger(u) ||
          !Number.isSafeInteger(target) ||
          typeof kind !== "string" ||
          !one("SELECT 1 FROM users WHERE id=? AND status='active'", u) ||
          !one(
            "SELECT 1 FROM identity_directory WHERE kind=? AND id=?",
            kind,
            target,
          )
        )
          fail("账号或条目无效");
        const key = kind + ":" + target;
        if (seen.has(key)) fail("请勿重复选择");
        seen.add(key);
        if (action === "hide" || action === "show") {
          if (!one("SELECT 1 FROM listener_affiliations WHERE user_id=? AND kind=? AND target=?",u,kind,target))
            fail("身份已解除",409);
          run(action === "hide" ? "INSERT OR IGNORE INTO hidden_affiliations VALUES(?,?,?)" :
            "DELETE FROM hidden_affiliations WHERE user_id=? AND kind=? AND target=?",u,kind,target);
        } else if (action === "display") {
          run("INSERT OR IGNORE INTO listener_affiliations VALUES(?,?,?)",u,kind,target);
        } else if (action === "reject") {
          if (
            typeof reason !== "string" ||
            !reason.trim() ||
            reason.length > 250
          )
            fail("请填写驳回理由，最多 250 字");
          run(
            "UPDATE identity_requests SET state='rejected',reason=?,proof='' WHERE id=?",
            reason.trim(),
            id,
          );
        } else if (batch || action === "bind" || action === "approve") {
          if (
            batch &&
            one(
              "SELECT 1 FROM identity_requests WHERE user_id=? AND kind=? AND target=? AND state='approved'",
              u,
              kind,
              target,
            )
          )
            continue;
          run(
            "DELETE FROM identity_requests WHERE user_id=? AND kind=? AND target=?",
            u,
            kind,
            target,
          );
          run(
            "INSERT INTO identity_requests(user_id,kind,target,proof,state) VALUES(?,?,?,'','approved')",
            u,
            kind,
            target,
          );
          run(
            "INSERT OR IGNORE INTO listener_affiliations VALUES(?,?,?)",
            u,
            kind,
            target,
          );
        } else if (action === "unbind") {
          if (
            !run(
              "DELETE FROM listener_affiliations WHERE user_id=? AND kind=? AND target=?",
              u,
              kind,
              target,
            ).changes
          )
            fail("身份已解除", 409);
        } else fail("无效操作");
        audit(req.user.username, "identity:" + action, u, kind + ":" + target);
      }
      return { ok: true };
    }),
  );
  const authorize = (u: number, kind: string, target: number) => {
    const d = bound(u).find(
      (i) => i.kind === kind && i.id === target && i.managed,
    );
    if (!d) fail("没有该身份的管理权限", 403);
    return d;
  };
  const record = (kind: "band" | "venue", id: number) => {
    const row = one(
      "SELECT * FROM " + (kind === "band" ? "bands" : "venues") + " WHERE id=?",
      id,
    );
    if (!row) fail("条目不存在", 404);
    if (kind === "band")
      row.links = submissionLinks(row, extraBandLinks(db, id));
    return row;
  };
  const version = (row: any) =>
    createHash("sha256").update(JSON.stringify(row)).digest("hex");
  function scope(u: number, kind: string, target: number, band: number) {
    if (!Number.isSafeInteger(band) || band < 0 || (band && kind !== "label"))
      fail("无效的乐队编号");
    authorize(u, kind, target);
    if (kind === "label" && band) {
      if (
        !one(
          "SELECT 1 FROM bands WHERE id=? AND label_account_id=?",
          band,
          target,
        )
      )
        fail("只能管理旗下乐队", 403);
      return band;
    }
    return kind === "label" ? null : target;
  }
  app.get(
    "/api/account/management/:kind/:target/:band",
    login,
    mutate((req) => {
      const { kind, target, band } = req.params;
      const id = scope(req.appUser.userId, kind, +target, +band);
      if (!id) fail("请选择资料");
      const type = kind === "venue" ? "venue" : "band",
        row = record(type, id);
      return { values: mapEntrySnapshot(type, row), version: version(row) };
    }),
  );
  app.post(
    "/api/account/management",
    login,
    limit,
    mutate((req) => {
      const {
          kind,
          target,
          band = 0,
          action,
          values,
          version: stamp,
        } = req.body || {},
        u = req.appUser.userId;
      const id = scope(u, kind, target, band);
      const log = (result: number) => {
        audit("user:" + u, "manage:" + action, result, kind + ":" + target);
        return { ok: true, id: result };
      };
      if (!values || typeof values !== "object" || Array.isArray(values))
        fail("请填写资料");
      if (action === "event" && kind === "label") {
        const {
          title,
          start,
          venue,
          acts,
          description,
          ticket = "",
          image = "",
        } = values || {};
        const place = one("SELECT * FROM venues WHERE id=?", Number(venue));
        if (
          !place ||
          typeof title !== "string" ||
          !title.trim() ||
          title.length > 120 ||
          typeof description !== "string" ||
          !description.trim() ||
          description.length > 5000
        )
          fail("请核对名称、场地和介绍");
        if (
          typeof start !== "string" ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start) ||
          !Number.isFinite(Date.parse(start + "Z")) ||
          new Date(start + "Z").toISOString().slice(0, 16) !== start
        )
          fail("请填写有效的北京时间");
        for (const url of [ticket, image])
          if (
            typeof url !== "string" ||
            url.length > 2048 ||
            (url &&
              (!URL.canParse(url) ||
                new URL(url).protocol !== "https:" ||
                new URL(url).username ||
                new URL(url).password))
          )
            fail("请使用 HTTPS 链接");
        if (!Array.isArray(acts) || !acts.length || acts.length > 60)
          fail("请选择参演乐队");
        const bandIds = [
          ...new Set(
            acts.map(
              (n) =>
                one("SELECT band_id FROM bands WHERE id=?", Number(n))?.band_id,
            ),
          ),
        ];
        if (bandIds.includes(undefined)) fail("乐队不存在");
        const organizer = authorize(u, kind, target).name;
        const stops = [
          {
            id: randomUUID(),
            label: "演出现场",
            start_at: start,
            venue_id: place.venue_id,
            guestBandIds: [],
            tickets: ticket ? [{ label: "购票", url: ticket }] : [],
          },
        ];
        return log(
          Number(
            run(
              `INSERT INTO featured_events(slug,title,date_str,location,address,description,image_url,ticket_url,is_active,lineup,organizer,status,stops,label_account_id)
        VALUES(?,?,?,?,?,?,?,?,0,?,?,'on_sale',?,?)`,
              randomUUID(),
              title.trim(),
              start.replace("T", " "),
              place.city_zh + " " + (place.name_zh || place.name),
              place.address,
              description,
              image,
              ticket,
              JSON.stringify([{ day: start.slice(0, 10), bandIds }]),
              organizer,
              JSON.stringify(stops),
              target,
            ).lastInsertRowid,
          ),
        );
      }
      if (
        (action !== "edit" || !id) &&
        (action !== "create" || kind !== "label" || id)
      )
        fail("无权执行该操作", 403);
      const type = kind === "venue" ? "venue" : "band",
        table = type === "band" ? "bands" : "venues";
      const old = id ? record(type, id) : null;
      if (old && version(old) !== stamp) fail("资料已变动，请重新打开", 409);
      let data;
      try {
        data = validateSubmission(
          type,
          { ...(old ? mapEntrySnapshot(type, old) : {}), ...values },
          regions,
          old,
        );
      } catch (e: any) {
        return fail(e.message);
      }
      const keys = [
        "province_id",
        "province_zh",
        "city_id",
        "city_zh",
        ...fieldsFor(type).map((f) => f.key),
      ];
      if (old && !data.image_url) keys.splice(keys.indexOf("image_url"), 1);
      const params = keys.map((k) =>
        k === "capacity" ? Number(data.capacity) || null : (data[k] ?? ""),
      );
      const key =
        id ||
        Number(
          run(
            "INSERT INTO bands(band_id,label_account_id," +
              keys.join(",") +
              ") VALUES(?,?," +
              keys.map(() => "?").join(",") +
              ")",
            randomUUID(),
            target,
            ...params,
          ).lastInsertRowid,
        );
      if (id)
        run(
          "UPDATE " +
            table +
            " SET " +
            keys.map((k) => k + "=?").join(",") +
            " WHERE id=?",
          ...params,
          id,
        );
      if (type === "band" && data.links && values?.links !== undefined)
        replaceExtraBandLinks(
          db,
          key,
          data.links.filter((l) => !isLegacyLink(l)),
        );
      return log(key);
    }),
  );
}
