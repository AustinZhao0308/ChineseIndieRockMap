import { createHmac } from "node:crypto";
import type Database from "better-sqlite3";
import type { Express, RequestHandler } from "express";
const day = 86400000;
const date = (time = Date.now()) =>
  new Date(time + 8 * 3600000).toISOString().slice(0, 10);
export function metrics(
  app: Express,
  db: Database.Database,
  secret: string,
  optional: RequestHandler,
  admin: RequestHandler[],
  limit: RequestHandler,
) {
  db.exec(`
 CREATE TABLE IF NOT EXISTS daily_sms(day TEXT,source TEXT,event TEXT,n INTEGER,PRIMARY KEY(day,source,event));
 CREATE TABLE IF NOT EXISTS daily_reads(day TEXT,source TEXT,n INTEGER,PRIMARY KEY(day,source));
 CREATE TABLE IF NOT EXISTS daily_views(day TEXT,source TEXT,visitor TEXT,signed INTEGER,views INTEGER, PRIMARY KEY(day,source,visitor));
 `);
  const sms = db.prepare(
    "INSERT INTO daily_sms VALUES(?,?,?,1) ON CONFLICT(day,source,event) DO UPDATE SET n=n+1",
  );
  const read = db.prepare("INSERT INTO daily_reads VALUES(?,?,1) ON CONFLICT(day,source) DO UPDATE SET n=n+1");
  const visit = db.prepare(
    "INSERT INTO daily_views VALUES(?,?,?,?,1) ON CONFLICT(day,source,visitor) DO UPDATE SET views=views+1",
  );
  let last = "";
  app.post("/api/metrics/view", limit, optional, (req, res) => {
    const { source, device } = req.body || {};
    if (
      !["ios", "web"].includes(source) ||
      typeof device !== "string" ||
      !/^[-a-f0-9]{36}$/i.test(device)
    )
      return res.sendStatus(400);
    const today = date();
    if (today !== last) {
      for (const table of ["daily_sms", "daily_views", "daily_reads"])
        db.prepare("DELETE FROM " + table + " WHERE day<?").run(
          date(Date.now() - 90 * day),
        );
      last = today;
    }
    const user = (req as any).appUser?.userId;
    const visitor = createHmac("sha256", secret)
      .update(today + (user ? "user:" + user : "guest:" + source + device))
      .digest("hex");
    if(req.body.event==="article") {
      read.run(today,source);
      // Web routes already count a page view. iOS detail opens are extra views.
      if(source==="web")return res.json({ok:true});
    }
    visit.run(today, source, visitor, user ? 1 : 0);
    res.json({ ok: true });
  });
  app.get("/api/admin/metrics", ...admin, (req, res) => {
    const src =
      req.query.source === "ios"
        ? "ios"
        : req.query.source === "web"
          ? "web"
          : "all";
    const start = date(Date.now() - 30 * day);
    const views = db
      .prepare(
        `SELECT day,count(distinct case when signed=1 then visitor end) users,
 sum(1-signed) guests,sum(views) pv,sum(views*(1-signed)) guestViews
 FROM daily_views WHERE day>=? AND (?='all' OR source=?) GROUP BY day`,
      )
      .all(start, src, src) as any[];
    const reads = db.prepare("SELECT day,sum(n) reads FROM daily_reads WHERE day>=? AND (?='all' OR source=?) GROUP BY day").all(start,src,src) as any[];
    const events = db
      .prepare(
        "SELECT day,event,sum(n) n FROM daily_sms WHERE day>=? AND (?='all' OR source=?) GROUP BY day,event",
      )
      .all(start, src, src) as any[];
    const sent = db.prepare(
      "SELECT coalesce(sum(n),0) n FROM daily_sms WHERE event='sent' AND day>=?",
    );
    const total = (from: string) => (sent.get(from) as { n: number }).n;
    const days = Array.from({ length: 30 }, (_, i) => {
      const d = date(Date.now() - i * day);
      return {
        day: d,
        ...reads.find((v) => v.day === d),
        ...views.find((v) => v.day === d),
        ...Object.fromEntries(
          events.filter((e) => e.day === d).map((e) => [e.event, e.n]),
        ),
      };
    });
    res
      .set("Cache-Control", "no-store")
      .json({ days, today: total(date()), month: total(date().slice(0, 7)) });
  });
  const daily = db.prepare(
    "SELECT source, views FROM daily_views WHERE day=? AND source IN ('web','ios') AND signed=1 AND visitor=?",
  );
  function activity(user: number) {
    let days = 0,
      web = 0,
      ios = 0;
    const now = Date.now();
    for (let i = 0; i < 7; i++) {
      const d = date(now - i * day);
      const visitor = createHmac("sha256", secret)
        .update(d + "user:" + user)
        .digest("hex");
      const rows = daily.all(d, visitor) as { source: string; views: number }[];
      if (rows.length) days++;
      for (const row of rows)
        if (row.source === "ios") ios += row.views;
        else web += row.views;
    }
    return { days, web, ios };
  }
  const record = (source: string, event: string) =>
    sms.run(date(), source === "ios" ? "ios" : "web", event);
  return Object.assign(record, { activity });
}
