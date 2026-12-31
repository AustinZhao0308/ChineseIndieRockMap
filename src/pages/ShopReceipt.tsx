import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, MapPin, Music2 } from "lucide-react";
import { DistortionWave, type DistortionWaveHandle } from "distortion-waves";
import { BottleCap } from "../components/BottleCap";
import type { CapOrder } from "../lib/caps";
import { primary, shopDate } from "./ShopParts";
import { TicketCode } from "./ShopHistory";
import "./ShopReceipt.css";

const ripple = {
  anticipation: 0.08, travel: 1.15, linger: 0, rimFade: 0.92, hairlineLinger: 0.08,
  hairlineFade: 0.84, particleLife: 0.82, particleCount: 24, particleReach: 88,
  rimStrength: 0.45, rimWidth: 8, strength: 0.56, lead: 72, tail: 110, hairlineOpacity: 0.52,
};

// Only render light on the GPU. The two live DOM layers underneath do the
// wipe so shipping information and the ticket code aren't captured in a texture.
export function ReceiptWave({ source, finish }: { source: RefObject<HTMLButtonElement>; finish: () => void }) {
  const wave = useRef<DistortionWaveHandle>(null);
  useLayoutEffect(() => { wave.current?.play({ source }); }, [source]);
  function release() {
    // Without WebGL the library finishes early. Keep the confirmation under
    // the wipe until it has actually been covered, even on slow devices.
    const panel = source.current?.closest("dialog")?.querySelector(".shop-receipt-fresh");
    const wipe = panel?.getAnimations?.().find(a => "animationName" in a && a.animationName === "receipt-reveal");
    if (wipe) void wipe.finished.then(finish, finish);
    else finish();
  }
  return (
    <DistortionWave ref={wave} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden"
      palette="#ff913b" type="vertical" cornerRadius={24} waveStyle={ripple}
      prewarm={false} live={false} capture={false} resolution={Math.min(window.devicePixelRatio, 1.5)}
      reducedMotion="system" onFinish={release}>
      <div />
    </DistortionWave>
  );
}

type PanelProps = {
  item: Pick<CapOrder, "name" | "kind" | "show">;
  variant: string;
  pickup: boolean;
  art: ReactNode;
  title: string;
  balanceLine: ReactNode;
  children: ReactNode;
  actions: ReactNode;
  fresh?: boolean;
  inactive?: boolean;
};

// Confirmation and receipt share the same ticket layout and action origin.
// On short screens the actions follow the text, never covering a disclosure.
export function ExchangePanel({ item, variant, pickup, art, title, balanceLine, children, actions, fresh, inactive }: PanelProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const ticket = item.kind === "ticket";
  return (
    <div inert={inactive} className={"shop-panel absolute inset-0 overflow-y-auto overscroll-contain wrap-anywhere" +
      (fresh ? " shop-receipt-fresh" : "")}>
      <div className="flex min-h-full flex-col gap-4 px-4 pt-5 pb-1 min-[430px]:pt-7 sm:px-5">
        <div className="mb-auto">
          <header className="mb-4 space-y-1.5 text-center">
            {art}
            <h2 ref={heading} tabIndex={-1} className="text-xl font-bold outline-none">{title}</h2>
            <p className="text-sm text-white/75 tabular-nums">{balanceLine}</p>
          </header>
          <div className="shop-receipt-detail overflow-hidden rounded-2xl bg-[#2a231e] text-left">
            <div className="space-y-1.5 px-4 py-3">
              <p aria-hidden className="font-mono text-[11px] font-bold tracking-[.14em] text-[#ffab64]">
                CATBEER / {ticket ? "LIVE" : "MERCH"}
              </p>
              <h3 className="text-base leading-snug font-semibold">{item.name}</h3>
              {item.show ? <div className="space-y-1 text-sm leading-5 text-white/70 [&>p]:flex [&>p]:gap-2 [&_svg]:mt-0.5 [&_svg]:shrink-0">
                <p><CalendarDays size={15} aria-hidden /><time dateTime={item.show.date}>{shopDate(item.show.date)}</time></p>
                <p><MapPin size={15} aria-hidden />{item.show.place}</p>
                {!!item.show.bands.length && <p><Music2 size={15} aria-hidden />{item.show.bands.join(" / ")}</p>}
              </div> : !ticket && <p className="text-sm text-white/70">
                {variant && variant !== "标准" && variant + " · "}{pickup ? "现场自提" : "快递邮寄"}
              </p>}
            </div>
            <div aria-hidden className="shop-receipt-perforation" />
            <div className={ticket ? "grid items-center min-h-[6.75rem]" : ""}>{children}</div>
          </div>
        </div>
        <div className="flex flex-col text-center text-sm">{actions}</div>
      </div>
    </div>
  );
}

type Props = { order: CapOrder; balance: number; heading: string; fresh: boolean; close: () => void };

export default function ShopReceipt({ order, balance, heading, fresh, close }: Props) {
  const ticket = order.kind === "ticket";
  const pending = order.status === "pending";
  return (
    <ExchangePanel item={order} variant={order.variant} pickup={!!order.pickup} title={heading} fresh={fresh}
      art={<div className="shop-receipt-cap"><BottleCap size={62} /></div>}
      balanceLine={<>{fresh ? <>已用 {order.price} 瓶盖 · </> : "未重复扣除瓶盖 · "}余额 {balance} 瓶盖</>}
      actions={<>
        <Link to="/shop/orders" replace className={primary + " min-h-12"}>查看我的兑换</Link>
        <button type="button" onClick={close} className="min-h-11 text-white/65 hover:text-white">返回商店</button>
      </>}>
      {ticket && pending && order.code ? <TicketCode code={order.code} embedded /> :
        <p className="px-4 py-3 text-sm leading-6 text-white/75">
          {!pending || ticket ? "在「我的兑换」中查看订单状态" : order.pickup ? "自提地点 · " + order.pickup : "可在「我的兑换」查看发货进度"}
        </p>}
    </ExchangePanel>
  );
}
