import { useState } from "react";
import { ArrowRight, Download } from "lucide-react";
import type { CapOrder } from "../../lib/caps";
import {
  Dialog,
  Field,
  Pages,
  SearchBox,
  button,
  input,
  muted,
  pill,
  primary,
  request,
  row,
  useAction,
  when,
  type Access,
  type SectionProps,
} from "./shared";

const statusText = {
  pending: "待处理",
  fulfilled: "已交付",
  shipped: "已发货",
  completed: "已完成",
  refunded: "已退回",
  expired: "已过期",
};
function status(o: CapOrder) {
  if (o.pickup && o.status === "completed") return "已自提";
  if (o.status !== "pending") return statusText[o.status];
  if (o.kind === "ticket") return "待交付";
  return o.pickup ? "待自提" : "待发货";
}

// Export the selected show's complete list, regardless of the search filter
// or page. Keep actual redemption codes and shipping data out of the CSV.
async function guestList(access: Access, productId: string, signal: AbortSignal) {
  const { default: Papa } = await import("papaparse");
  const attendees = new Map<number, string[]>();
  let before = 0;
  for (;;) {
    const path = "/orders?kind=ticket&productId=" + productId + (before ? "&before=" + before : "");
    const { items, more } = await request<{ items: CapOrder[]; more: boolean }>(access, path, signal);
    for (const o of items) {
      if (
        o.kind !== "ticket" ||
        String(o.productId) !== productId ||
        !["pending", "fulfilled"].includes(o.status)
      )
        continue;
      attendees.set(o.id, [
        String(o.id),
        String(o.userId),
        o.userName,
        o.name,
        when(o.show?.date),
        o.show?.place || "",
        status(o),
      ]);
    }
    if (!more) break;
    const last = items.at(-1)?.id;
    if (!last || last === before) throw Error("名单未读取完整，请重试。");
    before = last;
  }
  if (!attendees.size) throw Error("该商品暂无待交付或已交付的赠票。");
  const csv = Papa.unparse(
    [["订单号", "用户 ID", "用户昵称", "商品", "演出时间（北京）", "场地", "状态"], ...attendees.values()],
    { escapeFormulae: /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u },
  );
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "猫啤赠票名单-" + productId + ".csv";
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function Orders({ access, data, saved }: SectionProps) {
  const [kind, chooseKind] = useState(access.staff ? "ticket" : "");
  const [filter, setFilter] = useState("");
  const [q, search] = useState("");
  const [productId, select] = useState("");
  const [selected, open] = useState<CapOrder>();
  const [revision, reset] = useState(0);
  const download = useAction();
  const products = data.products.filter((p) => !kind || p.kind === kind);
  const product = products.find((p) => String(p.id) === productId);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox placeholder={access.staff ? "输入完整兑换码" : "搜索兑换码或昵称"} onChange={search} />
        {!access.staff && (
          <select
            className={input + " w-auto!"}
            value={kind}
            aria-label="订单类型"
            onChange={(e) => {
              chooseKind(e.target.value);
              select("");
              setFilter("");
            }}
          >
            <option value="">所有类型</option>
            <option value="ticket">演出赠票</option>
            <option value="physical">实体商品</option>
          </select>
        )}
        <select
          className={input + " w-auto!"}
          aria-label="订单状态"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">全部状态</option>
          {Object.entries(statusText).map(([key, label]) => {
            if (
              (kind === "ticket" && ["shipped", "completed"].includes(key)) ||
              (kind === "physical" && ["expired", "fulfilled"].includes(key))
            )
              return null;
            return (
              <option key={key} value={key}>
                {label}
              </option>
            );
          })}
        </select>
        <select
          className={input + " flex-1 basis-48"}
          aria-label="选择商品"
          value={productId}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">全部商品</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              #{p.id} {p.name} {p.show && [when(p.show.date), p.show.place].join(" · ")}
            </option>
          ))}
        </select>
        {!access.staff && product?.kind === "ticket" && (
          <button
            className={button}
            disabled={download.busy}
            onClick={() => download.run((signal) => guestList(access, productId, signal))}
          >
            <Download size={15} />
            {download.busy ? "正在导出…" : "导出该场赠票名单"}
          </button>
        )}
      </div>
      {download.error && (
        <div role="alert" className="text-orange-200">
          {download.error}
        </div>
      )}
      {access.staff ? (
        <p className={muted}>输入对方出示的完整兑换码查单，确认成功后再交票。</p>
      ) : (
        <p className={muted}>按兑换码查单。选择具体赠票商品后可导出该场名单。</p>
      )}
      <Pages<CapOrder>
        key={revision}
        access={access}
        path="/orders"
        params={{ kind, status: filter, q, productId }}
        cursor={(o) => o.id}
        empty="暂无匹配的兑换记录"
      >
        {(o) => (
          <div key={o.id} className={row}>
            <div className="min-w-0 flex-1 basis-48 wrap-anywhere">
              <p className="flex flex-wrap items-center gap-2">
                <b>{o.name}</b>
                <span className={pill}>{o.kind === "ticket" ? "赠票" : o.variant}</span>
              </p>
              {o.show && (
                <p className={muted}>
                  {when(o.show.date)} · {o.show.place}
                </p>
              )}
              <p className={muted}>
                订单 #{o.id} · {when(o.createdAt)}
              </p>
            </div>
            <div className="min-w-0 flex-1 basis-28 wrap-anywhere">
              <p>
                {o.userName} <span className={muted}>#{o.userId}</span>
              </p>
              <span className={muted}>{o.price} 瓶盖</span>
            </div>
            <div className="flex flex-1 basis-36 items-center justify-between gap-2 @xl:flex-none @xl:basis-40">
              <span className={o.status === "pending" ? "text-orange-200" : muted}>{status(o)}</span>
              <button className={button} aria-label={"订单详情 #" + o.id} onClick={() => open(o)}>
                详情 <ArrowRight size={14} />
              </button>
            </div>
          </div>
        )}
      </Pages>
      {selected && (
        <OrderDetail
          access={access}
          order={selected}
          query={q}
          close={() => open(undefined)}
          saved={(message) => {
            open(undefined);
            reset((n) => n + 1);
            saved(message);
          }}
        />
      )}
    </>
  );
}

function OrderDetail({
  access,
  order: o,
  query,
  close,
  saved,
}: {
  access: Access;
  order: CapOrder;
  query: string;
  close: () => void;
  saved: (message: string) => void;
}) {
  const [refund, refundMode] = useState(false);
  const action = useAction();
  const ticket = o.kind === "ticket";
  const canRefund = !access.staff && (o.status === "pending" || o.status === "expired");
  const delivery = ticket ? "fulfill" : o.pickup ? "pickup" : "ship";
  const operation = refund
    ? "refund"
    : o.status === "pending"
      ? delivery
      : o.status === "shipped"
        ? "complete"
        : null;
  const label = {
    refund: "退回 " + o.price + " 瓶盖",
    fulfill: "确认交票",
    ship: "确认发货",
    pickup: "确认自提完成",
    complete: "确认已签收",
  };
  const searched = query && query.replace(/[\s-]/g, "").toUpperCase() === o.code.toUpperCase();
  return (
    <Dialog
      title={"兑换订单 #" + o.id}
      close={close}
      {...action}
      actions={
        <>
          {canRefund && (
            <button
              type="button"
              className={button + " mr-auto"}
              disabled={action.busy}
              onClick={() => {
                action.clearError();
                refundMode(!refund);
              }}
            >
              {refund ? "取消退回" : "退回瓶盖"}
            </button>
          )}
          {operation && (
            <button type="submit" className={primary} form="order-action" disabled={action.busy}>
              {label[operation]}
            </button>
          )}
        </>
      }
    >
      <div className="grid gap-4 wrap-anywhere">
        <div className="grid gap-1">
          <span className="text-orange-200">
            {status(o)} · {o.price} 瓶盖
          </span>
          <h4 className="text-lg font-bold">
            {o.name} {!ticket && " · " + o.variant}
          </h4>
          {o.show && (
            <p>
              {o.show.title} · {when(o.show.date)} · {o.show.place}
            </p>
          )}
          <p>
            {o.userName} <span className={muted}>#{o.userId}</span>
          </p>
          <p className={muted}>
            兑换于 {when(o.createdAt)} · 更新于 {when(o.updatedAt)}（北京时间）
          </p>
          {o.note && <p>{o.note}</p>}
        </div>
        {o.shipping && !access.staff && (
          <section className="rounded-lg bg-white/5 p-3">
            <h4 className={muted}>{o.pickup ? "自提信息" : "收货信息"}</h4>
            <p>
              {o.shipping.name} · {o.shipping.phone}
            </p>
            <p className="whitespace-pre-wrap">{o.pickup || o.shipping.address}</p>
          </section>
        )}
        {o.tracking && (
          <p>
            {o.carrier} · {o.tracking}
          </p>
        )}
        {operation && (
          <form
            id="order-action"
            key={operation}
            onSubmit={(e) => {
              e.preventDefault();
              const values = new FormData(e.currentTarget);
              const body = { action: operation, ...Object.fromEntries(values) };
              void action.run(async (signal) => {
                await request(access, "/orders/" + o.id, signal, body);
                saved(
                  "订单 #" +
                    o.id +
                    " · " +
                    {
                      fulfill: "已确认，请将赠票交给本人",
                      pickup: "已自提",
                      ship: "已发货",
                      complete: "已完成",
                      refund: "瓶盖已退回",
                    }[operation],
                );
              });
            }}
          >
            <fieldset disabled={action.busy} className="grid min-w-0 gap-3 border-t border-white/10 pt-4">
              {operation === "refund" ? (
                <>
                  <p className="text-orange-200">这笔订单将失效，{o.price} 个瓶盖将退回用户账户。</p>
                  <Field label="退回原因（用户可见）">
                    <textarea required className={input} name="note" rows={3} maxLength={200} />
                  </Field>
                </>
              ) : operation === "fulfill" ? (
                <>
                  <Field label="用户出示的兑换码">
                    <input
                      required
                      name="code"
                      className={input + " font-mono uppercase"}
                      autoComplete="off"
                      maxLength={32}
                      defaultValue={searched ? o.code : ""}
                    />
                  </Field>
                  <p className={muted}>请与「我的兑换」中显示的场次和兑换码核对。确认成功后再交票。</p>
                </>
              ) : operation === "pickup" ? (
                <label className="flex items-start gap-2">
                  <input required type="checkbox" className="mt-0.5 size-4 shrink-0 accent-orange-500" />
                  已核对领取人姓名和手机号，确认成功后再交付商品
                </label>
              ) : operation === "ship" ? (
                <>
                  <Field label="快递公司">
                    <input required className={input} name="carrier" maxLength={40} />
                  </Field>
                  <Field label="运单号">
                    <input required className={input} name="tracking" maxLength={80} />
                  </Field>
                </>
              ) : (
                <p>请确认用户已收到商品，再完成这笔订单。</p>
              )}
            </fieldset>
          </form>
        )}
      </div>
    </Dialog>
  );
}
