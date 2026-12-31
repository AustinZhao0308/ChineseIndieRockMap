import { useState } from "react";
import { RefreshCw } from "lucide-react";
import type { CapAdmin, CapStats } from "../lib/caps";
import { useResource } from "../hooks/useResource";
import { Load, Blank, button, card, muted, row, type SectionProps } from "./shop-admin/shared";
import { Products } from "./shop-admin/Products";
import { Orders } from "./shop-admin/Orders";
import { Account, Wallets } from "./shop-admin/Wallets";

const titles = {
  shop: "商品管理",
  "shop-orders": "兑换订单",
  "shop-caps": "瓶盖管理",
  "shop-stats": "福利数据",
};
type Props = { token: string } & (
  { tab: keyof typeof titles; labelId?: never } | { tab?: never; labelId: number }
);

export default function AdminShop({ token, labelId, tab }: Props) {
  const staff = labelId !== undefined;
  const access = { token, staff, base: staff ? "/api/account/caps/label/" + labelId : "/api/admin/caps" };
  const state = useResource<CapAdmin>(access.base, token);
  const [message, say] = useState("");
  const [revision, reset] = useState(0);
  const [labelTab, select] = useState<"shop" | "shop-orders">("shop");
  const section = staff ? labelTab : tab;
  const saved = (notice: string) => {
    say(notice);
    state.refresh();
  };
  return (
    <div className="min-w-0 space-y-4 text-sm text-white [color-scheme:dark]">
      <div className="flex flex-wrap items-center gap-2">
        {staff ? (
          <>
            <button
              className={button + " aria-pressed:bg-orange-400/10 aria-pressed:text-orange-200"}
              aria-pressed={section === "shop"}
              onClick={() => {
                select("shop");
                say("");
              }}
            >
              演出赠票
            </button>
            <button
              className={button + " aria-pressed:bg-orange-400/10 aria-pressed:text-orange-200"}
              aria-pressed={section === "shop-orders"}
              onClick={() => {
                select("shop-orders");
                say("");
              }}
            >
              兑换订单
            </button>
          </>
        ) : (
          <h2 className="text-xl font-bold">{titles[section]}</h2>
        )}
        <button
          type="button"
          className={button + " ml-auto"}
          disabled={state.loading || state.refreshing}
          onClick={() => {
            say("");
            reset((r) => r + 1);
            state.refresh();
          }}
        >
          <RefreshCw size={14} className={state.refreshing ? "motion-safe:animate-spin" : ""} />
          刷新
        </button>
      </div>
      {message && (
        <p role="status" className="text-orange-200">
          {message}
        </p>
      )}
      {state.refreshError && (
        <p role="alert" className="text-orange-200">
          数据未更新，请刷新后确认。
        </p>
      )}
      {!state.value ? (
        <Load {...state} />
      ) : section === "shop" ? (
        <Products access={access} data={state.value} saved={saved} />
      ) : section === "shop-orders" ? (
        <Orders key={revision} access={access} data={state.value} saved={saved} />
      ) : section === "shop-caps" ? (
        <Wallets key={revision} access={access} data={state.value} saved={saved} />
      ) : (
        state.value.stats && (
          <Stats access={access} data={state.value} saved={saved} stats={state.value.stats} />
        )
      )}
    </div>
  );
}

function Stats({ stats: s, access, data, saved }: SectionProps & { stats: CapStats }) {
  const [review, open] = useState<number>();
  const [metric, set] = useState<"signed" | "redeemed">("signed");
  const days = [...s.daily].sort((a, b) => a.day.localeCompare(b.day));
  const peak = Math.max(0, ...days.map((d) => d[metric]));
  const ratio = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) + "%" : "—");
  const top = Math.max(1, ...s.byProduct.map((p) => p.count));
  const tiles = [
    ["今日签到", s.signedToday, "占已绑定手机用户 " + ratio(s.signedToday, s.verifiedUsers)],
    ["本月兑换人数", s.monthUsers ?? "—", "签到用户兑换率 " + ratio(s.monthConverters, s.monthSigned)],
    ["流通瓶盖", s.outstanding, "累计发放 " + s.issued + " · 兑换消耗 " + s.spent],
    ["累计兑换订单", s.redeemed, "共 " + s.users + " 位兑换用户"],
    ["已交付赠票", s.fulfilled, "共 " + s.tickets + " 张 · 交付率 " + ratio(s.fulfilled, s.tickets)],
    [
      "赠票实际到场",
      s.attended ?? "—",
      "已开演赠票 " + (s.dueTickets ?? "—") + " 张 · 到场率 " + ratio(s.attended, s.dueTickets),
    ],
  ] as const;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 @xl:grid-cols-3 @xl:gap-3">
        {tiles.map(([name, n, caption]) => (
          <div className={card + " wrap-anywhere p-3 @xl:p-4"} key={name}>
            <span className="text-white/75">{name}</span>
            <p className="my-1 text-3xl font-semibold tabular-nums">{n.toLocaleString()}</p>
            <p className={muted}>{caption}</p>
          </div>
        ))}
      </div>
      <div className={card}>
        <div className={row}>
          <b className="mr-auto">近 30 天 · 北京时间</b>
          {(["signed", "redeemed"] as const).map((key) => (
            <button
              key={key}
              className="rounded-lg px-3 py-2 text-white/65 aria-pressed:bg-orange-400/10 aria-pressed:text-orange-200"
              aria-pressed={key === metric}
              onClick={() => set(key)}
            >
              {key === "signed" ? "签到" : "兑换"}
            </button>
          ))}
        </div>
        {days.length ? (
          <div className="px-4 pb-4">
            {peak === 0 ? (
              <Blank>近 30 天暂无{metric === "signed" ? "签到" : "兑换"}记录</Blank>
            ) : (
              <div aria-hidden className="flex h-32 items-end gap-1 border-b border-white/10">
                {days.map((d) => (
                  <div
                    key={d.day}
                    title={d.day + " · " + d[metric]}
                    style={{ height: (d[metric] / peak) * 100 + "%" }}
                    className={
                      "min-h-px flex-1 rounded-t-sm " + (d[metric] ? "bg-orange-300/80" : "bg-white/15")
                    }
                  />
                ))}
              </div>
            )}
            <div className={"mt-1 flex justify-between " + muted}>
              <span>{days[0].day}</span>
              <span>{days.at(-1)?.day}</span>
            </div>
            <details className="mt-3">
              <summary className="cursor-pointer text-orange-200">每日数据</summary>
              <table className="mt-2 w-full text-right tabular-nums">
                <thead>
                  <tr>
                    <th className="text-left">日期</th>
                    <th>签到人数</th>
                    <th>兑换订单</th>
                  </tr>
                </thead>
                <tbody>
                  {days
                    .slice()
                    .reverse()
                    .map((d) => (
                      <tr className="border-t border-white/10" key={d.day}>
                        <td className="py-2 text-left">{d.day}</td>
                        <td>{d.signed}</td>
                        <td>{d.redeemed}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </details>
          </div>
        ) : (
          <Blank>暂无数据</Blank>
        )}
      </div>
      <section className={card + " p-4"}>
        <h3 className="font-semibold">商品兑换量</h3>
        {s.byProduct.length ? (
          s.byProduct.map((p, i) => (
            <div key={i} className="mt-4">
              <div className="flex justify-between gap-2 wrap-anywhere">
                <span>{p.name}</span>
                <span>{p.count}</span>
              </div>
              <div className="mt-2 h-1 rounded bg-white/5">
                <div className="h-full rounded bg-orange-300" style={{ width: (p.count / top) * 100 + "%" }} />
              </div>
            </div>
          ))
        ) : (
          <Blank>暂无兑换记录</Blank>
        )}
      </section>
      <p className={muted}>
        订单不含已退回的记录。
        {s.monthSigned != null && (
          <>
            本月有 {s.monthSigned} 人签到，其中 {s.monthConverters} 人兑换商品。
          </>
        )}
        到场率按已开演的赠票及确认到场记录计算。
      </p>
      <section className={card + " divide-y divide-white/10"}>
        <div className="p-4">
          <h3 className="font-semibold">重复签到提醒</h3>
          <p className={muted}>同一用户单日重复请求超过 10 次时提醒。请先核实原因，网络重试也可能触发提醒。</p>
        </div>
        {!s.flags?.length ? (
          <Blank>暂无需要关注的记录</Blank>
        ) : (
          s.flags.map((f) => (
            <div key={f.userId + ":" + f.day} className={row}>
              <span className="min-w-0 flex-1 basis-36 wrap-anywhere">
                {f.name} <span className={muted}>#{f.userId}</span>
              </span>
              <span className={muted}>
                {f.day} · 重复 {f.attempts} 次
              </span>
              <button className={button} onClick={() => open(f.userId)}>
                查看账户
              </button>
            </div>
          ))
        )}
      </section>
      {review != null && (
        <Account
          id={review}
          access={access}
          data={data}
          close={() => open(undefined)}
          saved={(message) => {
            open(undefined);
            saved(message);
          }}
        />
      )}
    </>
  );
}
