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
 INSERT INTO users VALUES(1,'test','active');CREATE TABLE posts(id INTEGER PRIMARY KEY,content_type,status,published_at,source_name,title,summary,cover_image_url);
 CREATE TABLE bands(id INTEGER PRIMARY KEY,name);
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
