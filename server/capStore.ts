import type Database from "better-sqlite3";
import { randomBytes, createHash } from "node:crypto";
import { attendanceOptions } from "./attendance";
import { createEventCatalog } from "./eventCatalog";
import { stopTime } from "../src/lib/eventArchive";
import type {
  CapAddress,
  CapBadge,
  CapEntry,
  CapOrder,
  CapProduct,
  CapRules,
  CapShow,
  CapSummary,
  CapUser,
  CapVariant,
} from "../src/lib/caps";

export class CapError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function check(ok: unknown, message: string, status = 400): asserts ok {
  if (!ok) throw new CapError(message, status);
}
export function numberIn(value: unknown, min = 1, max = Number.MAX_SAFE_INTEGER) {
  check(
    typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max,
    `数值应为 ${min} 至 ${max} 之间的整数`,
  );
  return value;
}
export function field(raw: unknown, key: string, max: number, min = 1) {
  const v = typeof raw === "string" ? raw.trim() : "";
  check(
    [...v].length >= min && [...v].length <= max && !/[\u0000-\u0008\u000b-\u001f]/.test(v),
    `请检查${key}（${min}–${max} 字）`,
  );
  return v;
}
export function picture(v: unknown, required = false) {
  const s = field(v, "图片地址", 1024, required ? 1 : 0);
  if (!s) return "";
  let url: URL;
  try {
    url = new URL(s, "https://example.invalid");
  } catch {
    throw new CapError("请检查图片地址");
  }
  check(
    ((s.startsWith("/uploads/") && url.pathname.startsWith("/uploads/")) || /^https:\/\//i.test(s)) &&
      !url.username &&
      !url.password,
    "请使用已上传图片或 HTTPS 地址",
  );
  return s;
}
export function receipt(v: unknown) {
  check(typeof v === "string" && /^[0-9a-zA-Z_-]{16,80}$/.test(v), "请刷新后再试");
  return v;
}
export const iso = (ms = Date.now()) => new Date(ms).toISOString();
export const day = (ms = Date.now()) => iso(ms + 28800000).slice(0, 10);
export function dateInput(raw: unknown) {
  if (raw == null || raw === "") return "";
  check(
    typeof raw === "string" &&
      /^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(raw) &&
      Number.isFinite(Date.parse(raw)),
    "请检查日期及时区",
  );
  return iso(Date.parse(raw));
}
export const address = (input: any, pickup: string): CapAddress => {
  const phone = field(input?.phone, "收货手机号", 11, 11);
  check(/^1[3-9]\d{9}$/.test(phone), "请填写中国大陆手机号");
  if (pickup) check(input.address === pickup, "自提信息已变更，请刷新后重新选择", 409);
  return {
    name: field(input.name, "收货人", 40),
    phone,
    address: pickup || field(input.address, "完整收货地址", 200, 5),
  };
};

export function capSchema(db: Database.Database) {
  db.transaction(() => {
    db.exec(`
  CREATE TABLE IF NOT EXISTS cap_rules(id INTEGER PRIMARY KEY CHECK(id=1), daily INTEGER, bonus INTEGER, attendance INTEGER);
  INSERT OR IGNORE INTO cap_rules VALUES(1,1,3,5);
  CREATE TABLE IF NOT EXISTS cap_accounts(
    user_id INTEGER PRIMARY KEY REFERENCES users, balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0),
    suspended INTEGER NOT NULL DEFAULT 0, reminders INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS cap_ledger(
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users, delta INTEGER NOT NULL, balance INTEGER NOT NULL,
    reason TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(user_id,source));
  CREATE INDEX IF NOT EXISTS cap_log ON cap_ledger(user_id,id);
  CREATE TABLE IF NOT EXISTS cap_days(
    user_id INTEGER NOT NULL REFERENCES users, day TEXT NOT NULL, identity TEXT NOT NULL, PRIMARY KEY(user_id,day), UNIQUE(day,identity));
  CREATE TABLE IF NOT EXISTS cap_repeats(user_id INTEGER NOT NULL REFERENCES users,day TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(day,user_id));
  CREATE TABLE IF NOT EXISTS cap_badges(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE,image TEXT NOT NULL,description TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS cap_earned(user_id INTEGER REFERENCES users, badge_id INTEGER REFERENCES cap_badges, earned_at TEXT,
    PRIMARY KEY(user_id,badge_id));
  CREATE TABLE IF NOT EXISTS cap_products(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('physical','ticket')),image TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',price INTEGER NOT NULL CHECK(price>=150), label_id INTEGER, event_id INTEGER, stop TEXT,
    pickup TEXT NOT NULL DEFAULT '',starts TEXT NOT NULL DEFAULT '',ends TEXT NOT NULL DEFAULT '',cutoff TEXT NOT NULL DEFAULT '', max_each INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 1, notified INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS cap_event ON cap_products(event_id,stop);
  CREATE TABLE IF NOT EXISTS cap_stock(product_id INTEGER NOT NULL REFERENCES cap_products, name TEXT NOT NULL, stock INTEGER NOT NULL CHECK(stock>=0),
    PRIMARY KEY(product_id,name));
  CREATE TABLE IF NOT EXISTS cap_addresses(
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)), UNIQUE(user_id,name,phone,address));
  CREATE TRIGGER IF NOT EXISTS cap_clear_addresses AFTER UPDATE OF status ON users WHEN NEW.status='deleted'
    BEGIN DELETE FROM cap_addresses WHERE user_id=NEW.id; END;
  CREATE TABLE IF NOT EXISTS cap_orders(
    id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, user_id INTEGER NOT NULL REFERENCES users,
    request_id TEXT NOT NULL,product_id INTEGER NOT NULL REFERENCES cap_products, variant TEXT NOT NULL,price INTEGER NOT NULL,
    kind TEXT NOT NULL, name TEXT NOT NULL,image TEXT NOT NULL, label TEXT NOT NULL, show TEXT, shipping TEXT,pickup TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL,updated_at TEXT NOT NULL, cutoff TEXT NOT NULL,
    carrier TEXT NOT NULL DEFAULT '',tracking TEXT NOT NULL DEFAULT '',note TEXT NOT NULL DEFAULT '', UNIQUE(user_id,request_id));
  CREATE INDEX IF NOT EXISTS cap_orders_user ON cap_orders(user_id,id);
  CREATE INDEX IF NOT EXISTS cap_orders_product ON cap_orders(product_id,status,user_id);
  CREATE TABLE IF NOT EXISTS cap_alerts(
    id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users, product_id INTEGER NOT NULL REFERENCES cap_products,
    text TEXT NOT NULL,created_at TEXT NOT NULL,seen INTEGER NOT NULL DEFAULT 0, UNIQUE(user_id,product_id));
  CREATE TABLE IF NOT EXISTS cap_audit(id INTEGER PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,target INTEGER NOT NULL,
    reason TEXT NOT NULL,request_id TEXT,created_at TEXT NOT NULL,UNIQUE(actor,request_id));
  CREATE TABLE IF NOT EXISTS cap_changed(event_id INTEGER PRIMARY KEY);
  CREATE TRIGGER IF NOT EXISTS cap_refresh_event AFTER UPDATE OF status,stops,date_str,label_account_id,title,location,lineup,image_url ON featured_events
    BEGIN INSERT OR IGNORE INTO cap_changed VALUES(NEW.id); END;
  CREATE TRIGGER IF NOT EXISTS cap_remove_event AFTER DELETE ON featured_events
    BEGIN INSERT OR IGNORE INTO cap_changed VALUES(OLD.id); END;
  CREATE TRIGGER IF NOT EXISTS cap_close_account AFTER UPDATE OF status ON users WHEN NEW.status='deleted' BEGIN
    DELETE FROM cap_alerts WHERE user_id=NEW.id;
    DELETE FROM cap_repeats WHERE user_id=NEW.id;
    DELETE FROM cap_earned WHERE user_id=NEW.id;
    UPDATE cap_orders SET shipping=NULL,tracking='',carrier='' WHERE user_id=NEW.id;
  END;`);
    // Pre-existing books opened newest first. Keep that entry as the initial default.
    if (!db.prepare("SELECT 1 FROM pragma_table_info('cap_addresses') WHERE name='is_default'").get()) {
      db.exec(`
        ALTER TABLE cap_addresses ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1));
        UPDATE cap_addresses SET is_default=1 WHERE id IN (SELECT max(id) FROM cap_addresses GROUP BY user_id);
      `);
    }
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS cap_one_default ON cap_addresses(user_id) WHERE is_default=1");
    // No real stock, live events or shipping commitments on installation.
    if (!db.prepare("SELECT 1 FROM cap_products LIMIT 1").get())
      db.exec(`
    INSERT INTO cap_products(id,name,kind,price,description) VALUES
      (1,'falling nana CD','physical',150,'实体唱片 · 邮寄到家'),
      (2,'猫啤周边 T 恤','physical',240,'选择尺码后填写收货地址'),
      (3,'演出赠票','ticket',180,'单人赠票 · 请按所选场次领取');
    INSERT INTO cap_stock VALUES(1,'标准',0),(2,'S',0),(2,'M',0),(2,'L',0),(2,'XL',0),(3,'单人票',0);
  `);
  }).immediate();
}

type ShowInfo = { show: CapShow; bandIds: number[]; status: string };
const showKey = (id: number, stop: string) => JSON.stringify([id, stop]);
const userFields = `u.id userId, u.display_name name,coalesce(a.balance,0) balance,
 coalesce(a.suspended,0) suspended,coalesce(a.reminders,1) reminders,
 EXISTS(SELECT 1 FROM auth_identities WHERE user_id=u.id AND provider='phone') verified,
 (SELECT count(*) FROM cap_days WHERE user_id=u.id) days,
 coalesce((SELECT max(day) FROM cap_days WHERE user_id=u.id),'') lastDay`;
export const orderQuery = `SELECT o.id,o.code,o.product_id productId,o.name,o.image,o.kind,o.price,o.variant,o.show,o.status,
 o.created_at createdAt,o.updated_at updatedAt,o.shipping,o.pickup,o.carrier,o.tracking,o.note,o.label,
 o.user_id userId,CASE u.status WHEN 'active' THEN u.display_name ELSE '已注销' END userName
 FROM cap_orders o JOIN users u ON o.user_id=u.id JOIN cap_products p ON p.id=o.product_id`;
export class CapStore {
  private catalog: ReturnType<typeof createEventCatalog>;
  constructor(readonly db: Database.Database) {
    capSchema(db);
    this.catalog = createEventCatalog(db);
  }
  row(sql: string, ...args: unknown[]) {
    return this.db.prepare(sql).get(...args) as any;
  }
  rows(sql: string, ...args: unknown[]) {
    return this.db.prepare(sql).all(...args) as any[];
  }
  run(sql: string, ...args: unknown[]) {
    return this.db.prepare(sql).run(...args);
  }
  rules(): CapRules {
    return this.row("SELECT daily,bonus,attendance FROM cap_rules");
  }
  audit(actor: string, action: string, target: number, reason = "", requestId?: string) {
    this.run(
      "INSERT INTO cap_audit(actor,action,target,reason,request_id,created_at) VALUES(?,?,?,?,?,?)",
      actor,
      action,
      target,
      reason,
      requestId ?? null,
      iso(),
    );
  }
  users(where: string, ...args: unknown[]): (CapUser & { reminders: boolean })[] {
    return this.rows(
      `SELECT ${userFields} FROM users u LEFT JOIN cap_accounts a ON a.user_id=u.id WHERE u.status='active' AND ${where}`,
      ...args,
    ).map((r) => ({ ...r, suspended: !!r.suspended, verified: !!r.verified, reminders: !!r.reminders }));
  }
  member(uid: number) {
    const user = this.users("u.id=?", uid)[0];
    check(user, "用户不存在", 404);
    return user;
  }
  eligible(uid: number) {
    const user = this.member(uid);
    check(user.verified, "绑定手机号后即可参与", 403);
    check(!user.suspended, "瓶盖功能已暂停，请联系管理员", 403);
    return user;
  }
  summary(uid: number): CapSummary {
    const { balance, suspended, verified, reminders, days, lastDay } = this.member(uid);
    return {
      balance,
      suspended,
      verified,
      reminders,
      days,
      signed: lastDay === day(),
      rules: this.rules(),
      unread: this.row("SELECT count(*) n FROM cap_alerts WHERE user_id=? AND seen=0", uid).n,
    };
  }
  ensure(uid: number) {
    this.run("INSERT OR IGNORE INTO cap_accounts(user_id) VALUES(?)", uid);
  }
  // Must run in the same write transaction as the corresponding order, check-in or award.
  credit(uid: number, delta: number, reason: string, source: string) {
    this.ensure(uid);
    const updated = this.row(
      "UPDATE cap_accounts SET balance=balance+? WHERE user_id=? AND balance+?>=0 RETURNING balance",
      delta,
      uid,
      delta,
    );
    check(updated, "瓶盖余额不足", 409);
    this.run(
      "INSERT INTO cap_ledger(user_id,delta,balance,reason,source,created_at) VALUES(?,?,?,?,?,?)",
      uid,
      delta,
      updated.balance,
      reason,
      source,
      iso(),
    );
  }
  ledger(uid: number, before: number, limit: number): CapEntry[] {
    return this.rows(
      "SELECT id,delta,balance,reason,created_at createdAt FROM cap_ledger WHERE user_id=? AND id<? ORDER BY id DESC LIMIT ?",
      uid,
      before,
      limit,
    );
  }
  checkin(uid: number) {
    const user = this.eligible(uid),
      today = day();
    if (user.lastDay === today) {
      this.run(
        "INSERT INTO cap_repeats(user_id,day) VALUES(?,?) ON CONFLICT(day,user_id) DO UPDATE SET attempts=attempts+1",
        uid,
        today,
      );
      return { summary: this.summary(uid), earned: 0 };
    }
    const subject = this.row(
      "SELECT provider_subject FROM auth_identities WHERE user_id=? AND provider='phone'",
      uid,
    ).provider_subject;
    // Retain only a day-specific fingerprint so re-registering cannot collect twice.
    const key = createHash("sha256")
      .update(today + "|" + subject)
      .digest("hex");
    check(
      this.run("INSERT OR IGNORE INTO cap_days VALUES(?,?,?)", uid, today, key).changes,
      "该手机号今日已签到",
      409,
    );
    const { daily, bonus } = this.rules(),
      extra = (user.days + 1) % 7 === 0 ? bonus : 0;
    this.credit(uid, daily, "签到", "day:" + today);
    if (extra) this.credit(uid, extra, "累计签到 7 天奖励", "bonus:" + today);
    return { summary: this.summary(uid), earned: daily + extra };
  }
  badges(uid?: number): CapBadge[] {
    if (!uid) return this.rows("SELECT *,'' earnedAt FROM cap_badges ORDER BY id DESC");
    return this.rows(
      "SELECT b.*,e.earned_at earnedAt FROM cap_earned e JOIN cap_badges b ON b.id=e.badge_id WHERE user_id=? ORDER BY e.earned_at DESC",
      uid,
    );
  }
  shows(filter = "1", ...args: unknown[]) {
    const shows = new Map<string, ShowInfo>();
    const events = this.rows(
      "SELECT id,title,status,date_str,location,image_url,stops,label_account_id,lineup,qr_codes FROM featured_events WHERE " +
        filter +
        " ORDER BY id DESC",
      ...args,
    );
    const filled = this.catalog.populateEvents(events);
    events.forEach((raw, i) => {
      const event = filled[i] as any;
      for (const [index, option] of attendanceOptions(raw).entries()) {
        const time = stopTime(option.date);
        if (!Number.isFinite(time) || time < 31507200000) continue;
        const stop = event.stops[index],
          venue = stop?.venue;
        const bands = new Map<number, string>();
        const lineup = event.lineup.filter(
          (l: any) => !l.stopId || event.stops.length < 2 || l.stopId === stop?.id,
        );
        for (const b of [...lineup.flatMap((l: any) => l.bands), ...(stop?.guestBands ?? [])])
          bands.set(b.dbId, b.name_zh || b.name);
        const show: CapShow = {
          eventId: raw.id,
          stop: option.stop,
          title: raw.title,
          date: iso(time),
          place:
            [venue?.city_zh, venue?.name_zh || venue?.name].filter(Boolean).join(" · ") ||
            option.label ||
            raw.location ||
            "",
          image: stop?.poster_url || raw.image_url || "",
          bands: [...bands.values()],
          labelId: raw.label_account_id,
        };
        const state = [raw.status, stop?.status];
        shows.set(showKey(raw.id, option.stop), {
          show,
          bandIds: [...bands.keys()],
          status: state.includes("cancelled")
            ? "cancelled"
            : state.includes("postponed")
              ? "postponed"
              : state.includes("ended")
                ? "ended"
                : "open",
        });
      }
    });
    return shows;
  }
  show(id: number, stop: string) {
    return this.shows("id=?", id).get(showKey(id, stop));
  }
  products(uid: number | null, where: string, ...params: unknown[]): CapProduct[] {
    const products = this.rows(
      `SELECT p.*, a.display_name label,a.status label_status FROM cap_products p
      LEFT JOIN accounts a ON a.id=p.label_id WHERE ${where} ORDER BY p.id DESC`,
      ...params,
    );
    if (!products.length) return [];
    const ids = JSON.stringify(products.map((p) => p.id));
    const variants = new Map<number, CapVariant[]>();
    for (const v of this.rows(
      "SELECT * FROM cap_stock WHERE product_id IN (SELECT value FROM json_each(?)) ORDER BY rowid",
      ids,
    )) {
      if (!variants.has(v.product_id)) variants.set(v.product_id, []);
      variants.get(v.product_id)!.push({ name: v.name, stock: v.stock });
    }
    const orders = uid
      ? this.rows(
          `SELECT product_id,count(*) n,p.event_id,p.stop FROM cap_orders o JOIN cap_products p ON p.id=o.product_id
      WHERE user_id=? AND status!='refunded' GROUP BY product_id`,
          uid,
        )
      : [];
    const shows = this.shows(
      "id IN (SELECT DISTINCT event_id FROM cap_products WHERE id IN (SELECT value FROM json_each(?)))",
      ids,
    );
    const now = iso();
    return products.map((p) => {
      const info = shows.get(showKey(p.event_id, p.stop)),
        show = info?.show ?? null;
      const stock = variants.get(p.id) ?? [];
      const reason = !p.active
        ? "未上架"
        : p.label_id && p.label_status !== "active"
          ? "厂牌暂停供应"
          : p.kind === "ticket" &&
              (!show || show.labelId !== p.label_id || info.status !== "open" || show.date <= now)
            ? "场次不可兑换"
            : p.starts > now
              ? "未开始"
              : p.ends && p.ends <= now
                ? "已结束"
                : orders.some(
                      (o) =>
                        (o.product_id === p.id && o.n >= p.max_each) ||
                        (show && o.event_id === p.event_id && o.stop === p.stop),
                    )
                  ? "已达兑换上限"
                  : !stock.some((s) => s.stock > 0)
                    ? "已兑完"
                    : "";
      // Compare the exact terms shown at confirmation, independently of unrelated stock reductions.
      const offer = createHash("sha256")
        .update(
          JSON.stringify([p.id, p.name, p.price, p.description, p.image, p.label_id, p.pickup, show]),
        )
        .digest("hex");
      return {
        id: p.id,
        offer,
        pickup: p.pickup,
        name: p.name,
        description: p.description,
        image: p.image || show?.image || "",
        kind: p.kind,
        price: p.price,
        variants: stock,
        labelId: p.label_id,
        label: p.label || "猫啤 Catbeer Records",
        show,
        startsAt: p.starts,
        endsAt: p.ends,
        cancelUntil: "", // Required by iOS Build 21.
        limit: p.max_each,
        active: !!p.active,
        available: !reason,
        reason,
        version: p.version,
      };
    });
  }
  order(r: any): CapOrder & { cancelUntil: ""; canCancel: false } {
    check(r, "兑换记录不存在", 404);
    return {
      ...r,
      shipping: JSON.parse(r.shipping ?? "null"),
      show: JSON.parse(r.show ?? "null"),
      // Old postponed tickets may still carry the previous cancellation policy.
      note: r.status === "pending" && r.note === "演出延期，可取消兑换并退回瓶盖"
        ? "演出延期，请联系管理员确认新时间" : r.note,
      // Required, non-optional fields in iOS Build 21.
      cancelUntil: "",
      canCancel: false,
    };
  }
  getOrder(id: number, uid?: number) {
    return this.order(
      uid
        ? this.row(orderQuery + " WHERE o.id=? AND o.user_id=?", id, uid)
        : this.row(orderQuery + " WHERE o.id=?", id),
    );
  }
  redeem(uid: number, body: any, browser: boolean) {
    const request = receipt(body.requestId);
    const existing = this.row("SELECT id FROM cap_orders WHERE user_id=? AND request_id=?", uid, request);
    if (existing) return this.getOrder(existing.id, uid);
    check(body.productId !== undefined, "未找到该次兑换", 404);
    // A stale browser tab can refresh its offer while still showing the old policy.
    check(!browser || body.nonRefundable === true, "兑换规则已更新，请刷新页面后重新确认", 409);
    this.eligible(uid);
    const p = this.products(uid, "p.id=?", numberIn(body.productId))[0];
    check(p?.active, "商品未上架", 404);
    check(p.available, p.reason, 409);
    check(body.price === p.price && body.offer === p.offer, "商品或演出信息已变动，请重新确认", 409);
    const v = field(body.variant, "规格", 30);
    check(body.pickup === undefined || typeof body.pickup === "boolean", "请选择领取方式");
    check(!body.pickup || (p.kind === "physical" && p.pickup), "该商品不支持自提", 409);
    const pickup = body.pickup ? p.pickup : "";
    const shipping = p.kind === "physical" ? JSON.stringify(address(body.shipping, pickup)) : null;
    check(
      this.run("UPDATE cap_stock SET stock=stock-1 WHERE product_id=? AND name=? AND stock>0", p.id, v).changes,
      "该规格已兑完，请重新选择",
      409,
    );
    this.run("UPDATE cap_products SET version=version+1 WHERE id=?", p.id);
    const now = iso();
    const code = randomBytes(8).toString("hex").toUpperCase();
    const id = Number(
      this.run(
        `INSERT INTO cap_orders(code,user_id,request_id,product_id,variant,price,kind,name,image,label,show,shipping,pickup,created_at,updated_at,cutoff)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        code,
        uid,
        request,
        p.id,
        v,
        p.price,
        p.kind,
        p.name,
        p.image,
        p.label,
        JSON.stringify(p.show),
        shipping,
        pickup,
        now,
        now,
        p.show?.date || "",
      ).lastInsertRowid,
    );
    this.credit(uid, -p.price, "兑换 · " + p.name, "order:" + id);
    return this.getOrder(id);
  }
}
