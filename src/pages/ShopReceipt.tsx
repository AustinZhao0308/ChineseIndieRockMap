import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, MapPin, Music2, X } from "lucide-react";
import { DistortionWave, type DistortionWaveHandle } from "distortion-waves";
import { BottleCap } from "../components/BottleCap";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import type { CapOrder } from "../lib/caps";
import { primary, shopDate } from "./ShopParts";
import { TicketCode } from "./ShopHistory";
import "./ShopReceipt.css";

const ripple = {
  anticipation: 0.08, travel: 2.2, linger: 0, rimFade: 1.7, hairlineLinger: 0.25,
  hairlineFade: 1.55, particleLife: 1.75, particleCount: 64, rimStrength: 0.42,
};

type Props = { order: CapOrder; balance: number; recovered: boolean; close: () => void };

export default function ShopReceipt({ order, balance, recovered, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const cap = useRef<HTMLDivElement>(null);
  const wave = useRef<DistortionWaveHandle>(null);
  const [playing, setPlaying] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const ticket = order.kind === "ticket";
  const pending = order.status === "pending";
  const success = pending && !recovered;
  const heading = success ? "兑换成功" : "已找到兑换记录";
  useBodyScrollLock(true);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    title.current?.focus({ preventScroll: true });
    // Measure only once the dialog is in the top layer. The live receipt
    // and its copy controls are never part of the WebGL texture.
    wave.current?.play({ source: cap });
    return () => el.close();
  }, []);

  return (
    <dialog ref={dialog} aria-label={heading}
      onCancel={e => { e.preventDefault(); close(); }}
      className="shop-receipt fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 p-0 text-white backdrop:bg-black/75">
      {playing && success && (
        <DistortionWave ref={wave} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden"
          palette="sunset" type="center" cornerRadius={0} waveStyle={ripple}
          prewarm={false} live={false} capture={false} resolution={Math.min(window.devicePixelRatio, 1.5)}
          reducedMotion="system" onFinish={() => setPlaying(false)}>
          <div />
        </DistortionWave>
      )}
      <div className="shop-receipt-scroll relative flex h-full flex-col overflow-y-auto overscroll-contain">
        <div className="mx-auto my-auto w-full max-w-sm shrink-0 text-center wrap-anywhere">
          <div ref={cap} className="mx-auto size-[88px]">
            <div className="shop-receipt-cap"><BottleCap size={88} /></div>
          </div>
          <h2 ref={title} tabIndex={-1} className="mt-4 text-2xl font-bold outline-none">{heading}</h2>
          <p className="mt-2 text-sm text-white/75 tabular-nums">
            {success ? <>已用 {order.price} 瓶盖 · </> : "未重复扣除瓶盖 · "}余额 {balance} 瓶盖
          </p>
          <div className="shop-receipt-detail my-6 overflow-hidden rounded-2xl bg-[#201c19] text-left shadow-2xl">
            <div className="space-y-2 p-5">
              <p aria-hidden className="font-mono text-xs font-bold tracking-[.14em] text-[#ff8454]">
                CATBEER / {ticket ? "LIVE" : "MERCH"}
              </p>
              <h3 className="text-lg font-semibold leading-snug">{order.name}</h3>
              {order.show ? <div className="space-y-1 text-sm leading-5 text-white/70 [&>p]:flex [&>p]:gap-2 [&_svg]:mt-0.5 [&_svg]:shrink-0">
                <p><CalendarDays size={15} aria-hidden /><time dateTime={order.show.date}>{shopDate(order.show.date)}</time></p>
                <p><MapPin size={15} aria-hidden />{order.show.place}</p>
                {!!order.show.bands.length && <p><Music2 size={15} aria-hidden />{order.show.bands.join(" / ")}</p>}
              </div> : !ticket && <p className="text-sm text-white/70">{order.variant} · {order.pickup ? "现场自提" : "快递邮寄"}</p>}
            </div>
            <div aria-hidden className="shop-receipt-perforation" />
            {ticket && pending && order.code ? <TicketCode code={order.code} embedded /> :
              <p className="p-5 text-sm leading-6 text-white/75">
                {!pending || ticket ? "在「我的兑换」中查看订单状态" : order.pickup ? "自提地点 · " + order.pickup : "可在「我的兑换」查看发货进度"}
              </p>}
          </div>
          <Link to="/shop/orders" replace className={primary + " w-full py-3.5"}>查看我的兑换</Link>
          <button type="button" onClick={close} className="mt-1 min-h-11 px-5 text-sm text-white/70 hover:text-white">返回商店</button>
        </div>
        <button type="button" aria-label="关闭" onClick={close}
          className="absolute top-[calc(.5rem+env(safe-area-inset-top))] right-[calc(.5rem+env(safe-area-inset-right))] grid size-11 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white">
          <X size={21} />
        </button>
      </div>
    </dialog>
  );
}
