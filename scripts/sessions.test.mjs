import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import jwt from "jsonwebtoken";
import { createSessions } from "../server/sessions.ts";
const day = 86400000;
for (const [role, ios, idle, max] of [
  ["user", false, 30, 180],
  ["user", true, 90, 365],
  ["admin", false, 7, 30],
  ["artist", false, 14, 90],
  ["label", false, 14, 90],
]) {
  test(role + (ios ? " iOS" : " web") + " idle and absolute expiration", () => {
    let t = Date.now();
    const db = new Database(":memory:");
    const s = createSessions(db, () => t);
    const p = { role, userId: 1, username: "test", accountId: 2 };
    const token = s.issue(p, "test", ios);
    const other = s.issue(p, "test", ios);
    const valid = (x) => s.valid(jwt.verify(x, "test"), x);
    const start = t;
    t += (idle - 1) * day;
    assert.ok(valid(token));
    t += day;
    assert.ok(!valid(other));
    for (; t < start + max * day; t += day) assert.ok(valid(token));
    assert.ok(!valid(token));
    db.close();
  });
}
test("fresh password window, device logout and legacy revocation", () => {
  let t = Date.now();
  const db = new Database(":memory:");
  const s = createSessions(db, () => t);
  const p = { role: "admin", username: "test" };
  const token = s.issue(p, "test");
  const legacy = jwt.sign(p, "test", { expiresIn: "24h" });
  const a = jwt.verify(token, "test");
  assert.ok(s.recent(a.sid));
  t += 600000;
  assert.ok(!s.recent(a.sid));
  s.confirm(a.sid);
  assert.ok(s.recent(a.sid));
  s.others(a);
  assert.ok(s.valid(a, token));
  assert.ok(!s.valid(jwt.verify(legacy, "test"), legacy));
  s.revoke(a.sid);
  assert.ok(!s.valid(a, token));
  db.close();
});
