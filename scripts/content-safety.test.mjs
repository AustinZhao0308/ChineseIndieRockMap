import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { decision, aliyunScanner } from "../server/contentSafety.ts";
import { community } from "../server/community.ts";

test("Cloud response must be explicit and credentials are required when enabled", () => {
  assert.equal(aliyunScanner({}), undefined);
  assert.throws(() => aliyunScanner({ CATBEER_GREEN_ENABLED: "true" }));
  assert.equal(
    typeof aliyunScanner({
      CATBEER_GREEN_ENABLED: "true",
      CATBEER_GREEN_ECS_ROLE: "test",
    }),
    "function",
  );
  for (const riskLevel of ["none", "low", "medium", "high"])
    assert.equal(
      decision({ code: 200, requestId: "id", data: { riskLevel } }).risk,
      riskLevel,
    );
  for (const riskLevel of ["other", undefined])
    assert.throws(() =>
      decision({ code: 200, requestId: "id", data: { riskLevel } }),
    );
  assert.throws(() =>
    decision({ code: 500, requestId: "id", data: { riskLevel: "none" } }),
  );
});

async function fixture(t) {
  const app = express(),
    db = new Database(":memory:"),
    dir = mkdtempSync(join(tmpdir(), "irm-safety-"));
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,display_name,status);
 INSERT INTO users VALUES(1,'test','active');CREATE TABLE posts(id INTEGER PRIMARY KEY,content_type,status,published_at,source_name,title,summary,cover_image_url,body);
 CREATE TABLE bands(id INTEGER PRIMARY KEY,name,name_zh); CREATE TABLE venues(id INTEGER PRIMARY KEY,name,name_zh);
 CREATE TABLE featured_events(id INTEGER PRIMARY KEY,title,date_str,stops,status);
 CREATE TABLE releases(id INTEGER PRIMARY KEY,title,slug,status,band_id);
 CREATE TABLE accounts(id,display_name,status,account_type,username,logo_url);
 CREATE TABLE identity_directory(kind,id,name,city);
 CREATE TABLE identity_requests(user_id,kind,target,state);
 CREATE TABLE user_saved_posts(user_id,post_id);
 CREATE TABLE auth_identities(user_id,provider,provider_subject);
 INSERT INTO auth_identities VALUES(1,'phone','test');`);
  const next = (req, res, n) => {
    req.appUser = { userId: 1 };
    n();
  };
  const admin = (req, res, n) =>
    req.headers.authorization === "admin" ? n() : res.sendStatus(403);
  app.use(express.json());
  const f = { db, calls: [], risk: "none", imgRisk: "none" };
  const old = process.env.PUBLIC_SITE_ORIGIN;
  process.env.PUBLIC_SITE_ORIGIN = "https://example.test";
  try {
    community(
      app,
      db,
      { login: next, optional: next, admin: [admin], limit: next },
      join(dir, "uploads"),
      (x) => x,
      async (kind, value) => {
        f.calls.push(kind);
        if (f.risk === "error") throw Error("temporary");
        if (kind === "image") {
          f.url = f.base + new URL(value).pathname;
          f.downloaded = (await fetch(f.url)).status;
        }
        return {
          requestId: "test",
          risk: kind === "image" ? f.imgRisk : f.risk,
          label: "",
        };
      },
    );
  } finally {
    if (old === undefined) delete process.env.PUBLIC_SITE_ORIGIN;
    else process.env.PUBLIC_SITE_ORIGIN = old;
  }
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => {
    server.close();
    db.close();
    rmSync(dir, { force: true, recursive: true });
  });
  f.base = "http://127.0.0.1:" + server.address().port;
  f.pub = async (body = {}, status = 200) => {
    const r = await fetch(f.base + "/api/community/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "演出", nonce: randomUUID(), ...body }),
    });
    assert.equal(r.status, status);
    return r.json();
  };
  f.usage = async () =>
    (
      await fetch(f.base + "/api/moderation/usage", {
        headers: { authorization: "admin" },
      })
    ).json();
  return f;
}
test("Only safe posts and comments publish, keyword matches stay local", async (t) => {
  const f = await fixture(t);
  const post = await f.pub();
  assert.equal(post.state, "public");
  f.risk = "medium";
  assert.equal((await f.pub({ parent: post.id })).state, "pending");
  f.risk = "high";
  assert.equal((await f.pub({ quote: post.id })).state, "returned");
  f.risk = "error";
  assert.equal((await f.pub()).state, "pending");
  assert.equal(f.calls.length, 5);
  f.db.exec("INSERT INTO community_rules VALUES('演出','block')");
  await f.pub({}, 422);
  assert.equal(f.calls.length, 5);
  assert.equal((await fetch(f.base + "/api/moderation/usage")).status, 403);
  assert.equal((await f.usage()).units, 100);
});
test("Private media expires after scan, thumbnails and repeated images are not billed twice", async (t) => {
  const f = await fixture(t);
  const image = async (background) => ({
    image: (
      await sharp({
        create: { width: 32, height: 32, channels: 3, background },
      })
        .jpeg()
        .toBuffer()
    ).toString("base64"),
  });
  const red = await image("red"),
    nonce = randomUUID();
  const first = await f.pub({ nonce, images: [red] });
  assert.equal(first.state, "public");
  assert.equal(f.downloaded, 200);
  assert.equal((await fetch(f.url)).status, 404);
  assert.equal((await f.pub({ nonce, images: [red] })).id, first.id);
  f.imgRisk = "high";
  assert.equal(
    (await f.pub({ images: [red, await image("blue")] })).state,
    "returned",
  );
  assert.deepEqual(f.calls, ["text", "image", "text", "image"]);
  assert.equal((await f.usage()).units, 130);
  // A valid text reply with an unsafe attachment cannot become public.
  const reply = await f.pub({ parent: first.id, images: [await image("green")] });
  assert.equal(reply.state, "returned");
  assert.deepEqual(f.calls.slice(-2), ["text", "image"]);
  assert.equal((await f.usage()).units, 195);
  const page = await fetch(f.base + "/api/community/list/comments/" + first.id + "/0?sort=relevant");
  assert.deepEqual((await page.json()).items, []);
});
test("Monthly ceiling is reserved before concurrent calls, daily post caps apply", async (t) => {
  const f = await fixture(t);
  await f.pub();
  f.db.exec("UPDATE safety_usage SET units=499980");
  assert.equal((await f.usage()).warning, true);
  const rows = await Promise.all([f.pub(), f.pub()]);
  assert.deepEqual(rows.map((r) => r.state).sort(), ["pending", "public"]);
  assert.equal((await f.usage()).units, 500000);
  assert.equal(f.calls.length, 2);
  for (let i = 3; i < 20; i++) await f.pub();
  await f.pub({}, 429);
});
test("Daily service quota and keyword review never publish unchecked posts", async (t) => {
  const f = await fixture(t);
  f.db.exec("INSERT INTO community_rules VALUES('复核','review')");
  assert.equal((await f.pub({ text: "复核" })).state, "pending");
  assert.equal(f.calls.length, 0);
  f.db
    .exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<2000)
 INSERT INTO safety_usage(day,kind,units,subject) SELECT date('now','+8 hours'),'text',20,'test' FROM n`);
  assert.equal((await f.pub()).state, "pending");
  assert.equal(f.calls.length, 0);
});

test("Avatars only replace the current public image after successful review", async (t) => {
  const f = await fixture(t);
  const update = async (body, status = 200) => {
    const r = await fetch(f.base + "/api/account/avatar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, status);
    return (await r.json()).avatarUrl;
  };
  const pic = async (background) => ({
    image: (
      await sharp({
        create: { width: 380, height: 200, channels: 3, background },
      })
        .png()
        .toBuffer()
    ).toString("base64"),
  });
  await update({ image: "invalid" }, 422);
  await update({remove:true},409);
  await update({remove:true,...await pic("red")},400);
  const url = await update({...await pic("red"),remove:false});
  assert.deepEqual(f.calls, ["image"]);
  const r = await fetch(f.base + url);
  const meta = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height, meta.format], [320, 320, "jpeg"]);
  await f.pub();
  const current = async () =>
    (await (await fetch(f.base + "/api/community/list/latest/0/0")).json())
      .items[0].avatarUrl;
  assert.equal(await current(), url);
  f.imgRisk = "high";
  await update(await pic("blue"), 422);
  f.risk = "error";
  await update(await pic("yellow"), 503);
  assert.equal(await current(), url);
  f.imgRisk = f.risk = "none";
  const next = await update(await pic("green"));
  assert.equal((await fetch(f.base + url)).status, 404);
  assert.equal(await current(), next);
  assert.equal(await update({ remove: true }), null);
  assert.equal(await current(), null);
  assert.equal((await fetch(f.base + next)).status, 404);
});

test("Listener profiles, moderated edits, private music taste, scoped replies and notifications", async (t) => {
  const f = await fixture(t);
  f.db
    .exec(`INSERT INTO users VALUES(2,'乐迷乙','active'),(3,'乐迷丙','active');
 INSERT INTO bands(id,name) VALUES(15,'海边'); INSERT INTO org_follows(user_id,kind,target,created_at) VALUES(1,'band',15,CURRENT_TIMESTAMP);
 INSERT INTO featured_events VALUES(77,'海边音乐节','2020-01-01',NULL,'ended');INSERT INTO releases VALUES(11,'黑胶','vinyl','published',15);
 INSERT INTO conversations(user_id,text) VALUES(2,'原帖'),(3,'其他动态');
 INSERT INTO conversations(user_id,parent,text) VALUES(2,1,'先来');
 INSERT INTO community_actions VALUES(2,'follow',1);`);
  const call = async (path, body, status = 200) => {
    const r = await fetch(
      f.base + "/api/" + path,
      body
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {},
    );
    const text = await r.text();
    assert.equal(r.status, status, text.slice(0, 200));
    return JSON.parse(text);
  };
  const read = () => call("community/person/1");
  await call("community/attended", { id: 77, enabled: true });
  assert.equal((await call("community/attended")).items[0].id, 77);
  assert.equal((await read()).attended, undefined);
  await call("community/attended", { id: 77, enabled: false });
  assert.equal((await call("community/attended")).items.length, 0);
  f.db.exec("INSERT INTO listener_affiliations VALUES(1,'band',15)");
  assert.equal((await read()).identities[0].name, "海边");
  assert.deepEqual((await read()).bands, []);
  const profile = {
    name: "猫啤听众",
    bio: "看现场",
    city: "上海",
    genres: ["Indie Rock"],
    showBands: true,
  };
  await call("account/profile", profile);
  assert.equal((await read()).bands[0].id, 15);
  assert.equal((await read()).fans, 1);
  assert.equal((await call("community/people/fans/1")).items[0].id, 2);
  assert.equal(
    (await call("community/people/search/0?q=听众")).items.length,
    1,
  );
  f.risk = "high";
  await call("account/profile", { ...profile, name: "拒绝" }, 422);
  assert.equal((await read()).name, profile.name);
  await call("account/profile", { ...profile, genres: ["invalid genre"] }, 400);
  const pending = await f.pub({ mention: 2 });
  assert.equal(pending.state, "returned");
  assert.equal(
    f.db.prepare("select count(*) n from inbox where recipient=2").get().n,
    0,
  );
  f.risk = "none";
  await f.pub({ parent: 2, replyTo: 3 }, 400);
  await f.pub({ parent: 1, replyTo: 3, mention: 3 });
  assert.equal(
    (await call("community/list/comments/1/0")).items[0].replyName,
    "乐迷乙",
  );
  const replies = (await call("community/list/replies/1/0")).items;
  assert.equal(replies[0].parent, 1);
  assert.ok(replies[0].parentPreview);
  assert.ok((await call("community/list/originals/1/0")).items.every(i => !i.parent));
  assert.equal((await call("community/list/replies/1/" + replies[0].id)).items.length, 0);
  const pub = await f.pub({
    event: 77,
    record: 11,
    mention: 2,
    text: "分享黑胶",
  });
  assert.equal(
    (await call("community/list/search/0/0?q=黑胶")).items[0].id,
    pub.id,
  );
  assert.equal(
    (await call("community/list/record/11/0")).items[0].eventTitle,
    "海边音乐节",
  );
  assert.equal(
    (await call("community/list/event/77/0")).items[0].mention.name,
    "乐迷乙",
  );
  assert.equal(
    (await call("community/links?kind=record&q=黑胶")).items.length,
    1,
  );
  await call("community/action", { kind: "like", target: 1, enabled: true });
  assert.equal((await call("community/people/likes/1")).items[0].id, 1);
  const inbox = (await call("community/inbox")).items;
  assert.ok(inbox.some((n) => n.kind === "follow"));
  assert.ok(inbox.some((n) => n.kind === "returned"));
  assert.ok(!inbox.some((n) => n.kind === "mention"));
  await call("community/read", { through: inbox[0].id });
  assert.ok((await call("community/inbox")).items.every((n) => n.seen));
  assert.deepEqual(
    f.db
      .prepare("select kind from inbox where recipient=2 order by id")
      .all()
      .map((r) => r.kind),
    ["reply", "mention", "like"],
  );
  await call("community/action", { kind: "block", target: 2, enabled: true });
  await call("community/person/2", null, 404);
  assert.deepEqual((await call("community/list/replies/1/0")).items, []);
  await call("community/list/replies/2/0", null, 404);
  assert.equal(
    (await call("community/people/search/0?q=乐迷乙")).items.length,
    0,
  );
  assert.equal(
    (await call("community/list/event/77/0")).items[0].mention,
    null,
  );
  await f.pub({ mention: 2 }, 400);
});

test("profile counts and pages unclaimed organizations alongside people with overlapping IDs", async (t) => {
  const { base, db } = await fixture(t);
  db.exec(`INSERT INTO users VALUES(2,'同名','active');
    ALTER TABLE bands ADD COLUMN image_url;
    ALTER TABLE venues ADD COLUMN image_url;
    INSERT INTO bands VALUES(2,'同名','','/uploads/band.jpg');
    INSERT INTO venues VALUES(2,'同名','','/uploads/venue.webp');
    INSERT INTO accounts VALUES(2,'同名','active','label','label','/uploads/logo.png');
    INSERT INTO community_actions VALUES(1,'follow',2);
    INSERT INTO identity_directory VALUES('band',2,'同名',''),('venue',2,'同名',''),('label',2,'同名','');
    INSERT INTO org_follows(user_id,kind,target) VALUES(1,'venue',2),(1,'label',2),(1,'band',999);`);
  const read = async path => {
    const response = await fetch(base + "/api/community/" + path);
    assert.equal(response.status, 200);
    return response.json();
  };
  const profile = () => read("person/1");
  const page = offset => read("people/follows/1?includeOrganizations=1&offset=" + offset);
  assert.equal((await profile()).follows, 3);
  for (const following of [true, true]) {
    const response = await fetch(base + "/api/community/organizations/band/2", {
      method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({following}),
    });
    assert.equal(response.status, 200);
  }
  assert.equal((await profile()).follows, 4);
  assert.deepEqual((await page(0)).items.map(x => x.kind), ["band","label","user","venue"]);
  assert.deepEqual((await page(0)).items.map(x => x.avatarUrl),
    ["/map-thumbs/band.jpg","/map-thumbs/logo.png",null,"/map-thumbs/venue.webp"]);
  db.exec("UPDATE venues SET image_url='  ' WHERE id=2");
  assert.equal((await page(0)).items.find(x=>x.kind==="venue").avatarUrl,null);
  assert.equal((await read("people/follows/1")).items.length, 1);
  db.exec("INSERT INTO community_actions VALUES(1,'block',2)");
  assert.equal((await profile()).follows, 3);
  assert.equal((await page(0)).items.length, 3);
  for (let i = 3; i <= 40; i++) {
    db.prepare("INSERT INTO identity_directory VALUES('band',?,'同名','')").run(i);
    db.prepare("INSERT INTO org_follows(user_id,kind,target) VALUES(1,'band',?)").run(i);
  }
  const first = await page(0), last = await page(40);
  assert.equal(first.hasMore, true);
  assert.equal(last.hasMore, false);
  assert.equal(new Set([...first.items,...last.items].map(x=>x.kind+x.id)).size, 41);
  assert.equal((await profile()).follows, 41);
});

test("signed-in listeners can interact without a phone, standalone posts remain gated", async t => {
  const f = await fixture(t);
  const root = await f.pub();
  f.db.exec("DELETE FROM auth_identities");
  await f.pub({},403);
  const first = await f.pub({parent:root.id});
  assert.equal(first.state,"public");
  assert.equal((await f.pub({parent:root.id,replyTo:first.id})).state,"public");
  assert.equal((await f.pub({quote:root.id})).state,"public");
  await f.pub({quote:first.id},404);
  f.risk="high";
  assert.equal((await f.pub({parent:root.id})).state,"returned");
  for (const kind of ["like","repost","save"]) {
    for (const enabled of [true,true,false]) {
      const res = await fetch(f.base+"/api/community/action", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({kind,target:root.id,enabled})
      });
      assert.equal(res.status,200);
      const result=await res.json();
      assert.ok(result.ok);
      if(kind!=="save") assert.equal(result.count, Number(enabled) + Number(kind==="repost")); // The quote remains.
    }
  }
});
