import type { Express, RequestHandler, Request } from "express";
import type Database from "better-sqlite3";
import { CapStore, CapError, address, orderQuery, check, numberIn, field, picture, iso } from "./capStore";
import { changeOrder, saveProduct, settle, manageUser, stats } from "./capAdmin";

type Guards = {
  login: RequestHandler;
  optional: RequestHandler;
  admin: RequestHandler[];
  limit: RequestHandler;
  recent: RequestHandler;
};
type Call = Request & {
  appUser?: { userId: number };
  user?: { username: string; memberId?: number };
  claims?: { memberId?: number };
};
const uid = (req: Call) => req.appUser!.userId;
const actor = (req: Call) => "admin:" + (req.claims?.memberId ?? req.user?.username ?? "platform");
const before = (req: Call) => (req.query.before ? numberIn(Number(req.query.before)) : Number.MAX_SAFE_INTEGER);
const page = <T>(rows: T[]) => ({ items: rows.slice(0, 50), more: rows.length > 50 });
const jsonBody = (r: Call) => r.body ?? {};

export function caps(app: Express, db: Database.Database, g: Guards) {
  const s = new CapStore(db);
  // Keep fulfilment, stock, receipt and ledger records atomic across processes.
  const refresh = db.transaction(() => settle(s));
  refresh.immediate();
  const api = (work: (r: Call) => unknown, write = false): RequestHandler => {
    const guarded = db.transaction(work);
    return (req, res, next) => {
      try {
        res.set("Cache-Control", "private, no-store");
        if (s.row("SELECT 1 FROM cap_changed LIMIT 1")) refresh.immediate();
        res.json(write ? guarded.immediate(req) : guarded.deferred(req));
      } catch (err) {
        if (err instanceof CapError) return res.status(err.status).json({ error: err.message });
        next(err);
      }
    };
  };
  const read = (path: string, work: (r: Call) => unknown) => app.get("/api/caps" + path, g.login, api(work));
  const post = (path: string, work: (r: Call) => unknown) =>
    app.post("/api/caps" + path, g.login, g.limit, api(work, true));

  app.get(
    "/api/caps/collection/:id",
    g.optional,
    api((r) => {
      const id = numberIn(+r.params.id),
        me = r.appUser?.userId ?? 0;
      check(
        s.row(
          `SELECT 1 FROM users WHERE id=? AND status='active' AND NOT EXISTS(SELECT 1 FROM community_actions WHERE kind='block'
      AND ((user_id=? AND target=?) OR (user_id=? AND target=?)))`,
          id,
          id,
          me,
          me,
          id,
        ),
        "用户不可见",
        404,
      );
      return { badges: s.badges(id) };
    }),
  );
  const addresses = (id: number) => ({
    // Older clients select items[0] after creating an address, so keep newest-first ordering.
    items: s.rows("SELECT id,name,phone,address,version,is_default FROM cap_addresses WHERE user_id=? ORDER BY id DESC", id)
      .map(({ is_default, ...entry }) => ({ ...entry, isDefault: !!is_default })),
  });
  read("/addresses", r => addresses(uid(r)));
  post("/addresses", r => {
    const owner = uid(r);
    const body = jsonBody(r);
    const { action } = body;
    check(["create", "update", "delete", "default"].includes(action), "未知地址操作");
    const id = action === "create" ? 0 : numberIn(body.id);
    if (id) {
      check(s.row("SELECT 1 FROM cap_addresses WHERE user_id=? AND id=? AND version=?", owner, id, numberIn(body.version)),
        "地址已变更，请重新打开地址簿", 409);
    }
    if (action === "default") {
      s.run("UPDATE cap_addresses SET is_default=0,version=version+1 WHERE user_id=? AND is_default=1 AND id<>?", owner, id);
      s.run("UPDATE cap_addresses SET is_default=1,version=version+1 WHERE user_id=? AND id=? AND is_default=0", owner, id);
    } else if (action === "delete") {
      s.run("DELETE FROM cap_addresses WHERE user_id=? AND id=?", owner, id);
      s.run(`UPDATE cap_addresses SET is_default=1,version=version+1
        WHERE id=(SELECT max(id) FROM cap_addresses WHERE user_id=?)
        AND NOT EXISTS (SELECT 1 FROM cap_addresses WHERE user_id=? AND is_default=1)`, owner, owner);
    } else {
      const entry = address(body, "");
      const fields = [entry.name, entry.phone, entry.address];
      check(!s.row("SELECT 1 FROM cap_addresses WHERE name=? AND phone=? AND address=? AND user_id=? AND id<>?", ...fields, owner, id),
        "该地址已经保存", 409);
      if (id) {
        s.run("UPDATE cap_addresses SET name=?,phone=?,address=?,version=version+1 WHERE user_id=? AND id=?", ...fields, owner, id);
      } else {
        const { count } = s.row("SELECT count(*) AS count FROM cap_addresses WHERE user_id=?", owner);
        check(count < 5, "最多保存 5 个收货地址", 409);
        s.run("INSERT INTO cap_addresses(name,phone,address,user_id,is_default) VALUES(?,?,?,?,?)", ...fields, owner, count === 0 ? 1 : 0);
      }
    }
    return addresses(owner);
  });
  read("/summary", (r) => s.summary(uid(r)));
  read("", (r) => ({
    ...s.summary(uid(r)),
    products: s.products(uid(r), "p.active=1"),
    badges: s.badges(uid(r)),
    alerts: s
      .rows(
        "SELECT id,product_id productId,text,created_at createdAt,seen FROM cap_alerts WHERE user_id=? ORDER BY id DESC LIMIT 50",
        uid(r),
      )
      .map((a) => ({ ...a, seen: !!a.seen })),
  }));
  read("/ledger", (r) => page(s.ledger(uid(r), before(r), 51)));
  read("/orders", (r) =>
    page(
      s
        .rows(orderQuery + " WHERE o.user_id=? AND o.id<? ORDER BY o.id DESC LIMIT 51", uid(r), before(r))
        .map((row) => s.order(row)),
    ),
  );
  post("/checkin", (r) => s.checkin(uid(r)));
  post("/preferences", (r) => {
    const { reminders, seen } = jsonBody(r);
    check(
      (reminders === undefined || typeof reminders === "boolean") && (seen === undefined || seen === true),
      "请检查提醒设置",
    );
    if (reminders !== undefined) {
      s.ensure(uid(r));
      s.run("UPDATE cap_accounts SET reminders=? WHERE user_id=?", reminders ? 1 : 0, uid(r));
    }
    if (seen || reminders === false) s.run("UPDATE cap_alerts SET seen=1 WHERE user_id=?", uid(r));
    return s.summary(uid(r));
  });
  post("/redeem", (r) => {
    const browser = !!r.get("Origin") && r.get("X-Catbeer-Client") !== "ios";
    return { order: s.redeem(uid(r), jsonBody(r), browser), summary: s.summary(uid(r)) };
  });
  // A stale checkout must not look like a network failure or touch any order.
  app.post("/api/caps/orders/:id/cancel", g.login, g.limit, (_req, res) => {
    res.set("Cache-Control", "private, no-store").status(410).json({ error: "兑换成功后不支持退款" });
  });

  const base = "/api/admin/caps";
  const adminGet = (path: string, work: (r: Call) => unknown) => app.get(base + path, ...g.admin, api(work));
  const adminPost = (path: string, work: (r: Call) => unknown) =>
    app.post(base + path, ...g.admin, g.limit, g.recent, api(work, true));
  adminGet("/users", (r) => {
    const q = String(r.query.q ?? "")
      .trim()
      .slice(0, 100);
    return page(
      s.users(
        "u.id<? AND (instr(lower(u.display_name),lower(?))>0 OR cast(u.id as text)=?) ORDER BY u.id DESC LIMIT 51",
        before(r),
        q,
        q,
      ),
    );
  });
  adminGet("/users/:id", (r) => {
    const id = numberIn(+r.params.id);
    return { user: s.member(id), entries: s.ledger(id, Number.MAX_SAFE_INTEGER, 100), badges: s.badges(id) };
  });
  adminPost("/users/:id", (r) => {
    manageUser(s, numberIn(+r.params.id), jsonBody(r), actor(r));
    return { ok: true };
  });
  adminPost("/badges", (r) => {
    const b = jsonBody(r);
    const result = s.run(
      "INSERT OR IGNORE INTO cap_badges(name,image,description) VALUES(?,?,?)",
      field(b.name, "名称", 80),
      picture(b.image, true),
      field(b.description, "简介", 1000, 0),
    );
    check(result.changes, "该名称已使用", 409);
    s.audit(actor(r), "badge-created", Number(result.lastInsertRowid));
    return { ok: true };
  });
  adminPost("/rules", (r) => {
    const { daily, bonus, attendance } = jsonBody(r);
    s.run(
      "UPDATE cap_rules SET daily=?,bonus=?,attendance=?",
      numberIn(daily, 1, 50),
      numberIn(bonus, 0, 100),
      numberIn(attendance, 0, 100),
    );
    s.audit(actor(r), "rules", 1, JSON.stringify(s.rules()));
    return { ok: true };
  });

  for (const staff of [false, true]) {
    const root = staff ? "/api/account/caps/label/:labelId" : base;
    const auth = staff ? [g.login] : g.admin;
    const scope = (r: Call) => {
      if (!staff) return null;
      const label = numberIn(+r.params.labelId);
      check(
        s.row("SELECT 1 FROM community_managers WHERE user_id=? AND kind='label' AND target=?", uid(r), label),
        "无厂牌管理权限",
        403,
      );
      return label;
    };
    const operator = (r: Call) => (staff ? "user:" + uid(r) : actor(r));
    app.get(
      root,
      ...auth,
      api((r) => {
        const label = scope(r),
          ids = label ? [label] : [];
        const shows = [...s.shows(label ? "label_account_id=?" : "1", ...ids).values()]
          .filter((x) => x.status !== "cancelled")
          .map((x) => x.show);
        return {
          products: s.products(null, label ? "p.kind='ticket' AND p.label_id=?" : "1", ...ids),
          shows,
          labels: s.rows(
            "SELECT id,display_name name FROM accounts WHERE account_type='label' AND status='active'" +
              (label ? " AND id=?" : ""),
            ...ids,
          ),
          rules: s.rules(),
          stats: staff ? null : stats(s),
          badges: staff ? [] : s.badges(),
        };
      }),
    );
    app.post(
      root + "/products",
      ...auth,
      g.limit,
      api((r) => {
        saveProduct(s, jsonBody(r), operator(r), scope(r));
        return { ok: true };
      }, true),
    );
    const orders = api((r) => {
      const filters = r.method === "POST" ? jsonBody(r) : r.query;
      const label = scope(r),
        q =
          r.method === "POST"
            ? String(filters.q ?? "")
                .trim()
                .slice(0, 100)
            : "",
        code = q.replace(/[\s-]/g, "").toUpperCase();
      const where = ["o.id<?"],
        args: unknown[] = [filters.before ? numberIn(Number(filters.before)) : Number.MAX_SAFE_INTEGER];
      if (label) {
        where.push("p.label_id=? AND o.kind='ticket'");
        args.push(label);
      }
      for (const key of ["status", "kind"] as const)
        if (filters[key]) {
          where.push("o." + key + "=?");
          args.push(String(filters[key]));
        }
      if (filters.productId) {
        where.push("p.id=?");
        args.push(numberIn(Number(filters.productId)));
      }
      if (q) {
        where.push(
          "(o.code=? OR instr(lower(o.name),lower(?)) OR instr(lower(u.display_name),lower(?)) OR cast(o.user_id as text)=?)",
        );
        args.push(code, q, q, q);
      }
      return page(
        s
          .rows(orderQuery + " WHERE " + where.join(" AND ") + " ORDER BY o.id DESC LIMIT 51", ...args)
          .map((row) => {
            const order = s.order(row);
            if (code !== order.code) order.code = "";
            return order;
          }),
      );
    });
    app.get(root + "/orders", ...auth, orders);
    app.post(root + "/orders/search", ...auth, g.limit, orders);
    app.post(
      root + "/orders/:id",
      ...auth,
      g.limit,
      api((r) => changeOrder(s, numberIn(+r.params.id), operator(r), scope(r), jsonBody(r)), true),
    );
  }
  return {
    refresh: () => refresh.immediate(),
    closeAccount: (user: number) => {
      s.run(
        "UPDATE cap_orders SET status='expired',cutoff='',updated_at=?,note='账号已注销' WHERE user_id=? AND status='pending'",
        iso(),
        user,
      );
    },
  };
}
