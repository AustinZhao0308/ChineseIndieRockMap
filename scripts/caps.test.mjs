import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import Database from "better-sqlite3";
import { caps } from "../server/caps.ts";
import { capSchema, day, iso } from "../server/capStore.ts";

const customer = "/api/caps",
  admin = "/api/admin/caps",
  staff = "/api/account/caps/label/1";
const shipping = { name: "测试收件人", phone: "13800000000", address: "本地测试地址 1 号" };
const product = {
  name: "唱片",
  price: 150,
  kind: "physical",
  variants: [{ name: "标准", stock: 1 }],
  limit: 2,
  active: true,
};
const ticket = {
  ...product,
  name: "上海 · 赠票",
  price: 180,
  kind: "ticket",
  eventId: 1,
  stop: "sh",
  variants: [{ name: "单人票", stock: 3 }],
};
const makeOrder = (id = 4, fields = {}) => ({
  requestId: randomUUID(),
  productId: id,
  variant: "标准",
  price: 150,
  shipping,
  ...fields,
});
const book = (id = 4) => makeOrder(id, { price: 180, variant: "单人票", shipping: undefined });
const action = (type, extra = {}) => ({ requestId: randomUUID(), action: type, reason: "测试", ...extra });

async function setup(t) {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,display_name,status);
    INSERT INTO users VALUES (1,'甲','active'),(2,'乙','active'),(3,'丙','active');
    CREATE TABLE auth_identities(user_id,provider,provider_subject);
    INSERT INTO auth_identities VALUES(1,'phone','first'),(2,'phone','second');
    CREATE TABLE accounts(id INTEGER PRIMARY KEY,display_name,username,logo_url,status,account_type);
    INSERT INTO accounts VALUES(1,'示例厂牌','label',null,'active','label');
    CREATE TABLE community_managers(user_id,kind,target);
    INSERT INTO community_managers VALUES(2,'label',1);
    CREATE TABLE community_actions(user_id,kind,target);
    CREATE TABLE org_follows(user_id,kind,target);
    INSERT INTO org_follows VALUES(1,'band',1),(2,'band',2);
    CREATE TABLE bands(id INTEGER PRIMARY KEY,band_id,name,name_zh,label_account_id);
    INSERT INTO bands VALUES(1,'A','A','',1),(2,'B','B','',1);
    CREATE TABLE band_cheers(user_id,band_id);
    CREATE TABLE venues(id INTEGER PRIMARY KEY,venue_id,name_zh,city_zh);
    INSERT INTO venues VALUES(4,'v','剧场','上海');
    CREATE TABLE listener_stops(user_id,event,stop,state,date,label,PRIMARY KEY(user_id,event,stop));
    CREATE TABLE featured_events(id INTEGER PRIMARY KEY,label_account_id,title,date_str,location,image_url,stops,lineup,qr_codes,status);
    INSERT INTO featured_events VALUES(1,1,'巡演','','','/uploads/show.jpg',
      '[{"id":"sh","start_at":"2099-05-01T18:00","venue_id":"v"},{"id":"hz","start_at":"2021-05-02T19:00"}]',
      '[{"stopId":"sh","bandIds":["A"]},{"stopId":"hz","bandIds":["B"]}]','[]','upcoming');
  `);
  const app = express();
  app.use(express.json());
  const next = (_r, _res, n) => n();
  const login = (r, res, n) => {
    if (!Number(r.get("who"))) return res.sendStatus(401);
    r.appUser = { userId: +r.get("who") };
    n();
  };
  const isAdmin = (r, res, n) => {
    if (r.get("who") !== "admin") return res.sendStatus(403);
    r.user = { username: "qa" };
    n();
  };
  const shop = caps(app, db, { admin: [isAdmin], limit: next, login, optional: login, recent: next });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.close();
  });
  const call = async (url, who, body, expected = 200, headers = {}) => {
    const r = await fetch("http://127.0.0.1:" + server.address().port + url, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", who: String(who), ...headers },
      body: JSON.stringify(body),
    });
    const str = await r.text();
    if (expected) assert.equal(r.status, expected, url + " " + str.slice(0, 150));
    if (!expected) return r.status;
    if (!r.ok) return str;
    assert.match(r.headers.get("cache-control"), /no-store/);
    return JSON.parse(str);
  };
  async function user(path, body, who = 1, status) {
    if (path === "/redeem" && body?.productId && !("offer" in body)) {
      const p = (await call(customer, who)).products.find((p) => p.id === body.productId);
      body = { ...body, offer: p?.offer };
    }
    return call(customer + path, who, body, status);
  }
  const owner = (path, body, status) => call(admin + path, "admin", body, status);
  const credit = (id = 1, amount = 700) => owner("/users/" + id, action("adjust", { delta: amount }));
  return { db, shop, call, user, owner, credit };
}

test("shop installs three inactive drafts; guest, non-phone, staff and suspension rules", async (t) => {
  const { owner, user, call, credit } = await setup(t);
  assert.equal((await user("")).products.length, 0);
  assert.deepEqual(
    (await owner("")).products.map((p) => p.price),
    [180, 240, 150],
  );
  await user("", undefined, 0, 401);
  await call(admin + "/orders", 1, undefined, 403);
  await call(staff, 1, undefined, 403);
  await user("/checkin", {}, 3, 403);
  await credit(3);
  await user("/redeem", makeOrder(), 3, 403);
  await owner("/users/1", action("suspend"));
  await user("/checkin", {}, 1, 403);
  await user("/redeem", makeOrder(), 1, 403);
  await owner("/users/1", action("resume"));
  assert.equal((await user("/checkin", {})).earned, 1);
});

test("Shanghai day rolls over at 16 UTC; seventh non-consecutive day and concurrent checkins credit once", async (t) => {
  const { db, user, owner } = await setup(t);
  assert.equal(day(Date.parse("2028-02-29T15:59:59Z")), "2028-02-29");
  assert.equal(day(Date.parse("2028-02-29T16:00:00Z")), "2028-03-01");
  for (let n = 1; n <= 6; n++)
    db.prepare("INSERT INTO cap_days VALUES(1,?,?)").run(day(Date.now() - 2 * n * 86400000), "test");
  const outcomes = await Promise.all(Array.from({ length: 12 }, () => user("/checkin", {})));
  assert.equal(
    outcomes.reduce((n, x) => n + x.earned, 0),
    4,
  );
  assert.equal((await user("/summary")).balance, 4);
  assert.equal((await user("/ledger")).items.length, 2);
  assert.equal((await owner("")).stats.flags[0].attempts, 11);
  await owner("/rules", { daily: 2, bonus: 0, attendance: 3 });
  assert.equal((await user("/checkin", {}, 2)).earned, 2);
  db.exec("DELETE FROM auth_identities WHERE user_id=1; INSERT INTO auth_identities VALUES(3,'phone','first')");
  await user("/checkin", {}, 3, 409);
});

test("atomic last unit, retries, wrong price, required shipping, stale stock, permission boundaries", async (t) => {
  const { owner, credit, user, call } = await setup(t);
  await owner("/products", { ...product, price: 149 }, 400);
  await owner("/products", product);
  const p = (await owner("")).products[0];
  await user("/redeem", makeOrder(), 1, 409);
  assert.equal((await user("")).products[0].variants[0].stock, 1);
  await credit(1);
  await credit(2);
  for (const invalid of [
    { shipping: null },
    { shipping: { ...shipping, phone: "abc" } },
    { shipping: { ...shipping, address: "xx" } },
  ])
    await user("/redeem", makeOrder(4, invalid), 1, 400);
  await user("/redeem", makeOrder(4, { price: 160 }), 1, 409);
  const req = makeOrder();
  const out = await Promise.all([1, 2].map((who) => user("/redeem", req, who, 0)));
  assert.deepEqual([...out].sort(), [200, 409]);
  const winner = out.indexOf(200) + 1,
    loser = 3 - winner;
  const result = await user("/redeem", { requestId: req.requestId }, winner);
  assert.equal(result.summary.balance, 550);
  assert.deepEqual(result.order.shipping, shipping);
  assert.equal((await user("/redeem", req, winner)).order.code, result.order.code);
  assert.equal((await user("/orders", undefined, loser)).items.length, 0);
  await user("/orders/1/cancel", {}, loser, 410);
  await owner("/orders/1", { action: "refund", note: "待发货" }, 409);
  assert.equal((await user("/summary", undefined, winner)).balance, 550);
  assert.equal((await user("")).products[0].variants[0].stock, 0);
  await user("/redeem", { requestId: req.requestId }, loser, 404);
  assert.equal((await call(staff + "/orders", 2)).items.length, 0);
  await owner("/products", p, 409);
  await owner("/orders/1", { action: "ship", tracking: "X" }, 400);
  await owner("/orders/1", { action: "ship", carrier: "测试快递", tracking: "X" });
  await owner("/orders/1", { action: "refund", note: "已寄出" }, 409);
  await owner("/orders/1", { action: "complete" });
  const order = (await user("/orders", undefined, winner)).items[0];
  assert.equal(order.status, "completed");
  assert.equal(order.tracking, "X");
});

test("ticket tied to exact stop, followed band notices and manual handover with scoped permission", async (t) => {
  const { user, owner, credit, call, db } = await setup(t);
  await credit();
  await owner("/products", { ...ticket, stop: "hz" }, 400);
  await call(staff + "/products", 2, product, 403);
  await call(staff + "/products", 2, ticket);
  assert.equal((await user("")).products.length, 0);
  const proposal = (await owner("")).products[0];
  await owner("/products", { ...ticket, id: proposal.id, version: proposal.version });
  const shop = await user("");
  assert.equal(shop.unread, 1);
  assert.equal((await user("", undefined, 2)).unread, 0);
  assert.deepEqual(shop.products[0].show.bands, ["A"]);
  assert.equal(shop.products[0].show.place, "上海 · 剧场");
  await user("/preferences", { seen: true, reminders: false });
  await owner("/products", ticket);
  assert.equal((await user("/summary")).unread, 0);
  const { order } = await user("/redeem", book());
  assert.ok(order.code);
  assert.equal(order.shipping, null);
  await user("/redeem", book(5), 1, 409);
  assert.equal((await call(staff + "/orders", 2)).items[0].code, "");
  assert.equal((await call(staff + "/orders/search", 2, { q: order.code })).items[0].id, order.id);
  await call(staff + "/orders/1", 2, { action: "refund", note: "越权" }, 403);
  await call(staff + "/orders/1", 2, { action: "fulfill", code: "wrong" }, 400);
  await call(staff + "/orders/1", 2, { action: "fulfill", code: order.code });
  await call(staff + "/orders/1", 2, { action: "fulfill", code: order.code }, 409);
  await user("/orders/1/cancel", {}, 1, 410);
  assert.equal((await user("/summary")).balance, 520);
  db.exec("DELETE FROM community_managers");
  await call(staff + "/orders", 2, undefined, 403);
  db.exec("UPDATE featured_events SET status='cancelled'");
  assert.equal((await user("/summary")).balance, 520);
  const delivered = (await user("/orders")).items[0];
  assert.equal(delivered.status, "fulfilled");
  assert.equal(delivered.note, "演出已取消");
  await owner("/orders/1", { action: "refund", note: "演出已取消" }, 409);
  assert.equal(db.prepare("SELECT stock FROM cap_stock WHERE product_id=4").get().stock, 2);
  assert.equal((await user("")).products.length, 0);
});

test("stale browsers must reconfirm before redeeming, but receipt recovery and iOS Build 21 still work", async (t) => {
  const { user, owner, call, credit } = await setup(t);
  await credit();
  await credit(2);
  await owner("/products", ticket);
  const { offer } = (await user("")).products[0];
  const headers = { Origin: "https://example.invalid" };
  const submit = (body, status = 200) => call(customer + "/redeem", 1, body, status, headers);
  const stale = { ...book(), offer };
  assert.match(await submit(stale, 409), /刷新页面/);
  await submit({ ...stale, nonRefundable: false }, 409);
  assert.equal((await user("/summary")).balance, 700);
  assert.equal((await user("")).products[0].variants[0].stock, 3);
  const paid = await submit({ ...stale, nonRefundable: true });
  assert.equal((await submit(stale)).order.id, paid.order.id);
  assert.equal((await submit({ requestId: stale.requestId })).order.id, paid.order.id);
  await submit({ requestId: randomUUID() }, 404);
  assert.equal((await user("/summary")).balance, 520);
  const native = await call(customer + "/redeem", 2, { ...book(), offer }, 200, { ...headers, "X-Catbeer-Client": "ios" });
  assert.equal(native.order.canCancel, false);
  assert.equal(native.order.cancelUntil, "");
});

test("scheduled tickets are final, including legacy cancellation and admin requests and deleted shows", async (t) => {
  const { user, owner, credit, db, shop } = await setup(t);
  await credit();
  await owner("/products", { ...ticket, startsAt: iso(Date.now() + 3600000) });
  await user("/redeem", book(), 1, 409);
  db.exec("UPDATE cap_products SET starts='' WHERE id=4");
  shop.refresh();
  assert.equal((await user("")).unread, 1);
  const { order } = await user("/redeem", book());
  assert.equal(order.canCancel, false);
  assert.equal(order.cancelUntil, "");
  assert.match(await user("/orders/1/cancel", {}, 1, 410), /不支持退款/);
  await owner("/orders/1", { action: "refund", note: "待领票" }, 409);
  assert.equal((await user("/orders")).items[0].status, "pending");
  assert.equal((await user("")).products[0].variants[0].stock, 2);
  db.exec("DELETE FROM featured_events");
  const expired = (await user("/orders")).items[0];
  assert.equal(expired.status, "expired");
  assert.equal(expired.note, "场次已移除");
  await owner("/orders/1", { action: "refund", note: "场次已移除" }, 409);
  await owner("/orders/1", { action: "fulfill", code: order.code }, 409);
  assert.equal((await user("/summary")).balance, 520);
  assert.equal((await owner("")).stats.spent, 180);
  assert.equal(db.prepare("SELECT stock FROM cap_stock WHERE product_id=4").get().stock, 2);
  assert.equal((await user("/ledger")).items.length, 2);
  assert.equal(db.prepare("SELECT count(*) n FROM cap_audit WHERE action='refund'").get().n, 0);
});

test("postponed and cancelled tickets are not counted as attended shows and never release stock", async (t) => {
  const { user, owner, credit, db } = await setup(t);
  await credit();
  await owner("/products", ticket);
  await user("/redeem", book());
  db.exec("UPDATE featured_events SET stops=replace(stops,'2099-05','2020-05'), status='postponed'");
  assert.equal((await user("/orders")).items[0].status, "pending");
  assert.equal((await owner("")).stats.dueTickets, 0);
  db.exec("UPDATE featured_events SET status='cancelled'");
  const invalid = (await user("/orders")).items[0];
  assert.equal(invalid.status, "expired");
  assert.equal(invalid.note, "演出已取消");
  assert.equal((await owner("")).stats.dueTickets, 0);
  assert.equal((await user("/summary")).balance, 520);
  assert.equal(db.prepare("SELECT stock FROM cap_stock WHERE product_id=4").get().stock, 2);
});

test("historical refunds remain visible but cannot be applied twice or counted as new redemptions", async (t) => {
  const { user, owner, credit, db } = await setup(t);
  await credit();
  await owner("/products", ticket);
  await user("/redeem", book());
  db.exec(`
    UPDATE cap_orders SET status='refunded',note='历史退款';
    UPDATE cap_stock SET stock=3 WHERE product_id=4;
    UPDATE cap_accounts SET balance=700 WHERE user_id=1;
    INSERT INTO cap_ledger(user_id,delta,balance,reason,source,created_at)
      VALUES(1,180,700,'历史退款','refund:1',CURRENT_TIMESTAMP);
    UPDATE featured_events SET status='cancelled';
  `);
  await owner("/orders/1", { action: "refund", note: "重复处理" }, 409);
  const history = (await user("/orders")).items[0];
  assert.equal(history.status, "refunded");
  assert.equal(history.note, "历史退款");
  assert.equal(history.canCancel, false);
  assert.equal((await user("/ledger")).items[0].delta, 180);
  const { stats } = await owner("");
  assert.equal(stats.spent, 0);
  assert.equal(stats.issued, 700);
  assert.equal(stats.outstanding, 700);
  assert.equal(db.prepare("SELECT stock FROM cap_stock WHERE product_id=4").get().stock, 3);
});

test("special grants, attendance, stats, badges, profile visibility and account closure", async (t) => {
  const { db, owner, user, shop } = await setup(t);
  const grant = action("adjust", { delta: 400 });
  await owner("/users/1", grant);
  await owner("/users/1", grant);
  await owner("/users/1", action("adjust", { delta: -401 }), 409);
  await owner("/badges", { name: "纪念瓶盖", image: "/uploads/b.png", description: "" });
  await owner("/users/1", action("badge", { badgeId: 1 }));
  await owner("/users/1", action("badge", { badgeId: 1 }), 409);
  await owner("/users/1", action("attend", { eventId: 1, stop: "sh" }), 400);
  await owner("/users/1", action("attend", { eventId: 1, stop: "hz" }));
  await owner("/users/1", action("attend", { eventId: 1, stop: "hz" }), 409);
  assert.equal(db.prepare("SELECT state FROM listener_stops").get().state, "seen");
  assert.equal((await user("/summary")).balance, 405);
  await owner("/products", product);
  await user("/checkin", {});
  await user("/redeem", makeOrder());
  const { stats } = await owner("");
  assert.equal(stats.monthConverters, 1);
  assert.equal(stats.spent, 150);
  assert.deepEqual(Object.keys(await user("/collection/1", undefined, 2)), ["badges"]);
  assert.equal((await user("/collection/1", undefined, 2)).badges.length, 1);
  db.exec("INSERT INTO community_actions VALUES(1,'block',2)");
  await user("/collection/1", undefined, 2, 404);
  db.transaction(() => {
    shop.closeAccount(1);
    db.exec("UPDATE users SET status='deleted' WHERE id=1");
  })();
  assert.equal(db.prepare("SELECT shipping FROM cap_orders").get().shipping, null);
  assert.equal(db.prepare("SELECT status FROM cap_orders").get().status, "expired");
  assert.equal(db.prepare("SELECT stock FROM cap_stock WHERE product_id=4").get().stock, 0);
  assert.equal(db.prepare("SELECT balance FROM cap_accounts WHERE user_id=1").get().balance, 256);
  assert.equal(db.prepare("SELECT count(*) n FROM cap_earned").get().n, 0);
});

test("pickup uses the selected venue, validates recipient and cannot be shipped or delivered twice", async (t) => {
  const { user, owner, credit } = await setup(t);
  await credit();
  const pickup = "现场周边摊位";
  await owner("/products", { ...product, pickup });
  await user("/redeem", makeOrder(4, { pickup: true }), 1, 409);
  await user("/redeem", makeOrder(4, { pickup: true, shipping: { address: pickup } }), 1, 400);
  const placed = await user("/redeem", makeOrder(4, { pickup: true, shipping: { ...shipping, address: pickup } }));
  assert.equal(placed.order.pickup, pickup);
  const p = (await owner("")).products[0];
  await owner("/products", { ...p, pickup: "" });
  await owner("/orders/1", { action: "ship", carrier: "X", tracking: "Y" }, 409);
  await owner("/orders/1", { action: "pickup" });
  await owner("/orders/1", { action: "pickup" }, 409);
  const o = (await user("/orders")).items[0];
  assert.equal(o.pickup, pickup);
  assert.equal(o.status, "completed");
});

test("change of show at the same price invalidates a quote and retargets fan notifications", async (t) => {
  const { user, owner, credit, db } = await setup(t);
  await credit();
  db.exec("UPDATE featured_events SET stops=replace(stops,'2021-05','2099-05')");
  await owner("/products", ticket);
  const original = (await user("")).products[0];
  const { offer } = original;
  await owner("/products", { ...original, eventId: 1, stop: "hz" });
  await user("/redeem", book(), 1, 200); // new checkout after change succeeds
  const shop = await user("");
  assert.equal(shop.unread, 0);
  assert.equal((await user("", undefined, 2)).unread, 1);
  const second = await credit(2);
  assert.equal(second.ok, true);
  await user("/redeem", { ...book(), offer }, 2, 409);
  assert.equal((await user("/summary", undefined, 2)).balance, 700);
  const current = (await user("", undefined, 2)).products[0];
  const actual = await user("/redeem", { ...book(), offer: current.offer }, 2);
  assert.equal(actual.order.show.stop, "hz");
  assert.equal(actual.order.show.date, "2099-05-02T11:00:00.000Z");
});

test("postponement clears legacy cancellation promises and historical cleanup is neutral", async (t) => {
  const { user, owner, credit, db } = await setup(t);
  await credit();
  await owner("/products", { ...ticket, cancelUntil: "2080-01-01T00:00:00Z" });
  const { order } = await user("/redeem", book());
  db.exec("UPDATE cap_products SET cutoff='2080-01-01T00:00:00Z'; UPDATE cap_orders SET cutoff='',note='演出延期，可取消兑换并退回瓶盖'");
  assert.equal((await user("")).products[0].cancelUntil, "");
  assert.equal((await user("/orders")).items[0].note, "演出延期，请联系管理员确认新时间");
  const p = (await owner("")).products[0];
  assert.equal(p.cancelUntil, "");
  await owner("/products", { ...p, eventId: 1, stop: "sh", cancelUntil: "2030-01-01T00:00:00Z" });
  db.exec("UPDATE featured_events SET title='巡演新标题'");
  assert.equal((await user("/orders")).items[0].cancelUntil, order.cancelUntil);
  db.exec("UPDATE featured_events SET status='postponed'");
  const postponed = (await user("/orders")).items[0];
  assert.equal(postponed.cancelUntil, "");
  assert.equal(postponed.canCancel, false);
  assert.match(postponed.note, /延期/);
  assert.doesNotMatch(postponed.note, /取消兑换|退回/);
  await user("/orders/1/cancel", {}, 1, 410);
  await owner("/orders/1", { action: "fulfill", code: order.code }, 409);
  db.exec("UPDATE featured_events SET status='upcoming'");
  await owner("/orders/1", { action: "fulfill", code: order.code });
  db.exec("UPDATE featured_events SET stops=replace(stops,'2099-05','2020-05'),status='ended'");
  await owner("/users/1", action("attend", { eventId: 1, stop: "sh" }));
  assert.equal((await owner("")).stats.attended, 1);
  db.exec("DELETE FROM featured_events");
  assert.equal((await user("/summary")).balance, 525);
  assert.equal((await user("/orders")).items[0].status, "fulfilled");
});

test("old address books migrate once, using each owner's newest address", async t => {
  const { db, user } = await setup(t);
  db.exec(`
    DROP INDEX cap_one_default;
    ALTER TABLE cap_addresses DROP COLUMN is_default;
    INSERT INTO cap_addresses (user_id,name,phone,address)
      VALUES (1,'甲','13800000000','旧地址'),(2,'乙','13800000000','乙地址'),(1,'甲','13800000000','新地址');
  `);
  capSchema(db);
  const [latest, earlier] = (await user("/addresses")).items;
  assert.equal(latest.isDefault, true);
  assert.equal(earlier.isDefault, false);
  assert.equal((await user("/addresses", undefined, 2)).items[0].isDefault, true);
  await user("/addresses", { ...earlier, action: "default" });
  capSchema(db);
  assert.equal((await user("/addresses")).items.find(a => a.isDefault).id, earlier.id);
});

test("default address is unique, owner scoped, versioned and replaced only when deleted", async t => {
  const { user } = await setup(t);
  const book = (body, who = 1, status = 200) => user("/addresses", body, who, status);
  const create = { action: "create", ...shipping };
  const [first] = (await book(create)).items;
  assert.equal(first.isDefault, true);
  const [next] = (await book({ ...create, name: "地址二" })).items;
  assert.equal(next.isDefault, false);
  await book({ ...next, action: "default" }, 2, 409);
  const switched = await book({ ...next, action: "default" });
  assert.deepEqual(switched.items.filter(a => a.isDefault).map(a => a.id), [next.id]);
  await book({ ...first, action: "default" }, 1, 409);
  await book({ ...next, action: "delete" }, 1, 409);
  const [third] = (await book({ ...create, name: "地址三" })).items;
  const removed = await book({ ...switched.items[1], action: "delete" });
  assert.equal(removed.items.find(a => a.isDefault).id, next.id);
  const remaining = await book({ ...switched.items[0], action: "delete" });
  assert.equal(remaining.items[0].id, third.id);
  assert.equal(remaining.items[0].isDefault, true);
  await book({ ...remaining.items[0], action: "delete" });
  assert.equal((await book(create)).items[0].isDefault, true);
});

test("address book is private, versioned, bounded and cleared on account closure", async t => {
  const { user, db } = await setup(t);
  const book = (body, who = 1, status = 200) => user("/addresses", body, who, status);
  const create = { action: "create", ...shipping };
  await book(undefined, 0, 401);
  await book({...create,phone:"123"}, 1, 400);
  const [first] = (await book(create)).items;
  await book(create, 1, 409);
  assert.deepEqual((await book(undefined, 2)).items, []);
  const edit = { ...first, action:"update", name:"新名字" };
  await book(edit, 2, 409);
  await book({...first, action:"delete"}, 2, 409);
  const [updated] = (await book(edit)).items;
  assert.equal(updated.name, edit.name);
  await book({...first,action:"delete"},1,409);
  const attempts = await Promise.all(Array.from({length:6},(_,n)=>book({...create,name:"测试"+n},1,0)));
  assert.equal(attempts.filter(x=>x===200).length,4);
  assert.equal((await book()).items.length,5);
  assert.equal((await book({...updated,action:"delete"})).items.length,4);
  await book(create);
  await book(create,2);
  db.exec("UPDATE users SET status='deleted' WHERE id=1");
  assert.equal((await book()).items.length,0);
  assert.equal((await book(undefined,2)).items.length,1);
});
