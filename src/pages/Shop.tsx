import ShopAddresses from "./ShopAddresses";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Bell, Check, ChevronRight, Gift, ReceiptText, Store } from "lucide-react";
import { useSelectionMarker } from "../hooks/useSelectionMarker";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { SessionStatus, useSession } from "../hooks/useSession";
import { BottleCap } from "../components/BottleCap";
import { BadgeList, CheckIn, useCapResource } from "../components/CapWallet";
import type { CapProduct, CapShop } from "../lib/caps";
import { capRequest } from "../lib/capRequest";
import { ShopPicture, shopDate } from "./ShopParts";
import ShopHistory, { Retry } from "./ShopHistory";
import ShopRedemption from "./ShopRedemption";

const sections = { addresses: "收货地址", ledger: "瓶盖明细", orders: "我的兑换", alerts: "赠票提醒", badges: "限定瓶盖" };

export default function Shop() {
  const { appToken, user } = useSession();
  const { section } = useParams();
  const { pathname, search } = useLocation();
  if (!appToken) return <Navigate replace to={"/login?next=" + encodeURIComponent(pathname + search)} />;
  if (!user?.id) return <SessionStatus />;
  if (section && !Object.hasOwn(sections, section)) return <Navigate replace to="/shop" />;
  const history = section === "orders" || section === "ledger";
  return <main className="min-h-dvh bg-[#100e0c] px-4 pt-[calc(4.5rem+env(safe-area-inset-top))] pb-20 text-white sm:px-8 md:pt-20">
    <div className={(section ? "max-w-2xl" : "max-w-[960px]") + " mx-auto"}>
      <Link className="inline-flex min-h-10 items-center gap-2 text-sm text-white/65 hover:text-orange-200"
        to={section ? "/shop" : "/community/profile/" + user.id}>
        <ArrowLeft size={16} aria-hidden /> {section ? "猫啤商店" : "我的主页"}
      </Link>
      {section && <h1 className="my-5 text-2xl font-bold">{sections[section]}</h1>}
      {section === "addresses" ? <ShopAddresses key={user.id} token={appToken} /> : history ? <ShopHistory key={user.id + "/" + section} token={appToken} orders={section === "orders"} /> :
        <Catalog key={user.id} token={appToken} userId={user.id} section={section} />}
    </div>
  </main>;
}

function Catalog({ token, userId, section }: { token: string; userId: number; section?: string }) {
  const { value: catalog, error, refreshError, refresh, loading } = useCapResource<CapShop>("", token);
  const [filter, setFilter] = useState("全部");
  const marker = useSelectionMarker();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const id = Number(params.get("product"));
  // Refresh stock and balance in the background, but keep the shop still
  // behind a pending order or receipt, even when the last item sells out.
  const [pinned, setPinned] = useState<{ id: number; shop: CapShop }>();
  const shop = catalog && pinned?.id === id ? pinned.shop : catalog;
  useEffect(() => { setPinned(undefined); }, [id]);
  useEffect(() => {
    if (!shop) return;
    const now = Date.now();
    // Unlock timed drops even while a customer keeps the catalog open.
    const deadlines = shop.products
      .flatMap(p => [p.startsAt, p.endsAt, p.show?.date])
      .map(iso => Date.parse(iso || "") - now)
      .filter(time => time > 0);
    if (!deadlines.length) return;
    const timer = window.setTimeout(refresh, Math.min(86400000, ...deadlines) + 750);
    return () => window.clearTimeout(timer);
  }, [shop, refresh]);
  const product = shop?.products.find(item => item.id === id);
  const labels = ["全部", "演出赠票", "猫啤周边"];
  const products = shop?.products.filter(p => filter === "全部" || (filter === "演出赠票") === (p.kind === "ticket"));
  return <>
    <Retry message={error || refreshError} retry={refresh} />
    {loading && <div role="status" className="py-16 text-center text-sm text-white/70">加载中…</div>}
    {shop && (section === "alerts" ? <Alerts shop={shop} token={token} refresh={refresh} />
      : section === "badges" ? <>
        <p className="mb-5 text-sm text-white/65">纪念演出和特别活动的限定瓶盖会展示在个人主页。兑换商品不会消耗它们。</p>
        {shop.badges.length ? <BadgeList badges={shop.badges} /> :
          <p className="py-20 text-center text-white/60">还没有收到限定瓶盖</p>}
      </> : <>
        <header className="mt-2 mb-5 flex flex-wrap items-end justify-between gap-2">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            <span className="mb-1 block text-[10px] font-bold tracking-[.24em] text-orange-300 sm:text-xs">CATBEER SHOP</span>
            猫啤商店
          </h1>
          <div className="flex items-center gap-2 text-sm sm:gap-4">
            <Link to="/shop/alerts" aria-label={shop.unread ? "赠票提醒，" + shop.unread + " 条未读" : "赠票提醒"}
              className="relative inline-flex min-h-11 min-w-10 items-center justify-center gap-2 hover:text-orange-200">
              <Bell size={19} aria-hidden /><span className="hidden sm:inline">赠票提醒</span>
              {shop.unread > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-orange-400 sm:top-2 sm:-right-2" />}
            </Link>
            <Link to="/shop/orders" className="inline-flex min-h-11 items-center gap-2 hover:text-orange-200">
              <ReceiptText size={18} aria-hidden />我的兑换
            </Link>
          </div>
        </header>
        <Balance token={token} shop={shop} refresh={refresh} />
        <nav className="my-4 flex gap-5 border-b border-white/10 text-sm sm:my-5 sm:gap-8 sm:text-base" aria-label="商品分类">
          {labels.map(label => <button key={label} onClick={() => setFilter(label)} aria-pressed={label === filter}
            className="relative -mb-px min-h-12 font-semibold text-white/60 hover:text-white aria-pressed:text-white motion-safe:transition-colors">
            {label}
            {label === filter && <span ref={marker} aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-orange-400" />}
          </button>)}
        </nav>
        <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-6">
          {products?.map(item => <Product key={item.id} item={item} open={() => setParams({product:String(item.id)}, {state:{fromShop:true}})} />)}
        </div>
        {products?.length === 0 && <div className="grid justify-items-center gap-3 py-16 text-sm text-white/60">
          <Store size={30} aria-hidden />目前没有上架的{filter === "全部" ? "商品" : filter}
        </div>}
        {id > 0 && (product ? <ShopRedemption key={id} product={product} summary={shop} token={token} userId={userId}
          pin={locked => setPinned(locked ? { id, shop } : undefined)}
          refresh={refresh} close={() => location.state?.fromShop ? navigate(-1) : setParams({}, {replace:true})} /> :
          <p role="status" className="my-5 text-orange-200">这件商品已下架</p>)}
      </>)}
  </>;
}

function Product({ item, open }: { item: CapProduct; open: () => void }) {
  const stock = item.variants.reduce((total, v) => total + v.stock, 0);
  return <button onClick={open} className="cap-press group flex min-w-0 flex-col items-stretch rounded-xl text-left wrap-anywhere">
    <div className="relative mb-3 aspect-square w-full overflow-hidden rounded-xl bg-white/5">
      <div className="size-full motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:scale-[1.035]">
        <ShopPicture item={item} />
      </div>
      {!item.image && !item.show?.image && <span className="absolute right-2 bottom-2 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white">示意图</span>}
    </div>
    <span className="mb-1 text-xs text-white/55">{item.label || "猫啤 Catbeer Records"}</span>
    <strong className="mb-1 text-[15px] font-semibold sm:text-lg">{item.name}</strong>
    {item.show && <p className="text-xs leading-5 text-white/65"><span className="block sm:inline">{shopDate(item.show.date)}</span><span className="hidden sm:inline"> · </span>{item.show.place}</p>}
    <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-2">
      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-orange-200"><BottleCap size={17} />{item.price} 瓶盖</span>
      <span className="text-xs text-white/60">{item.available ? "剩余 " + stock : item.reason || "暂不可兑换"}</span>
    </div>
  </button>;
}

function Balance({ shop, token, refresh }: { shop: CapShop; token: string; refresh: () => void }) {
  const { days, signed, rules } = shop;
  const progress = days && signed && days % 7 === 0 ? 7 : days % 7;
  return <section className="cap-wallet rounded-2xl border border-orange-200/15 bg-[linear-gradient(105deg,#362618,#201b16_60%,#201b16)] px-4 py-4 sm:px-6 sm:py-4">
    <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-5 sm:grid-cols-[1fr_minmax(200px,1.4fr)_auto] sm:gap-8">
      <Link to="/shop/ledger" className="flex items-center gap-2 sm:gap-3">
          <BottleCap size={58} />
          <div>
            <span className="text-xs text-orange-100/75">瓶盖余额</span>
            <p className="text-2xl font-bold tabular-nums sm:text-3xl" aria-live="polite">{shop.balance}</p>
          </div>
        </Link>
        <div className="sm:col-start-3 sm:row-start-1"><CheckIn token={token} summary={shop} refresh={refresh} /></div>
      <div className="col-span-full sm:col-span-1 sm:col-start-2 sm:row-start-1">
        <div className="mb-2 flex flex-wrap justify-between gap-x-2 text-xs text-orange-100/80">
          <span>累计签到 {days} 天</span>
          {!!rules.bonus && <span>{progress === 7 ? "已获得 " + rules.bonus + " 个额外瓶盖" :
            "再签 " + (7 - progress) + " 天，额外 +" + rules.bonus}</span>}
        </div>
        {!!rules.bonus && <ol className="flex items-center justify-between" aria-label={"本轮已签到 " + progress + " 天"}>
          {Array.from({length:7}, (_, i) => <li key={i} aria-hidden className="flex flex-1 items-center last:flex-none">
            <span className={"grid size-6 place-items-center rounded-full text-xs motion-safe:transition-colors motion-safe:duration-200 " +
              (i < progress ? "bg-orange-300 text-stone-900" : "border border-orange-100/20 text-orange-100/65")}>
              {i < progress ? <Check size={14} /> : i === 6 ? <Gift size={13} /> : i + 1}
            </span>
            {i < 6 && <span className={"h-px grow " + (i + 1 < progress ? "bg-orange-300" : "bg-orange-100/20")} />}
          </li>)}
        </ol>}
      </div>
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-orange-100/10 pt-2 text-xs text-orange-100/75">
      <Link to="/shop/ledger" className="inline-flex min-h-8 items-center gap-1 hover:text-white">瓶盖明细 <ChevronRight size={13} /></Link>
      <Link to="/shop/addresses" className="inline-flex min-h-8 items-center gap-1 hover:text-white">收货地址 <ChevronRight size={13} /></Link>
      <Link to="/shop/badges" className="inline-flex min-h-8 items-center gap-1 hover:text-white">限定瓶盖 {shop.badges.length || ""} <ChevronRight size={13} /></Link>
      <details className="ml-auto open:ml-0 open:w-full">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 py-2">签到规则 <ChevronRight size={13} /></summary>
        <p className="leading-6">每天签到获得 {rules.daily} 个瓶盖，按北京时间零点刷新。
          {rules.bonus > 0 && "每累计签到 7 天再得 " + rules.bonus + " 个，漏签不清零。"}
          {rules.attendance > 0 && "参加指定演出，经管理员确认到场后可再得 " + rules.attendance + " 个。"}
          瓶盖永久有效，仅限本人兑换。
        </p>
      </details>
    </div>
  </section>;
}

function Alerts({ shop, token, refresh }: { shop: CapShop; token: string; refresh: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const seen = useRef(false);
  useEffect(() => {
    if (seen.current || !shop.unread) return;
    seen.current = true;
    capRequest(token, "preferences", {seen:true}).then(refresh).catch(() => { seen.current = false; });
  }, [shop.unread, token, refresh]);
  async function toggle() {
    setPending(true);
    setError("");
    try {
      await capRequest(token, "preferences", {reminders: !shop.reminders});
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return <>
    <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-5">
      <div>
        <h2 className="font-semibold">关注乐队的赠票上新</h2>
        <p className="mt-1 text-sm text-white/60">有新赠票时，在猫啤商店里提醒我。</p>
      </div>
      <button type="button" role="switch" aria-label="关注乐队的赠票上新" disabled={pending} aria-checked={shop.reminders} onClick={toggle}
        className="group grid h-7 w-12 shrink-0 items-center rounded-full bg-stone-600 px-1 aria-checked:bg-orange-400 motion-safe:transition-colors">
        <span className="size-5 rounded-full bg-white group-aria-checked:translate-x-5 motion-safe:transition-transform motion-safe:duration-200" />
      </button>
    </div>
    {error && <p role="alert" className="pt-3 text-orange-200">{error}</p>}
    {shop.alerts.length === 0 && <p className="py-16 text-center text-sm text-white/60">还没有新的赠票提醒</p>}
    {shop.alerts.map(alert => <article key={alert.id} className="space-y-2 border-b border-white/10 py-5">
      <p>{alert.text}</p>
      <div className="flex items-center justify-between text-sm text-white/65">
        <time dateTime={alert.createdAt}>{shopDate(alert.createdAt)}</time>
        {shop.products.some(p => p.id === alert.productId) ?
          <Link className="py-2 text-orange-200" to={"/shop?product=" + alert.productId}>查看赠票 ›</Link> : "已下架"}
      </div>
    </article>)}
  </>;
}
