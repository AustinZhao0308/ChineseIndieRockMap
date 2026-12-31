import { useState } from "react";
import { Link } from "react-router-dom";
import { Copy } from "lucide-react";
import { capRequest } from "../lib/capRequest";
import { copyText } from "../lib/copyText";
import type { CapEntry, CapOrder } from "../lib/caps";
import { useCapResource } from "../components/CapWallet";
import { primary, shopDate, ShopPicture, ShowInfo, subtle } from "./ShopParts";

const status = {
  fulfilled: "已领票", shipped: "已发货", refunded: "已退还瓶盖", completed: "已完成", expired: "已过期",
};

export function TicketCode({ code }: { code: string }) {
  const [notice, setNotice] = useState("");
  return <div className="rounded-xl bg-[#ffb05e]/10 p-4 text-center">
    <div className="text-xs text-orange-200">兑换码</div>
    <button className="mt-1 inline-flex min-h-10 max-w-full items-center gap-2 font-mono text-base font-bold tracking-[.08em] min-[390px]:text-lg wrap-anywhere"
      onClick={async () => setNotice(await copyText(code) ? "兑换码已复制" : "请长按兑换码复制")}>
      <span className="select-all">{code}</span><Copy size={15} aria-label="复制兑换码" />
    </button>
    <p role="status" className="text-sm leading-6 text-white/70">{notice || "请向管理员出示兑换码领取赠票"}</p>
  </div>;
}

function Order({ item, token, refresh }: { item: CapOrder; token: string; refresh: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const ticket = item.kind === "ticket";
  const pending = item.status === "pending";

  async function cancel() {
    setBusy(true);
    setNote("");
    try {
      await capRequest(token, "orders/" + item.id + "/cancel", {});
      setNote("兑换已取消，" + item.price + " 个瓶盖已退回");
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
      setConfirm(false);
      refresh();
    }
  }

  return <article className="space-y-4 py-6 text-sm wrap-anywhere">
    <div className="flex flex-wrap justify-between gap-2 text-xs text-white/60">
      <time dateTime={item.createdAt}>{shopDate(item.createdAt)}</time>
      <span className={pending ? "text-orange-300" : ""}>
        {item.status === "pending" ? (ticket ? "待领票" : item.pickup ? "待自提" : "待发货")
          : item.status === "completed" && item.pickup ? "已领取" : status[item.status]}
      </span>
    </div>
    <div className="flex items-start gap-4">
      <div className="size-20 shrink-0 overflow-hidden rounded-lg bg-white/5"><ShopPicture item={item} /></div>
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{item.name}</h2>
        {item.label && <p className="text-white/65">{item.label}</p>}
        <p>{!ticket && item.variant && item.variant !== "标准" && item.variant + " · "}{item.price} 瓶盖</p>
        {item.show && <ShowInfo show={item.show} name={item.name} />}
      </div>
    </div>
    {ticket && pending && item.code && <TicketCode code={item.code} />}
    {item.pickup && <p className="rounded-xl bg-orange-200/10 p-3 text-orange-200">自提地点　{item.pickup}</p>}
    {item.tracking && <p>物流信息　{item.carrier} <span className="select-all">{item.tracking}</span></p>}
    {item.note && <p className="text-white/70">{item.note}</p>}
    <details>
      <summary className="w-fit cursor-pointer text-white/65">兑换详情</summary>
      <div className="mt-3 space-y-1 rounded-xl bg-white/5 p-4 leading-6">
        <p>兑换编号　#{item.id}</p>
        <p>更新时间　{shopDate(item.updatedAt)}</p>
        {item.shipping && <>
          <p>{item.shipping.name}　{item.shipping.phone}</p>
          {!item.pickup && <p>{item.shipping.address}</p>}
        </>}
      </div>
    </details>
    {item.canCancel && pending && ticket && (confirm ?
      <div className="space-y-3">
        <p>取消后将退回 {item.price} 个瓶盖，当前兑换码立即失效。确认取消吗？</p>
        <div className="flex gap-2">
          <button className={subtle} disabled={busy} onClick={() => setConfirm(false)}>保留赠票</button>
          <button className={primary} disabled={busy} onClick={cancel}>{busy ? "处理中…" : "确认取消"}</button>
        </div>
      </div>
      : <div className="flex flex-wrap items-center justify-between gap-2">
        {item.cancelUntil && <small className="text-white/60">{shopDate(item.cancelUntil)} 前可取消</small>}
        <button className={subtle} onClick={() => setConfirm(true)}>取消兑换</button>
      </div>)}
    {note && <p role="status" className="text-orange-200">{note}</p>}
  </article>;
}

export function Retry({ message, retry }: { message?: string; retry: () => void }) {
  if (!message) return null;
  return <p role="alert" className="py-4 text-sm text-orange-200">{message}
    <button className="ml-2 py-2 underline" onClick={retry}>重试</button>
  </p>;
}

export default function ShopHistory({ token, orders }: { token: string; orders: boolean }) {
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const { value, refresh, error, refreshError, loading } = useCapResource<{items:(CapEntry | CapOrder)[]; more:boolean}>(
    (orders ? "/orders" : "/ledger") + (before ? "?before=" + before : ""), token,
  );
  const next = value?.items.at(-1)?.id;
  function changePage(nextPages: number[]) {
    setPages(nextPages);
    window.scrollTo({top: 0});
  }
  return <>
    <p className="pb-4 text-sm text-white/60">{orders ? "演出赠票和实体周边的兑换记录" : "瓶盖永久有效，每日签到按北京时间计算。"}</p>
    <Retry message={error || refreshError} retry={refresh} />
    {loading && <div role="status">加载中…</div>}
    <div className="divide-y divide-white/10 border-t border-white/10">
      {value?.items.map(item => "code" in item ? <Order item={item} key={item.id} token={token} refresh={refresh} /> :
        <article key={item.id} className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 gap-y-1 py-5 wrap-anywhere">
          <h2 className="font-medium">{item.reason}</h2>
          <strong className={"text-right tabular-nums " + (item.delta > 0 ? "text-orange-300" : "")}>
            {item.delta > 0 && "+"}{item.delta}
          </strong>
          <time dateTime={item.createdAt} className="text-xs text-white/60">{shopDate(item.createdAt)}</time>
          <small className="text-white/60">余额 {item.balance}</small>
        </article>)}
      {value?.items.length === 0 && <div className="space-y-4 py-16 text-center">
        <p className="text-white/65">{orders ? "还没有兑换记录" : "还没有瓶盖明细"}</p>
        <Link to="/shop" className={subtle}>{orders ? "逛逛商店" : "去签到"}</Link>
      </div>}
    </div>
    <div className="flex justify-center gap-3 pt-4">
      {before && <button className={subtle} onClick={() => changePage(pages.slice(0, -1))}>上一页</button>}
      {value?.more && next && <button className={subtle} onClick={() => changePage([...pages, next])}>下一页</button>}
    </div>
  </>;
}
