import { CapStore, check, numberIn, dateInput, iso, day, field, picture, receipt, orderQuery } from "./capStore";
import type { CapStats, CapVariant } from "../src/lib/caps";

export function saveProduct(store: CapStore, b: any, actor: string, scope: number | null) {
  const { kind } = b;
  check(kind === "ticket" || kind === "physical", "请选择商品类型");
  const name = field(b.name, "商品名", 80),
    price = numberIn(b.price, 150, 1000000);
  const description = field(b.description, "商品描述", 1000, 0);
  check(typeof b.active === "boolean", "请选择上架状态");
  check(!scope || (!b.id && kind === "ticket"), "厂牌仅可提交旗下演出赠票，由管理员审核上架", 403);
  const active = !scope && b.active;
  const start = dateInput(b.startsAt),
    end = dateInput(b.endsAt),
    cutoff = kind === "ticket" ? dateInput(b.cancelUntil) : "";
  check(!end || !start || end > start, "兑换结束时间须晚于开始时间");
  let label = b.labelId == null ? null : numberIn(b.labelId),
    eventId = null,
    stop = null;
  if (kind === "ticket") {
    if (b.eventId) {
      eventId = numberIn(b.eventId);
      stop = field(b.stop, "演出场次", 300);
      const info = store.show(eventId, stop);
      check(info, "请选择已有的演出场次");
      label = info.show.labelId;
      check(!scope || label === scope, "只能管理自己的演出", 403);
      if (active || scope) {
        check(info.status === "open" && info.show.date > iso(), "请选择未开始的有效场次");
        check(
          (!start || start < info.show.date) &&
            (!end || end <= info.show.date) &&
            (!cutoff || cutoff <= info.show.date),
          "兑换和退票时间不能晚于开演时间",
        );
      }
    } else check(!active && !scope, "上架前请绑定具体场次");
  }
  if (label)
    check(
      store.row("SELECT 1 FROM accounts WHERE id=? AND account_type='label' AND status='active'", label),
      "请选择有效厂牌",
    );
  check(Array.isArray(b.variants) && b.variants.length >= 1 && b.variants.length <= 30, "请填写规格及库存");
  const variants: CapVariant[] = b.variants.map((v: any) => ({
    name: field(v?.name, "规格名", 30),
    stock: numberIn(v.stock, 0, 100000),
  }));
  check(kind !== "ticket" || variants.length === 1, "赠票限一种规格");
  const names = new Set(variants.map((v) => v.name));
  check(names.size === variants.length, "规格名重复");
  const args = [
    name,
    kind,
    price,
    description,
    scope ? "" : picture(b.image),
    label,
    eventId,
    stop,
    start,
    end,
    cutoff,
    kind === "ticket" ? 1 : numberIn(b.limit, 1, 100),
    active ? 1 : 0,
    kind === "physical" ? field(b.pickup, "自提信息", 200, 0) : "",
  ];
  let id: number;
  if (b.id != null) {
    id = numberIn(b.id);
    const old = store.row("SELECT * FROM cap_products WHERE id=?", id);
    check(old && old.version === b.version, "库存或商品信息有更新，请刷新后重新操作", 409);
    check(kind === old.kind, "无法更改商品类型");
    if (store.row("SELECT 1 FROM cap_orders WHERE product_id=? LIMIT 1", id)) {
      check(
        eventId === old.event_id && stop === old.stop && label === old.label_id,
        "已有订单的商品无法变更场次或所属厂牌",
      );
      const saved = store.rows("SELECT name FROM cap_stock WHERE product_id=?", id);
      check(saved.length === names.size && saved.every((v) => names.has(v.name)), "已有订单的商品请保留原规格名");
    }
    store.run(
      `UPDATE cap_products SET name=?,kind=?,price=?,description=?,image=?,label_id=?,event_id=?,stop=?,starts=?,ends=?,
      cutoff=?,max_each=?,active=?,pickup=?,version=version+1 WHERE id=?`,
      ...args,
      id,
    );
    if (old.event_id !== eventId || old.stop !== stop || !active) {
      store.run("UPDATE cap_products SET notified=0 WHERE id=?", id);
      store.run("DELETE FROM cap_alerts WHERE product_id=?", id);
    }
    store.run("DELETE FROM cap_stock WHERE product_id=?", id);
  } else {
    id = Number(
      store.run(
        `INSERT INTO cap_products(name,kind,price,description,image,label_id,event_id,stop,starts,ends,cutoff,max_each,active,pickup)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ...args,
      ).lastInsertRowid,
    );
  }
  for (const v of variants) store.run("INSERT INTO cap_stock VALUES(?,?,?)", id, v.name, v.stock);

  store.audit(actor, scope ? "propose" : active ? "publish" : "draft", id, name);
  notifyFollowers(store, id);
}

function notifyFollowers(store: CapStore, productId: number) {
  const p = store.row(
    "SELECT * FROM cap_products WHERE id=? AND active AND NOT notified AND kind='ticket'",
    productId,
  );
  if (!p) return;
  const info = store.show(p.event_id, p.stop);
  if (
    !info ||
    info.status !== "open" ||
    info.show.date <= iso() ||
    info.show.labelId !== p.label_id ||
    p.starts > iso() ||
    (p.ends && p.ends <= iso())
  )
    return;
  if (!store.row("SELECT 1 FROM cap_stock WHERE product_id=? AND stock>0", productId)) return;
  const bands = JSON.stringify(info.bandIds);
  store.run(
    `INSERT OR IGNORE INTO cap_alerts(user_id,product_id,text,created_at)
    SELECT f.user_id,?,?,? FROM org_follows f JOIN users u ON u.id=f.user_id
    LEFT JOIN cap_accounts a ON a.user_id=u.id
    WHERE u.status='active' AND coalesce(a.reminders,1)=1 AND f.kind='band'
      AND f.target IN (SELECT value FROM json_each(?))`,
    productId,
    info.show.title + " · " + info.show.place + " 赠票已上架",
    iso(),
    bands,
  );
  store.run("UPDATE cap_products SET notified=1 WHERE id=?", productId);
}

// Reconcile even when the server was offline at opening time. Never award
// attendance merely for claiming a ticket. An explicitly cancelled show also
// refunds tickets that have already been handed out by staff.
export function settle(store: CapStore) {
  const now = iso();
  store.run("DELETE FROM cap_repeats WHERE day<?", day(Date.now() - 30 * 86400000));
  for (const e of store.rows("SELECT event_id FROM cap_changed")) {
    for (const p of store.rows("SELECT * FROM cap_products WHERE event_id=?", e.event_id)) {
      const info = store.show(e.event_id, p.stop);
      if (!info || info.status === "cancelled" || info.show.labelId !== p.label_id) {
        const reason = !info ? "场次已移除" : info.status === "cancelled" ? "演出已取消" : "主办厂牌变更";
        for (const r of store.rows(
          orderQuery + " WHERE o.product_id=? AND o.status IN ('pending','fulfilled','expired')",
          p.id,
        )) {
          const order = store.order(r);
          // Removing old archive entries must not refund tickets already used.
          if (
            info?.status === "cancelled" ||
            (order.status !== "expired" && (order.status === "pending" || order.show!.date > now))
          ) {
            store.refund(order, reason, "system");
          }
        }
        store.run("UPDATE cap_products SET active=0,version=version+1 WHERE id=?", p.id);
        store.run("DELETE FROM cap_alerts WHERE product_id=?", p.id);
      } else {
        const show = info.show;
        const paused = info.status === "postponed";
        // Keep the policy agreed to at checkout. A later edit to the product
        // must not silently shorten an existing customer's cancellation window.
        store.run(
          `UPDATE cap_orders SET show=?,
          cutoff=CASE WHEN ? THEN ''
            WHEN cutoff='' OR cutoff=json_extract(show,'$.date') THEN ?
            ELSE min(cutoff,?) END,
          note=CASE WHEN ? AND status='pending' THEN '演出延期，可取消兑换并退回瓶盖'
            WHEN ? THEN '演出延期，请联系管理员确认新时间' ELSE '' END
          WHERE product_id=? AND status IN ('pending','fulfilled')`,
          JSON.stringify(show),
          +paused,
          show.date,
          show.date,
          +paused,
          +paused,
          p.id,
        );
        store.run(
          "UPDATE cap_alerts SET text=? WHERE product_id=?",
          show.title + " · " + show.place + " 赠票已上架",
          p.id,
        );
        if (info.status === "ended")
          store.run(
            "UPDATE cap_orders SET status='expired',updated_at=? WHERE product_id=? AND status='pending'",
            now,
            p.id,
          );
      }
    }
    store.run("DELETE FROM cap_changed WHERE event_id=?", e.event_id);
  }
  for (const { id } of store.rows(
    `SELECT id FROM cap_products WHERE active AND kind='ticket' AND NOT notified AND starts<=? AND (ends='' OR ends>?)`,
    now,
    now,
  ))
    notifyFollowers(store, id);
  store.run(
    `UPDATE cap_orders SET status='expired',updated_at=? WHERE kind='ticket' AND status='pending'
    AND cutoff!='' AND json_extract(show,'$.date')<=?`,
    now,
    iso(Date.now() - 86400000),
  );
}

export function changeOrder(store: CapStore, id: number, actor: string, scope: number | null, b: any) {
  const o = store.getOrder(id);
  check(
    !scope ||
      (b.action === "fulfill" &&
        o.kind === "ticket" &&
        store.row("SELECT 1 FROM cap_products WHERE id=? AND label_id=?", o.productId, scope)),
    "无权处理该订单",
    403,
  );
  if (b.action === "refund") {
    check(["pending", "expired"].includes(o.status), "该订单当前不可退款", 409);
    store.refund(o, field(b.note, "退款原因", 200), actor);
  } else {
    let status: string,
      carrier = o.carrier,
      tracking = o.tracking;
    if (b.action === "fulfill") {
      check(o.kind === "ticket" && o.status === "pending", "赠票已处理或失效", 409);
      check(field(b.code, "兑换码", 32).replace(/[\s-]/g, "").toUpperCase() === o.code, "兑换码不匹配");
      const info = store.show(o.show!.eventId, o.show!.stop);
      check(info?.status === "open", "该场次暂不可领取", 409);
      status = "fulfilled";
    } else if (b.action === "pickup") {
      check(o.kind === "physical" && o.status === "pending" && o.pickup && o.shipping, "此订单不可自提", 409);
      status = "completed";
    } else if (b.action === "ship") {
      check(o.kind === "physical" && o.status === "pending" && o.shipping && !o.pickup, "该订单不可发货", 409);
      carrier = field(b.carrier, "快递公司", 40);
      tracking = field(b.tracking, "运单号", 80);
      status = "shipped";
    } else {
      check(b.action === "complete" && o.status === "shipped", "请检查订单状态", 409);
      status = "completed";
    }
    store.run(
      "UPDATE cap_orders SET status=?,updated_at=?,carrier=?,tracking=? WHERE id=?",
      status,
      iso(),
      carrier,
      tracking,
      id,
    );
    store.audit(actor, b.action, id);
  }
  return { order: store.getOrder(id) };
}

export function manageUser(store: CapStore, uid: number, b: any, actor: string) {
  const request = receipt(b.requestId),
    reason = field(b.reason, "原因", 200);
  const previous = store.row("SELECT target,action FROM cap_audit WHERE actor=? AND request_id=?", actor, request);
  if (previous) {
    check(previous.target === uid && previous.action === b.action, "请求编号已使用", 409);
    return;
  }
  const user = store.member(uid);
  store.ensure(uid);
  switch (b.action) {
    case "adjust": {
      const amount = numberIn(b.delta, -10000, 10000);
      check(amount !== 0, "变动数量不能为零");
      store.credit(uid, amount, reason, "manual:" + actor + ":" + request);
      break;
    }
    case "suspend":
    case "resume":
      store.run("UPDATE cap_accounts SET suspended=? WHERE user_id=?", b.action === "suspend" ? 1 : 0, uid);
      break;
    case "badge": {
      const badge = numberIn(b.badgeId);
      check(store.row("SELECT 1 FROM cap_badges WHERE id=?", badge), "请选择限定瓶盖");
      check(
        store.run("INSERT OR IGNORE INTO cap_earned VALUES(?,?,?)", uid, badge, iso()).changes,
        "已经拥有这个限定瓶盖",
        409,
      );
      break;
    }
    case "attend": {
      check(user.verified && !user.suspended, "用户尚未绑定手机号或瓶盖功能已暂停", 403);
      const event = numberIn(b.eventId),
        stop = field(b.stop, "演出场次", 300);
      const info = store.show(event, stop),
        amount = store.rules().attendance;
      check(info && ["open", "ended"].includes(info.status) && info.show.date <= iso(), "该场次尚未开始或已取消");
      check(amount > 0, "到场奖励暂未开启");
      const key = "attendance:" + event + ":" + stop;
      check(!store.row("SELECT 1 FROM cap_ledger WHERE user_id=? AND source=?", uid, key), "本场已发放奖励", 409);
      store.credit(uid, amount, "到场 · " + info.show.title, key);
      store.run(
        `INSERT INTO listener_stops(user_id,event,stop,state,date,label) VALUES(?,?,?,'seen',?,?)
        ON CONFLICT(user_id,event,stop) DO UPDATE SET state='seen',date=excluded.date,label=excluded.label`,
        uid,
        event,
        stop,
        info.show.date,
        info.show.place,
      );
      break;
    }
    default:
      check(false, "不支持的操作");
  }
  store.audit(actor, b.action, uid, reason, request);
}

export function stats(store: CapStore): CapStats {
  const dates = Array.from({ length: 30 }, (_, i) => day(Date.now() - (29 - i) * 86400000));
  const sign = new Map(
    store.rows("SELECT day,count(*) n FROM cap_days WHERE day>=? GROUP BY day", dates[0]).map((r) => [r.day, r.n]),
  );
  const orders = new Map(
    store
      .rows(
        `SELECT date(created_at,'+8 hours') day,count(*) n FROM cap_orders
      WHERE created_at>=? AND status!='refunded' GROUP BY day`,
        iso(Date.parse(dates[0] + "T00:00:00+08:00")),
      )
      .map((r) => [r.day, r.n]),
  );
  const first = day().slice(0, 7) + "-01";
  const monthly = store.row(
    `WITH signers AS (SELECT DISTINCT user_id FROM cap_days WHERE day>=?),
      shoppers AS (SELECT DISTINCT user_id FROM cap_orders WHERE status!='refunded' AND created_at>=?)
    SELECT (SELECT count(*) FROM signers) monthSigned, (SELECT count(*) FROM shoppers) monthUsers,
      (SELECT count(*) FROM signers JOIN shoppers USING(user_id)) monthConverters`,
    first,
    iso(Date.parse(first + "T00:00:00+08:00")),
  );
  return {
    ...monthly,
    flags: store.rows(
      `SELECT r.user_id userId,u.display_name name,r.day,r.attempts FROM cap_repeats r JOIN users u ON u.id=r.user_id WHERE attempts>10 AND u.status='active' ORDER BY day DESC, attempts DESC LIMIT 30`,
    ),
    ...store.row(
      `SELECT count(*) dueTickets,count(l.id) attended FROM cap_orders o JOIN cap_products p ON p.id=o.product_id
      LEFT JOIN cap_ledger l ON l.user_id=o.user_id AND l.source='attendance:'||p.event_id||':'||p.stop
      WHERE o.kind='ticket' AND o.status!='refunded' AND json_extract(o.show,'$.date')<=?`,
      iso(),
    ),
    signedToday: sign.get(day()) ?? 0,
    verifiedUsers: store.row("SELECT count(*) n FROM auth_identities WHERE provider='phone'").n,
    issued: store.row(
      "SELECT coalesce(sum(delta),0) n FROM cap_ledger WHERE delta>0 AND source NOT LIKE 'refund:%'",
    ).n,
    outstanding: store.row(
      "SELECT coalesce(sum(balance),0) n FROM cap_accounts a JOIN users u ON a.user_id=u.id WHERE u.status='active'",
    ).n,
    ...store.row(`SELECT count(*) redeemed,count(DISTINCT user_id) users,coalesce(sum(price),0) spent,
      count(*) FILTER(WHERE kind='ticket') tickets,count(*) FILTER(WHERE status='fulfilled') fulfilled FROM cap_orders WHERE status!='refunded'`),
    daily: dates.map((day) => ({ day, signed: sign.get(day) ?? 0, redeemed: orders.get(day) ?? 0 })),
    byProduct: store.rows(
      "SELECT name,count(*) count FROM cap_orders WHERE status!='refunded' GROUP BY product_id,name ORDER BY count DESC",
    ),
  };
}
