import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type Database from "better-sqlite3";
import type { Express, RequestHandler } from "express";

type Kind = "text" | "image";
type Risk = "none" | "low" | "medium" | "high";
type Result = { risk: Risk; label: string; requestId: string };
export type Scanner = (kind: Kind, value: string) => Promise<Result>;
export function decision(body?: {
  code?: number;
  requestId?: string;
  data?: {
    riskLevel?: string;
    result?: { label?: string; riskLevel?: string }[];
  };
}): Result {
  const risk = body?.data?.riskLevel;
  if (
    body?.code !== 200 ||
    !body.requestId ||
    !(risk === "none" || risk === "low" || risk === "medium" || risk === "high")
  )
    throw Error("Invalid scan response");
  const results = body.data.result ?? [];
  if (
    results.some(
      (r) =>
        (r.riskLevel === "high" && risk !== "high") ||
        (r.riskLevel === "medium" && risk === "none"),
    )
  )
    throw Error("Inconsistent scan response");
  return {
    risk,
    requestId: body.requestId,
    label: results
      .map((r) => r.label)
      .filter(Boolean)
      .join(",")
      .slice(0, 100),
  };
}
export function aliyunScanner(env: NodeJS.ProcessEnv): Scanner | undefined {
  if (env.CATBEER_GREEN_ENABLED !== "true") return;
  const load = createRequire(import.meta.url);
  const {
    default: Client,
    TextModerationPlusRequest,
    ImageModerationRequest,
  } = load(
    "@alicloud/green20220302",
  ) as typeof import("@alicloud/green20220302");
  const { default: Credential, Config } = load(
    "@alicloud/credentials",
  ) as typeof import("@alicloud/credentials");
  const { $OpenApiUtil } = load(
    "@alicloud/openapi-core",
  ) as typeof import("@alicloud/openapi-core");
  const roleName = env.CATBEER_GREEN_ECS_ROLE;
  if (!roleName && !(env.CATBEER_GREEN_KEY_ID && env.CATBEER_GREEN_KEY_SECRET))
    throw Error("Missing content safety credentials");
  const client = new Client(
    new $OpenApiUtil.Config({
      ...(roleName
        ? {
            credential: new Credential(
              new Config({
                type: "ecs_ram_role",
                roleName,
                disableIMDSv1: true,
              }),
            ),
          }
        : {
            accessKeyId: env.CATBEER_GREEN_KEY_ID,
            accessKeySecret: env.CATBEER_GREEN_KEY_SECRET,
            securityToken: env.CATBEER_GREEN_TOKEN,
          }),
      endpoint: "green-cip.cn-shanghai.aliyuncs.com",
      regionId: "cn-shanghai",
      connectTimeout: 3000,
      readTimeout: 10000,
    }),
  );
  return async (kind, value) => {
    const response =
      kind === "text"
        ? await client.textModerationPlus(
            new TextModerationPlusRequest({
              service: "ugc_moderation_byllm_pro",
              serviceParameters: JSON.stringify({ content: value }),
            }),
          )
        : await client.imageModeration(
            new ImageModerationRequest({
              service: "postImageCheckByVL",
              serviceParameters: JSON.stringify({ imageUrl: value }),
            }),
          );
    return decision(response.body);
  };
}

// Integer units of 0.0001 yuan. Count every attempt, including uncertain timeouts.
const price = { text: 20, image: 45 },
  limits = { text: 2000, image: 500 },
  budget = 500000;
export function contentSafety(
  app: Express,
  db: Database.Database,
  admin: RequestHandler[],
  scanner?: Scanner,
  origin = process.env.PUBLIC_SITE_ORIGIN,
) {
  if (
    scanner &&
    (!origin ||
      new URL(origin).protocol !== "https:" ||
      new URL(origin).origin !== origin)
  )
    throw Error("Set PUBLIC_SITE_ORIGIN to a fixed HTTPS origin");
  db.exec(`CREATE TABLE IF NOT EXISTS safety_usage(id INTEGER PRIMARY KEY, day TEXT, kind TEXT, units INTEGER, subject TEXT, risk TEXT DEFAULT 'error',label TEXT,request TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
 UPDATE safety_usage SET risk='error' WHERE risk='running';
 CREATE INDEX IF NOT EXISTS safety_day ON safety_usage(day,kind);
 CREATE TABLE IF NOT EXISTS safety_cache(hash TEXT PRIMARY KEY,expires INTEGER);`);
  const day = () => new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  const summary = db.prepare(
    `SELECT coalesce(sum(units),0) units, count(*) FILTER(WHERE day=@day AND kind='text') text,count(*) FILTER(WHERE day=@day AND kind='image') image FROM safety_usage WHERE day>=substr(@day,1,7)||'-01' AND day<=@day`,
  );
  const reserve = db.transaction((kind: Kind, subject: string) => {
    const today = day(),
      usage = summary.get({ day: today }) as any;
    if (usage[kind] >= limits[kind] || usage.units + price[kind] > budget)
      return;
    return db
      .prepare(
        "INSERT INTO safety_usage(day,kind,units,subject,risk) VALUES(?,?,?,?,'running')",
      )
      .run(today, kind, price[kind], subject).lastInsertRowid;
  });
  app.get("/api/moderation/usage", ...admin, (_req, res) => {
    const usage = summary.get({ day: day() }) as any;
    res
      .set("Cache-Control", "no-store")
      .json({
        enabled: !!scanner,
        ...usage,
        limits,
        budget: budget / 10000,
        warning: usage.units >= 300000,
        records: db
          .prepare(
            "SELECT id,created,kind,subject,risk,label,request FROM safety_usage ORDER BY id DESC LIMIT 50",
          )
          .all(),
      });
  });
  // Non-enumerable, one-file capability, removed immediately after detection.
  const temporary = new Map<string, { data: Buffer; expires: number }>();
  app.get("/api/safety-media/:key", (req, res) => {
    const file = temporary.get(req.params.key);
    res.set("Cache-Control", "private, no-store");
    if (!file || file.expires <= Date.now()) return res.sendStatus(404);
    const mime =
      file.data[0] === 0xff
        ? "image/jpeg"
        : file.data[0] === 0x89
          ? "image/png"
          : "image/webp";
    res.type(mime).send(file.data);
  });
  async function inspect(kind: Kind, input: Buffer | string, subject: string) {
    const hash =
      kind === "image"
        ? createHash("sha256")
            .update("postImageCheckByVL:v1:")
            .update(input)
            .digest("hex")
        : "";
    if (
      hash &&
      db
        .prepare(
          "SELECT 1 FROM safety_cache WHERE hash=? AND expires>unixepoch()",
        )
        .get(hash)
    )
      return "";
    for (let i = 0; i < 2; i++) {
      const id = reserve.immediate(kind, subject);
      if (!id) return "审核额度已达上限";
      const key =
        randomUUID() +
        (Buffer.isBuffer(input) && input[0] === 0x89
          ? ".png"
          : Buffer.isBuffer(input) && input[0] !== 0xff
            ? ".webp"
            : ".jpg");
      if (Buffer.isBuffer(input))
        temporary.set(key, { data: input, expires: Date.now() + 30000 });
      try {
        const result = await scanner!(
          kind,
          typeof input === "string"
            ? input
            : origin + "/api/safety-media/" + key,
        );
        db.prepare(
          "UPDATE safety_usage SET risk=?,label=?,request=? WHERE id=?",
        ).run(result.risk, result.label, result.requestId, id);
        if (result.risk !== "none")
          return (
            (result.risk === "high" ? "高风险" : "待复核") +
            " · " +
            (kind === "image" ? "图片" : "文字")
          );
        if (hash) {
          db.prepare(
            "DELETE FROM safety_cache WHERE expires<=unixepoch()",
          ).run();
          db.prepare(
            "INSERT OR REPLACE INTO safety_cache VALUES(?,unixepoch()+86400)",
          ).run(hash);
        }
        return "";
      } catch (err: any) {
        db.prepare("UPDATE safety_usage SET risk='error' WHERE id=?").run(id);
        if (i || [400, 401, 403, 429].includes(err?.statusCode))
          return "自动审核异常";
      } finally {
        temporary.delete(key);
      }
    }
    return "自动审核异常";
  }
  // Reserve a slot for the whole review, including all images. Hand the
  // released slot directly to the oldest waiter so later arrivals cannot jump it.
  let running = 0;
  const waiting = new Set<() => void>();
  async function acquire() {
    if (running < 4) { running++; return true; }
    if (waiting.size >= 100) return false;
    return new Promise<boolean>((resolve) => {
      const take = () => { clearTimeout(timeout); resolve(true); };
      const timeout = setTimeout(() => {
        waiting.delete(take);
        resolve(false);
      }, 60_000);
      timeout.unref();
      waiting.add(take);
    });
  }
  function release() {
    const next = waiting.values().next().value;
    if (next) { waiting.delete(next); next(); }
    else running--;
  }

  return {
    enabled: !!scanner,
    async review(
      subject: string,
      text: string,
      files: () => AsyncIterable<Buffer>,
    ) {
      if (!scanner || !(await acquire())) return "等待人工复核";
      try {
        const chars = Array.from(text);
        for (let i = 0; i < chars.length; i += 600) {
          const reason = await inspect(
            "text",
            chars.slice(i, i + 600).join(""),
            subject,
          );
          if (reason) return reason;
        }
        for await (const file of files()) {
          const reason = await inspect("image", file, subject);
          if (reason) return reason;
        }
        return "";
      } catch {
        return "自动审核异常";
      } finally {
        release();
      }
    },
  };
}
