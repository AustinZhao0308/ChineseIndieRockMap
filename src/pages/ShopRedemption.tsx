import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { DistortionWave } from "distortion-waves";
import { ArrowLeft, Check, X } from "lucide-react";
import type { CapAddress, CapOrder, CapProduct, CapSummary } from "../lib/caps";
import { capRequest, CapRequestError } from "../lib/capRequest";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { BindCapPhone } from "../components/CapWallet";
import { viewArtwork } from "../components/ArtworkViewer";
import { primary, ShopPicture, ShowInfo, shopDate, subtle } from "./ShopParts";
import { TicketCode } from "./ShopHistory";

const field = "mt-1 block w-full rounded-xl border border-white/15 bg-black/20 px-3 py-2.5 text-base focus:border-orange-300 outline-none";
type Receipt = { order: CapOrder; summary: CapSummary };
type Props = {
  product: CapProduct; token: string; userId: number; summary: CapSummary;
  close: () => void; refresh: () => void;
};

function ReceiptBody({ order }: { order: CapOrder }) {
  return <div className="flex min-h-80 flex-col justify-center gap-4 text-center">
    <span className="mx-auto grid size-14 place-items-center rounded-full bg-orange-300 text-black"><Check size={30} /></span>
    <h2 className="text-2xl font-semibold" role="status">兑换成功</h2>
    <p className="text-sm">{order.name} · {order.price} 瓶盖</p>
    {order.kind === "ticket" && order.status === "pending" && order.code ? <TicketCode code={order.code} /> :
      <p className="text-sm text-white/70">{order.pickup ? "现场自提 · " + order.pickup : "可在「我的兑换」查看进度"}</p>}
    <Link to="/shop/orders" replace className={primary}>查看我的兑换</Link>
  </div>;
}

export default function ShopRedemption({ product, token, userId, summary, close, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const requestKey = "cb-cap-order:" + userId + ":" + product.id;
  const [recovering, setRecovering] = useState(() => !!sessionStorage.getItem(requestKey));
  const [variant, setVariant] = useState(product.variants.length === 1 ? product.variants[0].name : "");
  const [shipping, setShipping] = useState<CapAddress>({name: "", phone: "", address: ""});
  const [selfPickup, setSelfPickup] = useState(false);
  const [quote, setQuote] = useState<CapProduct>();
  const [order, setOrder] = useState<CapOrder>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const review = !!quote;
  const option = product.variants.find(v => v.name === variant);
  const physical = product.kind === "physical";
  const pickup = physical && selfPickup && !!product.pickup;
  const image = product.image || product.show?.image;
  const enough = summary.balance >= product.price;
  const canRedeem = product.available && enough && summary.verified && !summary.suspended;
  const stale = quote && (!canRedeem || !option?.stock || quote.offer !== product.offer);
  const deadline = product.show && (!product.cancelUntil || product.show.date < product.cancelUntil) ? product.show.date : product.cancelUntil;
  const sku = physical && variant && variant !== "标准" ? variant : "";
  useBodyScrollLock(true);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => { dialog.current?.scrollTo({top: 0}); }, [review, recovering]);

  function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canRedeem || !option?.stock) return;
    if (physical) {
      const data = { name: shipping.name.trim(), phone: shipping.phone.trim(), address: shipping.address.trim() };
      if (!data.name || !/^1[3-9]\d{9}$/.test(data.phone) || (!pickup && data.address.length < 5)) {
        setError(pickup ? "请填写领取人和 11 位手机号。" : "请填写收件人、11 位手机号和至少 5 个字的完整收货地址。");
        return;
      }
      setShipping(data);
    }
    setError("");
    setQuote(product);
  }

  async function redeem() {
    if (busy || order || (stale && !recovering)) return;
    setBusy(true);
    setError("");
    try {
      // Save only an opaque request id. A retry can safely retrieve a committed
      // order after a lost response or page reload, without keeping addresses.
      const existing = sessionStorage.getItem(requestKey);
      const requestId = existing || crypto.randomUUID();
      if (!existing && recovering) {
        setRecovering(false);
        setQuote(undefined);
        return;
      }
      if (!existing) sessionStorage.setItem(requestKey, requestId);
      const payload = {
        requestId, productId: product.id, price: product.price, offer: quote?.offer, variant,
        pickup: pickup || undefined,
        shipping: physical ? { ...shipping, address: pickup ? product.pickup : shipping.address } : undefined,
      };
      let result: Receipt;
      try {
        result = await capRequest<Receipt>(token, "redeem", existing ? { requestId } : payload);
      } catch (e) {
        if (e instanceof CapRequestError && e.status && e.status < 500) {
          if (!existing || e.status === 404) {
            sessionStorage.removeItem(requestKey);
            setQuote(undefined);
            setRecovering(false);
            setError(existing ? "未查到上次兑换记录，请重新确认。" : e.message);
          } else {
            setError(e.message);
            setRecovering(true);
          }
          refresh();
          return;
        }
        if (existing) throw e;
        result = await capRequest<Receipt>(token, "redeem", {requestId});
      }
      sessionStorage.removeItem(requestKey);
      setOrder(result.order);
      setShipping({ name: "", phone: "", address: "" });
      refresh();
    } catch {
      setError("暂时无法确认兑换结果，请查询上次兑换或查看「我的兑换」。");
      setRecovering(true);
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-label={order ? "兑换成功" : product.name}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    className="fixed inset-x-0 top-auto bottom-0 mx-auto max-h-[92dvh] w-full max-w-[min(100%,32rem)] overflow-y-auto overscroll-contain rounded-t-3xl border border-white/10 bg-[#1b1815] text-white backdrop:bg-black/70 sm:inset-y-0 sm:my-auto sm:rounded-3xl">
    <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-white/5 bg-[#1b1815] px-4 py-1">
      {review && !order && !recovering ?
        <button className="grid size-11 place-items-center" disabled={busy} onClick={() => setQuote(undefined)} aria-label="返回商品详情"><ArrowLeft size={20} /></button> :
        <span className="w-11" />}
      <span className="text-sm font-semibold">{order ? "我的兑换" : recovering ? "查询兑换" : review ? "确认兑换" : physical ? "猫啤周边" : "演出赠票"}</span>
      <button className="grid size-11 place-items-center" aria-label="关闭" onClick={close} disabled={busy}><X size={19} /></button>
    </div>
    <div className="bg-[#1b1815] px-5 pt-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] wrap-anywhere">
      {review || recovering || order ?
        <DistortionWave className="border-none [&_*]:border-none" revealed={!!order} source={button} type="vertical" palette="sunset"
          prewarm={false} live={false} reducedMotion="system" style={{ overflow:"hidden", borderRadius:16, background:"#1b1815" }}
          revealedContent={order ? <ReceiptBody order={order} /> : <div />}>
          <div className="flex min-h-80 flex-col justify-center gap-4 px-1 py-2 text-sm">
            <div className="mx-auto size-24 overflow-hidden rounded-xl bg-white/5"><ShopPicture item={product} /></div>
            <div className="text-center">
              <h2 className="text-lg font-semibold">{product.name}{sku && " · " + sku}</h2>
              {product.show && <ShowInfo show={product.show} name={product.name} />}
            </div>
            {recovering ? <p>上次兑换的结果尚未确认。查询不会再次扣除瓶盖。</p> : <>
              {physical && <div data-dw-skip="" className="space-y-1 rounded-lg bg-white/5 p-3 leading-6">
                <p>{pickup ? "现场自提" : "快递邮寄"} · {shipping.name}　{shipping.phone}</p>
                <p>{pickup ? product.pickup : shipping.address}</p>
              </div>}
              {stale && !order ? <p role="alert" className="text-orange-200">商品或可用余额有变化，请返回商品详情重新确认。</p> :
                <p className="text-center text-white/65">消耗 {product.price} 个瓶盖，兑换后剩余 {(order ? summary.balance : summary.balance - product.price)} 个</p>}
            </>}
            <button ref={button} className={primary} onClick={redeem} disabled={busy || !!order || (stale && !recovering)}>
              {busy ? "处理中…" : recovering ? "查询上次兑换" : "确认兑换"}
            </button>
            {recovering && <Link className={subtle} to="/shop/orders">我的兑换</Link>}
          </div>
        </DistortionWave>
      : <form onSubmit={confirm} className="space-y-3 text-sm">
          <button type="button" className={"mx-auto block overflow-hidden rounded-xl bg-white/5 enabled:cursor-zoom-in " + (physical ? "size-[min(30vw,9rem)]" : "size-[min(40vw,11rem)]")}
            disabled={!image} aria-label="放大商品图片" onClick={() => image && viewArtwork(image, 0, product.name)}>
            <ShopPicture item={product} />
          </button>
          <div className="space-y-1">
            <p className="text-white/65">{product.label || "猫啤 Catbeer Records"}</p>
            <h2 className="text-xl font-semibold">{product.name}</h2>
            <p className="font-semibold text-orange-300">{product.price} 瓶盖 <span className="ml-2 text-xs font-normal text-white/60">每人限兑 {product.limit} {physical ? "件" : "张"}</span></p>
          </div>
          {product.show && <ShowInfo show={product.show} name={product.name} />}
          {product.description && <p className="whitespace-pre-line leading-6 text-white/75">{product.description}</p>}
          <div className="space-y-1 text-xs leading-5 text-white/60">
            {product.startsAt && <p>{shopDate(product.startsAt)} 开放兑换</p>}
            {product.endsAt && <p>{shopDate(product.endsAt)} 截止兑换</p>}
            {!physical && deadline && <p>{shopDate(deadline)} 前可取消未领取的赠票</p>}
            {!physical && !product.description.includes("兑换码") && <p>在「我的兑换」中出示兑换码，向管理员领取赠票。</p>}
          </div>
          {physical && product.variants.length > 1 && <fieldset>
            <legend className="mb-2 font-medium">选择规格</legend>
            <div className="flex flex-wrap gap-2">
              {product.variants.map(v => <button type="button" key={v.name} className={subtle + " aria-pressed:border-orange-300 aria-pressed:bg-orange-300/10 aria-pressed:text-orange-200"}
                aria-pressed={v.name === variant} disabled={!v.stock} onClick={() => setVariant(v.name)}>
                {v.name} <small>{v.stock ? "剩 " + v.stock : "已兑完"}</small>
              </button>)}
            </div>
          </fieldset>}
          {physical && canRedeem && <fieldset className="grid gap-3">
            {product.pickup && <div>
              <span className="font-medium">领取方式</span>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {[false, true].map(value => <button key={String(value)} type="button"
                  className={subtle + " aria-pressed:border-orange-300 aria-pressed:bg-orange-300/10 aria-pressed:text-orange-200"}
                  aria-pressed={pickup === value} onClick={() => { setSelfPickup(value); setError(""); }}>
                  {value ? "现场自提" : "快递邮寄"}
                </button>)}
              </div>
              {pickup && <p className="mt-2 text-sm leading-6 text-orange-200">自提地点　{product.pickup}</p>}
            </div>}
            <label>{pickup ? "领取人" : "收件人"}<input className={field} required autoComplete="name" value={shipping.name} maxLength={40}
              onChange={e => setShipping({...shipping, name:e.target.value})} /></label>
            <label>手机号<input className={field} type="tel" required autoComplete="tel-national" value={shipping.phone}
              placeholder="中国大陆手机号" onChange={e => setShipping({...shipping, phone:e.target.value})} /></label>
            {!pickup && <label>收货地址<textarea className={field} required autoComplete="street-address" value={shipping.address}
              placeholder="省市区、街道及详细门牌号" rows={2} minLength={5} maxLength={200}
              onChange={e => setShipping({...shipping, address:e.target.value})} /></label>}
          </fieldset>}
          {product.available && !summary.verified && !summary.suspended ?
            <BindCapPhone className={primary + " w-full"}>绑定手机号后兑换</BindCapPhone> :
            <button className={primary + " w-full"} disabled={!canRedeem || !option?.stock}>
              {summary.suspended ? "兑换已暂停" : !product.available ? product.reason || "暂不可兑换" :
                !enough ? "还差 " + (product.price - summary.balance) + " 个瓶盖" : !option?.stock ? "请选择规格" : "立即兑换"}
            </button>}
        </form>}
      {error && <p role="alert" className="mt-3 text-sm text-orange-200">{error}</p>}
    </div>
  </dialog>;
}
