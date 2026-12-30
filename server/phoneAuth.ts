import { soundcheck } from "./soundcheck";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type Database from "better-sqlite3";
import type { Express, RequestHandler } from "express";

type Provider = {
  send(phone: string, id: string, bind: boolean): Promise<void>;
  check(phone: string, id: string, code: string): Promise<boolean>;
};
const requireModule = createRequire(import.meta.url);
export function aliyunSMS(env: NodeJS.ProcessEnv): Provider | undefined {
  const {
    ALIBABA_CLOUD_ACCESS_KEY_ID: accessKeyId,
    ALIBABA_CLOUD_ACCESS_KEY_SECRET: accessKeySecret,
    CATBEER_SMS_ECS_ROLE: roleName,
    CATBEER_SMS_SIGN: signName,
    CATBEER_SMS_TEMPLATE: templateCode,
    CATBEER_SMS_SCHEME: schemeName,
  } = env;
  if (
    env.CATBEER_SMS_ENABLED !== "true" ||
    (!roleName && (!accessKeyId || !accessKeySecret)) ||
    !signName ||
    !templateCode
  )
    return;
  const {
    default: Client,
    SendSmsVerifyCodeRequest,
    CheckSmsVerifyCodeRequest,
  } = requireModule(
    "@alicloud/dypnsapi20170525",
  ) as typeof import("@alicloud/dypnsapi20170525");
  const { $OpenApiUtil } = requireModule(
    "@alicloud/openapi-core",
  ) as typeof import("@alicloud/openapi-core");
  const { default: Credential, Config } = requireModule("@alicloud/credentials") as typeof import("@alicloud/credentials");
  const credentials = roleName
    ? { credential: new Credential(new Config({type:"ecs_ram_role",roleName,disableIMDSv1:true})) }
    : { accessKeyId,accessKeySecret,securityToken:env.ALIBABA_CLOUD_SECURITY_TOKEN };
  const client = new Client(
    new $OpenApiUtil.Config({
      ...credentials,
      endpoint: "dypnsapi.aliyuncs.com",
      connectTimeout: 3500,
      readTimeout: 6000,
    }),
  );
  const args = (phoneNumber: string, outId: string) => ({
    phoneNumber,
    outId,
    countryCode: "86",
    schemeName: schemeName || undefined,
  });
  return {
    async send(phone, id, bind) {
      const { body } = await client.sendSmsVerifyCode(
        new SendSmsVerifyCodeRequest({
          ...args(phone, id),
          signName,
          autoRetry: 0,
          templateCode: bind
            ? env.CATBEER_SMS_BIND_TEMPLATE || "100004"
            : templateCode,
          templateParam: JSON.stringify({ code: "##code##", min: "5" }),
          codeLength: 6,
          codeType: 1,
          validTime: 300,
          interval: 60,
          duplicatePolicy: 1,
          returnVerifyCode: false,
        }),
      );
      if (!body?.success || body.code !== "OK")
        throw new Error("SMS unavailable");
    },
    async check(phone, id, verifyCode) {
      const { body } = await client.checkSmsVerifyCode(
        new CheckSmsVerifyCodeRequest({ ...args(phone, id), verifyCode }),
      );
      return (
        body?.success === true &&
        body.code === "OK" &&
        body.model?.verifyResult === "PASS"
      );
    },
  };
}

// A challenge is reserved (0), ready (1), under verification (2), then consumed (-1).
type Options = {
  metric?: (source: string, event: string) => void;
  provider?: Provider;
  secret?: string;
  login: RequestHandler;
  session: (
    id: number,
    req: import("express").Request,
    bind: boolean,
  ) => unknown;
};
export function phoneAuth(
  app: Express,
  db: Database.Database,
  options: Options,
) {
  const { provider, secret } = options;
  const enabled = !!provider && !!secret && Buffer.byteLength(secret) >= 32;
  app.use("/api/auth/phone", (_, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  app.get("/api/auth/phone/status", (_, res) => res.json({ enabled }));
  db.exec(`
 CREATE UNIQUE INDEX IF NOT EXISTS single_phone ON auth_identities(user_id) WHERE provider='phone';
 CREATE TABLE IF NOT EXISTS sms_challenges(id TEXT PRIMARY KEY,subject TEXT NOT NULL,owner INTEGER NOT NULL,ip TEXT NOT NULL,created INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,ready INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS sms_created ON sms_challenges(created);
 CREATE INDEX IF NOT EXISTS sms_subject ON sms_challenges(subject,created);
 CREATE INDEX IF NOT EXISTS sms_ip ON sms_challenges(ip,created);`);
  const active = db.prepare(
    "SELECT 1 FROM users WHERE id=? AND status='active'",
  );
  const bound = db.prepare(
    "SELECT 1 FROM auth_identities WHERE provider='phone' AND user_id=?",
  );
  const existing = db.prepare(
    "SELECT user_id FROM auth_identities WHERE provider='phone' AND provider_subject=?",
  );
  const digest = (s: string) =>
    createHmac("sha256", secret!).update(s).digest("hex");
  const reserve = db.transaction(
    (id: string, subject: string, owner: number, ip: string, now: number) => {
      const day = Math.floor((now + 28800000) / 86400000) * 86400000 - 28800000;
      db.prepare("DELETE FROM sms_challenges WHERE created<=?").run(
        Math.min(day - 1, now - 300000),
      );
      const limit = db
        .prepare(
          `SELECT 1 WHERE
 (SELECT count(*) FROM sms_challenges WHERE created>=?)>=100 OR
 (SELECT count(*) FROM sms_challenges WHERE ip=? AND created>=?)>=10 OR
 (SELECT count(*) FROM sms_challenges WHERE subject=? AND created>=?)>=5 OR
 EXISTS(SELECT 1 FROM sms_challenges WHERE subject=? AND created>?)`,
        )
        .get(day, ip, day, subject, day, subject, now - 60000);
      if (limit) return false;
      db.prepare("UPDATE sms_challenges SET ready=-1 WHERE subject=?").run(
        subject,
      );
      db.prepare(
        "INSERT INTO sms_challenges(id,subject,owner,ip,created) VALUES(?,?,?,?,?)",
      ).run(id, subject, owner, ip, now);
      return true;
    },
  );
  const puzzle = soundcheck(db);
  const handler =
    (step: string, bind: boolean): RequestHandler =>
    async (req, res) => {
      const count = (event: string) =>
        options.metric?.(req.body?.source, event);
      const owner = bind ? (req as any).appUser.userId : 0;
      if (!enabled || !provider)
        return res
          .status(503)
          .json({ error: "短信验证暂未开通，请使用其他登录方式。" });
      const number =
        typeof req.body?.phone === "string"
          ? req.body.phone.trim().replace(/^\+86/, "")
          : "";
      if (!/^1[3-9]\d{9}$/.test(number))
        return res.status(400).json({ error: "请输入中国大陆手机号。" });
      const subject = digest("phone:+86" + number);
      const invalid = () =>
        res.status(400).json({ error: "验证码错误或已过期，请重新核对。" });
      const conflict = () =>
        res
          .status(409)
          .json({ error: "手机号或账号已绑定，请使用原账号登录。" });
      if (step !== "verify") {
        if (bind && bound.get(owner)) return conflict();
        const ip = digest("ip:" + req.ip);
        if (step === "puzzle") {
          const task = await puzzle.create(subject, owner, ip, req.body?.mode === "audio");
          if (!task) {
            count("puzzleLimited");
            return res
              .status(429)
              .json({ error: "人机验证次数过多，请 5 分钟后再试。" });
          }
          count("puzzleIssued");
          return res.json(task);
        }
        if (
          !puzzle.check(req.body.puzzleId, req.body.answer, subject, owner, ip)
        ) {
          count("puzzleFailed");
          return res
            .status(428)
            .json({ error: "点击顺序有误或人机验证已过期，请重新验证。" });
        }
        count("puzzlePassed");
        const id = randomUUID();
        if (!reserve.immediate(id, subject, owner, ip, Date.now())) {
          count("blocked");
          return res.status(429).json({ error: "发送次数过多，请稍后再试。" });
        }
        try {
          await provider.send(number, id, bind);
        } catch {
          count("failed");
          return res.status(503).json({ error: "短信发送失败，请稍后重试。" });
        }
        count("sent");
        if (
          !db
            .prepare("UPDATE sms_challenges SET ready=1 WHERE id=? AND ready=0")
            .run(id).changes
        )
          return invalid();
        return res.json({ id, expiresIn: 300 });
      }
      const { id, code } = req.body || {};
      if (
        typeof id !== "string" ||
        id.length !== 36 ||
        typeof code !== "string" ||
        !/^\d{6}$/.test(code)
      )
        return invalid();
      const claim = db
        .prepare(
          "UPDATE sms_challenges SET attempts=attempts+1,ready=2 WHERE id=? AND subject=? AND owner=? AND ready=1 AND attempts<5 AND created>? RETURNING id",
        )
        .get(id, subject, owner, Date.now() - 300000) as
        | { id: string }
        | undefined;
      if (!claim) return invalid();
      let pass = false;
      try {
        pass = await provider.check(number, id, code);
      } catch {
        db.prepare(
          "UPDATE sms_challenges SET ready=1 WHERE id=? AND ready=2",
        ).run(id);
        return res
          .status(503)
          .json({ error: "验证服务暂不可用，请稍后重试。" });
      }
      if (!pass) {
        count("invalid");
        db.prepare(
          "UPDATE sms_challenges SET ready=1 WHERE id=? AND ready=2",
        ).run(id);
        return invalid();
      }
      const result = db
        .transaction(() => {
          if (
            !db
              .prepare(
                "UPDATE sms_challenges SET ready=-1 WHERE id=? AND ready=2 AND created>?",
              )
              .run(id, Date.now() - 300000).changes
          )
            return null;
          const identity = existing.get(subject) as
            | { user_id: number }
            | undefined;
          if (bind && (identity || !active.get(owner) || bound.get(owner)))
            return false;
          if (identity && !active.get(identity.user_id)) return null;
          const user =
            owner ||
            identity?.user_id ||
            Number(
              db
                .prepare("INSERT INTO users(display_name) VALUES (?)")
                .run("猫啤乐迷" + randomUUID().slice(0, 6)).lastInsertRowid,
            );
          if (!identity)
            db.prepare(
              "INSERT INTO auth_identities(user_id,provider,provider_subject) VALUES(?,'phone',?)",
            ).run(user, subject);
          if (!owner && !identity) count("registered");
          count(bind ? "bound" : "login");
          return options.session(user, req, bind);
        })
        .immediate();
      if (result === false) return conflict();
      return result ? res.json(result) : invalid();
    };
  const safe = (step: string, bind: boolean): RequestHandler => {
    const run = handler(step, bind);
    return (req, res, next) => {
      Promise.resolve(run(req, res, next)).catch(next);
    };
  };
  for (const step of ["puzzle", "send", "verify"]) {
    app.post("/api/auth/phone/" + step, safe(step, false));
    app.post("/api/auth/phone/bind/" + step, options.login, safe(step, true));
  }
}
