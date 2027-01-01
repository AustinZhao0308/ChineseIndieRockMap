import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import express from "express";
import { phoneAuth, aliyunSMS } from "../server/phoneAuth.ts";
import { metrics } from "../server/metrics.ts";
import { randomUUID } from "node:crypto";

async function setup(t, enabled = true) {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,display_name TEXT,status TEXT DEFAULT 'active');
 INSERT INTO users(display_name) VALUES ('existing'),('other');
 CREATE TABLE auth_identities(user_id INTEGER,provider TEXT,provider_subject TEXT,UNIQUE(provider,provider_subject));`);
  const app = express();
  app.use(express.json());
  const optional = (req, res, next) => {
    if (req.headers.user) req.appUser = { userId: Number(req.headers.user) };
    next();
  };
  app.use(optional);
  const login = (req, res, next) =>
    req.appUser ? next() : res.sendStatus(401);
  const metric = metrics(
    app,
    db,
    randomUUID(),
    optional,
    [login],
    (_, res, next) => next(),
  );
  const provider = {
    send: async () => {},
    check: async (_, id, code) => code === "123456",
  };
  phoneAuth(app, db, {
    provider: enabled ? provider : undefined,
    login,
    secret: randomUUID(),
    session: (id) => ({ id }),
    metric,
  });
  const srv = app.listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  t.after(() => {
    srv.close();
    db.close();
  });
  async function call(path, body, user, status = 200) {
    const r = await fetch(
      "http://127.0.0.1:" +
        srv.address().port +
        "/api/" +
        (path.includes("/") && !path.startsWith("bind/")
          ? path
          : "auth/phone/" + path),
      {
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          ...(user ? { user } : {}),
        },
        body: JSON.stringify(body),
      },
    );
    assert.equal(r.status, status, path);
    return r.json().catch(() => null);
  }
  async function withPuzzle(path, body, user, status) {
    if (path.endsWith("send") && ![401, 503].includes(status)) {
      const { puzzleId } = await call(
        path.replace("send", "puzzle"),
        body,
        user,
      );
      const { answer } = db
        .prepare("SELECT answer FROM soundchecks WHERE id=?")
        .get(puzzleId);
      body = { ...body, puzzleId, answer };
    }
    return call(path, body, user, status);
  }
  return { db, call: withPuzzle, raw: call, provider };
}
const phone = "13000000001",
  code = "123456";
test("audio access uses the existing puzzle budget, subject and single-use proof", async (t) => {
  const { raw, db } = await setup(t);
  const task = await raw("bind/puzzle", { phone, mode: "audio" }, 1);
  assert.deepEqual(Object.keys(task).sort(), ["cues", "pads", "puzzleId"]);
  assert.equal(task.cues.length, 4);
  assert.equal(task.pads.length, 8);
  for (const cue of [...task.cues, ...task.pads]) {
    const data = Buffer.from(cue, "base64");
    assert.equal(data.toString("ascii", 0, 4), "RIFF");
    assert.equal(data.toString("ascii", 8, 12), "WAVE");
    assert.equal(data.readUInt32LE(40), data.length - 44);
    assert.ok(data.subarray(44).some(Boolean));
  }
  assert.equal(new Set([...task.cues, ...task.pads]).size, 12);
  const { answer } = db.prepare("SELECT answer FROM soundchecks WHERE id=?").get(task.puzzleId);
  const body = { phone, puzzleId: task.puzzleId, answer };
  await raw("send", body, null, 428);
  await raw("bind/send", body, 2, 428);
  await raw("bind/send", body, 1);
  await raw("bind/send", body, 1, 428);
  for (let i = 0; i < 5; i++) await raw("puzzle", { phone, mode: i % 2 ? "audio" : "image" });
  await raw("puzzle", { phone, mode: "audio" }, null, 429);
  await raw("puzzle", { phone }, null, 429);
});
test("SMS disabled without config", async (t) => {
  const { call } = await setup(t, false);
  assert.equal(aliyunSMS({}), undefined);
  assert.equal((await call("status")).enabled, false);
  await call("send", { phone }, null, 503);
});
test("bind is scoped, preserves owner, cannot replay or transfer to another account", async (t) => {
  const { call, db } = await setup(t);
  await call("bind/send", { phone }, null, 401);
  const { id } = await call("bind/send", { phone }, 1);
  await call("verify", { phone, id, code }, null, 400);
  await call("bind/verify", { phone, id, code }, 2, 400);
  assert.equal((await call("bind/verify", { phone, id, code }, 1)).id, 1);
  await call("bind/verify", { phone, id, code }, 1, 400);
  await call("send", { phone }, null, 429);
  db.exec("DELETE FROM sms_challenges");
  const next = await call("send", { phone: "+86" + phone });
  assert.equal((await call("verify", { phone, id: next.id, code })).id, 1);
  db.exec("DELETE FROM sms_challenges");
  const third = await call("bind/send", { phone }, 2);
  await call("bind/verify", { id: third.id, phone, code }, 2, 409);
  assert.ok(!db.serialize().includes(Buffer.from(phone)));
});
test("SMS login, expiry, invalid code budget and IP limit", async (t) => {
  const { call, db } = await setup(t);
  const { id } = await call("send", { phone });
  for (let i = 0; i < 5; i++)
    await call("verify", { phone, id, code: "222222" }, null, 400);
  await call("verify", { phone, id, code }, null, 400);
  const old = await call("send", { phone: "13000000002" });
  db.prepare("UPDATE sms_challenges SET created=created-301000 WHERE id=?").run(
    old.id,
  );
  await call("verify", { phone: "13000000002", id: old.id, code }, null, 400);
  // Undo the simulated expiry before counting today's sends. Near midnight
  // the five-minute rewind otherwise moves this challenge into yesterday.
  db.prepare("UPDATE sms_challenges SET created=created+301000 WHERE id=?").run(old.id);
  const signup = await call("send", { phone: "13000000003" });
  assert.equal(
    (await call("verify", { phone: "13000000003", id: signup.id, code })).id,
    3,
  );
  for (let i = 4; i <= 10; i++)
    await call("send", { phone: String(13000000000 + i) });
  await call("send", { phone: "13000000011" }, null, 429);
  await call("admin/metrics", undefined, null, 401);
  const report = await call("admin/metrics", undefined, 1);
  assert.equal(report.days[0].login, 1);
  assert.equal(report.days[0].blocked, 1);
});
test("metrics deduplicate users across sources", async (t) => {
  const { call } = await setup(t);
  for (const source of ["web", "ios"])
    await call("metrics/view", { device: randomUUID(), source }, 1);
  await call("metrics/view", { device: randomUUID(), source: "web" });
  const d = (await call("admin/metrics", undefined, 1)).days[0];
  assert.deepEqual([d.users, d.guests, d.pv, d.guestViews], [1, 1, 3, 1]);
  assert.equal(
    (await call("admin/metrics?source=ios", undefined, 1)).days[0].pv,
    1,
  );
});
test("music challenge gates both send routes, binds context and consumes attempts", async (t) => {
  const { db, raw, provider } = await setup(t);
  let sends = 0;
  provider.send = async () => {
    sends++;
  };
  async function solve() {
    const task = await raw("puzzle", { phone });
    assert.deepEqual(Object.keys(task).sort(), ["guide", "pads", "puzzleId"]);
    assert.equal(task.pads.length, 8);
    assert.ok(task.guide.startsWith("iVBOR"));
    return {
      phone,
      puzzleId: task.puzzleId,
      answer: db
        .prepare("SELECT answer FROM soundchecks WHERE id=?")
        .get(task.puzzleId).answer,
    };
  }
  await raw("send", { phone }, null, 428);
  await raw("bind/send", { phone }, 1, 428);
  const first = await solve();
  await raw("bind/send", first, 1, 428);
  await raw("send", { ...first, phone: "13000000002" }, null, 428);
  await raw("send", { ...first, answer: "0000" }, null, 428);
  await raw("send", first, null, 428);
  const second = await solve();
  db.exec("UPDATE soundchecks SET created=created-121000");
  await raw("send", second, null, 428);
  assert.equal(sends, 0);
  const third = await solve();
  const responses = await Promise.all([
    raw("send", third),
    raw("send", third, null, 428),
  ]);
  assert.ok(responses[0].id);
  assert.equal(sends, 1);
  for (let i = 0; i < 3; i++) await solve();
  await raw("puzzle", { phone }, null, 429);
});
