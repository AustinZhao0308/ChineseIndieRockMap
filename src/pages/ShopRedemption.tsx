import { AddressList, useAddressBook } from "./ShopAddresses";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { LoaderCircle, X } from "lucide-react";
import type { CapAddress, CapOrder, CapProduct, CapSummary } from "../lib/caps";
import { capRequest, CapRequestError } from "../lib/capRequest";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { BindCapPhone } from "../components/CapWallet";
import { viewArtwork } from "../components/ArtworkViewer";
import { primary, ShopPicture, ShowInfo, shopDate, subtle } from "./ShopParts";
import ShopReceipt, { ExchangePanel, ReceiptWave } from "./ShopReceipt";

const field = "mt-1 block w-full rounded-xl border border-white/15 bg-black/20 px-3 py-2.5 text-base focus:border-orange-300 outline-none";
type Receipt = { order: CapOrder; summary: CapSummary };
type Props = {
  product: CapProduct; token: string; userId: number; summary: CapSummary;
  close: () => void; refresh: () => void; pin: (locked: boolean) => void;
};

export default function ShopRedemption({ product, token, userId, summary, close, refresh, pin }: Props) {
  const confirmButton = useRef<HTMLButtonElement>(null);
  const [receipt, setReceipt] = useState<Receipt & { fresh: boolean }>();
  const [playing, setPlaying] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const requestKey = "cb-cap-order:" + userId + ":" + product.id;
  const [recovering, setRecovering] = useState(() => !!sessionStorage.getItem(requestKey));
  const [variant, setVariant] = useState(product.variants.length === 1 ? product.variants[0].name : "");
  const [choosing, setChoosing] = useState(false);
  const addressButton = useRef<HTMLButtonElement>(null);
  const addressPicked = useRef(false);
  const [chosenID, setChosenID] = useState<number>();
  const [draft, setDraft] = useState<CapAddress>();
  const [selfPickup, setSelfPickup] = useState(false);
  const [quote, setQuote] = useState<{ offer: string; balance: number; shipping?: CapAddress }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const review = !!quote || recovering || !!receipt;
  const option = product.variants.find(v => v.name === variant);
  const physical = product.kind === "physical";
  const pickup = physical && selfPickup && !!product.pickup;
  const image = product.image || product.show?.image;
  const enough = summary.balance >= product.price;
  const canRedeem = product.available && enough && summary.verified && !summary.suspended;
  const book = useAddressBook(token, physical && canRedeem && !recovering && !receipt);
  // Explicit edits always win, including an intentionally cleared field or a slow first load.
  const saved = book.items?.find(a => a.id === chosenID) ?? book.preferred;
  const shipping: CapAddress = quote?.shipping ?? draft ?? (saved ? {name: saved.name, phone: saved.phone, address: saved.address}
    : {name: "", phone: "", address: ""});
  const stale = quote && (!canRedeem || !option?.stock || quote.offer !== product.offer || quote.balance !== summary.balance);
  useBodyScrollLock(true);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    // The order form remounts at its top. Bring the filled fields back into
    // view, including on shorter screens and for keyboard navigation.
    if (choosing || !addressPicked.current) return;
    addressPicked.current = false;
    const button = addressButton.current;
    button?.focus({ preventScroll: true });
    button?.closest("fieldset")?.scrollIntoView({ block: "nearest", behavior: "instant" });
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      button?.animate([{ borderColor: "#ffa153", backgroundColor: "#ffa15324" }, {}], { duration: 600 });
    }
  }, [choosing]);

  function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canRedeem || !option?.stock) return;
    const data = physical ? { name: shipping.name.trim(), phone: shipping.phone.trim(), address: shipping.address.trim() } : undefined;
    if (data && (!data.name || !/^1[3-9]\d{9}$/.test(data.phone) || (!pickup && data.address.length < 5))) {
      setError(pickup ? "请填写领取人和 11 位手机号。" : "请填写收件人、11 位手机号和至少 5 个字的完整收货地址。");
      return;
    }
    setError("");
    setQuote({ offer: product.offer, balance: summary.balance, shipping: data });
  }

  async function redeem() {
    if (busy || receipt || (!recovering && (!quote || stale))) return;
    pin(true);
    let confirmed = false;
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
        requestId, productId: product.id, price: product.price, offer: quote?.offer, variant, nonRefundable: true,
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
      if (!result?.order?.id || !Number.isFinite(result.summary?.balance)) throw new Error("Invalid receipt");
      sessionStorage.removeItem(requestKey);
      confirmed = true;
      const fresh = !existing && result.order.status === "pending";
      setPlaying(fresh && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      setReceipt({ order: { ...result.order, shipping: null }, summary: result.summary, fresh });
      refresh();
    } catch {
      setError("暂时无法确认兑换结果，请查询上次兑换或查看「我的兑换」。");
      setRecovering(true);
    } finally {
      if (!confirmed) pin(false);
      setBusy(false);
    }
  }

  const invalid = stale && !recovering && !receipt;
  const heading = receipt ? (receipt.fresh ? "兑换成功" : "已找到兑换记录") : product.name;
  return <dialog ref={dialog} aria-label={heading}
    onCancel={e => { e.preventDefault(); if (choosing) setChoosing(false); else if (!busy) close(); }}
    data-show={!!product.show}
    className={"shop-checkout fixed inset-0 m-auto overflow-hidden rounded-3xl border border-white/10 bg-[#1b1815] p-0 text-white backdrop:bg-black/70 " +
      (review ? "shop-checkout-review" : "")}>
    <button type="button" aria-label="关闭" onClick={close} disabled={busy}
      className="absolute top-1.5 right-2 z-10 grid size-11 place-items-center rounded-full bg-[#1b1815]/80 text-white/70 enabled:hover:bg-white/10 enabled:hover:text-white">
      <X size={19} />
    </button>
    {review && (!receipt || playing) && (
      <ExchangePanel item={product} variant={variant} pickup={pickup} inactive={!!receipt}
        art={<div className="mx-auto size-[62px] overflow-hidden rounded-xl bg-white/5"><ShopPicture item={product} /></div>}
        title={recovering ? "查询兑换" : "确认兑换"}
        balanceLine={recovering || invalid ? "余额 " + summary.balance + " 瓶盖" :
          <>消耗 {product.price} 瓶盖 · 兑换后剩余 {receipt?.summary.balance ?? summary.balance - product.price} 瓶盖</>}
        actions={<>
          <button ref={confirmButton} className={primary + " min-h-12 aria-busy:bg-[#ffa153] aria-busy:text-stone-950"}
            onClick={redeem} disabled={busy || !!receipt || invalid} aria-busy={busy || !!receipt}>
            {busy || receipt ? <><LoaderCircle size={16} aria-hidden className="motion-safe:animate-spin" />处理中…</> :
              recovering ? "查询上次兑换" : "确认兑换"}
          </button>
          {recovering ? <Link className="grid min-h-11 place-items-center text-white/70" to="/shop/orders">我的兑换</Link> :
            <button type="button" disabled={busy || !!receipt} className="min-h-11 text-white/65 hover:text-white"
              onClick={() => setQuote(undefined)}>返回修改</button>}
        </>}>
        <div className="space-y-1 px-4 py-3 text-sm leading-6 text-white/80">
          {recovering ? <p>查询上次兑换的结果，不会再次扣除瓶盖。</p> :
            invalid ? <p role="alert" className="text-orange-200">商品或可用余额有变化，请返回商品详情重新确认。</p> : <>
              {physical ? <>
                <p>{shipping.name}　{shipping.phone}</p>
                <p>{pickup ? product.pickup : shipping.address}</p>
              </> : <p>请凭兑换码向管理员领取赠票。</p>}
              <p className="text-orange-300">兑换成功后不支持退款</p>
            </>}
          {error && <p role="alert" className="text-orange-200">{error}</p>}
        </div>
      </ExchangePanel>
    )}
    {choosing && <div className="flex max-h-[inherit] flex-col">
      <button className="mr-14 min-h-14 shrink-0 px-5 text-left text-sm" onClick={()=>setChoosing(false)}>← 返回商品</button>
      <div className="overflow-y-auto overscroll-contain p-5 pt-0">
        <AddressList book={book} initial={draft} select={({id})=>{
          addressPicked.current = true;
          setChosenID(id);setDraft(undefined);setChoosing(false);setError("");
        }} />
      </div>
    </div>}
    {!review && !choosing && <div className="flex max-h-[inherit] flex-col">
      <div className="flex min-h-14 shrink-0 items-center justify-center border-b border-white/5 px-14 text-sm font-semibold">
        {physical ? "猫啤周边" : "演出赠票"}
      </div>
      <form onSubmit={confirm} className="space-y-3 overflow-y-auto overscroll-contain p-5 text-sm wrap-anywhere">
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
          {!pickup && <button ref={addressButton} type="button" className={subtle} onClick={()=>setChoosing(true)}>选择或管理收货地址</button>}
          <label>{pickup ? "领取人" : "收件人"}
            {!pickup && !draft && saved?.isDefault && <span className="ml-2 rounded-md bg-orange-300/10 px-2 py-0.5 text-xs text-orange-200">默认</span>}
            <input className={field} required autoComplete="name" value={shipping.name} maxLength={40}
            onChange={e => setDraft({...shipping, name:e.target.value})} /></label>
          <label>手机号<input className={field} type="tel" required autoComplete="tel-national" value={shipping.phone}
            placeholder="中国大陆手机号" onChange={e => setDraft({...shipping, phone:e.target.value})} /></label>
          {!pickup && <label>收货地址<textarea className={field} required autoComplete="street-address" value={shipping.address}
            placeholder="省市区、街道及详细门牌号" rows={2} minLength={5} maxLength={200}
            onChange={e => setDraft({...shipping, address:e.target.value})} /></label>}
        </fieldset>}
        {product.available && !summary.verified && !summary.suspended ?
          <BindCapPhone className={primary + " w-full"}>绑定手机号后兑换</BindCapPhone> :
          <button className={primary + " w-full"} disabled={!canRedeem || !option?.stock}>
            {summary.suspended ? "兑换已暂停" : !product.available ? product.reason || "暂不可兑换" :
              !enough ? "还差 " + (product.price - summary.balance) + " 个瓶盖" : !option?.stock ? "请选择规格" : "立即兑换"}
          </button>}
        {error && <p role="alert" className="mt-3 text-sm text-orange-200">{error}</p>}
      </form>
    </div>}
    {receipt && <ShopReceipt order={receipt.order} balance={receipt.summary.balance} heading={heading}
      fresh={receipt.fresh} close={close} />}
    {playing && <ReceiptWave source={confirmButton} finish={() => setPlaying(false)} />}
  </dialog>;
}
