import { useRef, useState } from "react";
import { Plus, SlidersHorizontal } from "lucide-react";
import { BottleCap } from "../../components/BottleCap";
import { useResource } from "../../hooks/useResource";
import type { CapBadge, CapEntry, CapShow, CapUser } from "../../lib/caps";
import {
  Blank,
  Dialog,
  Field,
  Load,
  Pages,
  Picture,
  previewImage,
  SearchBox,
  ShowPicker,
  button,
  card,
  input,
  muted,
  primary,
  request,
  row,
  useAction,
  when,
  type SectionProps,
} from "./shared";

export function Wallets(props: SectionProps) {
  const { access, data, saved } = props;
  const [panel, open] = useState<"rules" | "badge" | number>();
  const [q, search] = useState("");
  const [revision, reset] = useState(0);
  const close = () => open(undefined);
  const modal = {
    ...props,
    close,
    saved: (message: string) => {
      close();
      reset((n) => n + 1);
      saved(message);
    },
  };
  return (
    <>
      <div className={card}>
        <div className={row + " justify-between"}>
          <div className="flex items-center gap-3">
            <BottleCap size={40} />
            <div>
              <b>发放规则</b>
              <p className={muted}>
                签到 +{data.rules.daily} · 每累计 7 天 +{data.rules.bonus} · 到场 +{data.rules.attendance}
              </p>
            </div>
          </div>
          <button className={button} onClick={() => open("rules")}>
            <SlidersHorizontal size={15} />
            修改规则
          </button>
        </div>
        <div className={row + " justify-between border-t border-white/10"}>
          <div>
            <b>限定瓶盖</b>
            <p className={muted}>可在用户详情中发放，不占用可兑换余额。</p>
          </div>
          <button className={button} onClick={() => open("badge")}>
            <Plus size={15} />
            新建限定瓶盖
          </button>
        </div>
        {data.badges.length > 0 && (
          <div className="flex max-h-48 flex-wrap gap-x-5 gap-y-3 overflow-y-auto px-4 pb-4">
            {data.badges.map((b) => (
              <div className="flex min-w-0 items-center gap-2 wrap-anywhere" key={b.id} title={b.description}>
                <BottleCap size={32} image={b.image} />
                <span>{b.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <b className="mr-auto">用户余额</b>
        <div className="min-w-0 flex-1 basis-44 @md:max-w-72">
          <SearchBox placeholder="搜索昵称或用户 ID" onChange={search} />
        </div>
      </div>
      <Pages<CapUser>
        key={revision}
        access={access}
        path="/users"
        params={{ q }}
        cursor={(u) => u.userId}
        empty="暂无匹配的用户"
      >
        {(u) => (
          <div key={u.userId} className={row}>
            <div className="min-w-0 flex-1 basis-40 wrap-anywhere">
              <p>
                <b>{u.name}</b> <span className={muted}>#{u.userId}</span>{" "}
                {u.suspended && <span className="text-orange-300">已暂停</span>}
              </p>
              <p className={muted}>
                {!u.verified ? "尚未绑定手机 · " : ""}累计签到 {u.days} 天 {u.lastDay && " · 上次 " + u.lastDay}
              </p>
            </div>
            <div className="flex flex-1 basis-40 items-center justify-between gap-3 @xl:flex-none @xl:basis-48">
              <span className="font-semibold tabular-nums text-orange-200">{u.balance} 瓶盖</span>
              <button
                className={button}
                onClick={() => open(u.userId)}
                aria-label={"管理 " + u.name + " 的瓶盖"}
              >
                管理
              </button>
            </div>
          </div>
        )}
      </Pages>
      {panel === "rules" && <Rules {...modal} />}
      {panel === "badge" && <Badge {...modal} />}
      {typeof panel === "number" && <Account {...modal} id={panel} />}
    </>
  );
}

type Modal = SectionProps & { close: () => void };

function Rules({ access, data, close, saved }: Modal) {
  const action = useAction();
  return (
    <Dialog
      title="修改发放规则"
      close={close}
      {...action}
      actions={
        <button type="submit" form="edit-rules" className={primary} disabled={action.busy}>
          保存规则
        </button>
      }
    >
      <form
        id="edit-rules"
        onSubmit={(e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          void action.run(async (signal) => {
            await request(access, "/rules", signal, {
              daily: Number(values.get("daily")),
              bonus: Number(values.get("bonus")),
              attendance: Number(values.get("attendance")),
            });
            saved("发放规则已更新。");
          });
        }}
      >
        <fieldset className="grid min-w-0 gap-4" disabled={action.busy}>
          <Field label="每日签到">
            <input
              className={input}
              type="number"
              name="daily"
              min={1}
              max={50}
              required
              defaultValue={data.rules.daily}
            />
          </Field>
          <Field label="每累计签到 7 天额外奖励">
            <input
              className={input}
              type="number"
              name="bonus"
              min={0}
              max={100}
              required
              defaultValue={data.rules.bonus}
            />
          </Field>
          <Field label="确认到场奖励">
            <input
              className={input}
              type="number"
              name="attendance"
              min={0}
              max={100}
              required
              defaultValue={data.rules.attendance}
            />
          </Field>
          <p className={muted}>签到按北京时间计算，不连续也保留进度。新规则仅影响之后的发放。</p>
        </fieldset>
      </form>
    </Dialog>
  );
}

function Badge({ access, close, saved }: Modal) {
  const [image, setImage] = useState("");
  const action = useAction();
  return (
    <Dialog
      title="新建限定瓶盖"
      close={close}
      {...action}
      actions={
        <button type="submit" form="new-badge" className={primary} disabled={action.busy || !image.trim()}>
          创建
        </button>
      }
    >
      <form
        id="new-badge"
        onSubmit={(e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          void action.run(async (signal) => {
            await request(access, "/badges", signal, { ...Object.fromEntries(values), image: image.trim() });
            saved("限定瓶盖已创建，可选择用户发放。");
          });
        }}
      >
        <fieldset className="grid min-w-0 gap-4" disabled={action.busy}>
          <div className="flex items-center gap-3">
            <BottleCap size={64} image={previewImage(image)} />
            <div className="min-w-0 flex-1">
              <Field label="限定瓶盖名称">
                <input required name="name" maxLength={80} placeholder="例如 猫啤周年纪念" className={input} />
              </Field>
            </div>
          </div>
          <Picture {...action} token={access.token} image={image} change={setImage} />
          <Field label="纪念说明">
            <textarea rows={3} name="description" maxLength={1000} className={input} />
          </Field>
        </fieldset>
      </form>
    </Dialog>
  );
}

type AccountData = { user: CapUser; entries: CapEntry[]; badges: CapBadge[] };
type Mode = "adjust" | "suspend" | "resume" | "badge" | "attend" | "ledger";
export function Account({ access, data, saved, close, id }: Modal & { id: number }) {
  const account = useResource<AccountData>(access.base + "/users/" + id, access.token);
  const [mode, choose] = useState<Mode>("ledger");
  const [show, pick] = useState<CapShow | null>(null);
  const [badgeId, select] = useState(0);
  const [delta, change] = useState(0);
  const user = account.value?.user;
  const action = useAction();
  const retry = useRef({ payload: "", id: "" });
  const badges = data.badges.filter((b) => !account.value?.badges.some((earned) => b.id === earned.id));
  const badge = badges.find((b) => b.id === badgeId);
  const operations = {
    ledger: "瓶盖明细",
    adjust: "调整余额",
    attend: "确认到场",
    badge: "限定瓶盖",
    suspend: "暂停使用",
    resume: "恢复使用",
  };
  const buttons: Mode[] = ["ledger", "adjust", "attend", "badge", user?.suspended ? "resume" : "suspend"];
  return (
    <Dialog
      title={"瓶盖管理 · #" + id}
      close={close}
      {...action}
      actions={
        mode !== "ledger" &&
        user && (
          <button
            type="submit"
            className={primary}
            form="account-action"
            disabled={
              action.busy ||
              (mode === "adjust" && (!delta || user.balance + delta < 0)) ||
              (mode === "attend" && (!show || !data.rules.attendance || !user.verified || user.suspended)) ||
              (mode === "badge" && !badge)
            }
          >
            {mode === "attend"
              ? "发放 " + data.rules.attendance + " 瓶盖"
              : mode === "badge"
                ? "确认发放限定瓶盖"
                : "确认" + operations[mode]}
          </button>
        )
      }
    >
      {!account.value || !user ? (
        <Load {...account} />
      ) : (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 wrap-anywhere">
              <b className="text-lg">{user.name}</b>
              <p className={muted}>
                累计签到 {user.days} 天 ·{" "}
                {user.suspended ? "瓶盖功能已暂停" : user.verified ? "已绑定手机" : "尚未绑定手机"}
              </p>
            </div>
            <span className="text-orange-200">
              瓶盖余额 <b className="ml-1 text-xl">{user.balance}</b>
            </span>
          </div>
          <div className="flex flex-wrap gap-1 border-b border-white/10 pb-3">
            {buttons.map((k) => (
              <button
                type="button"
                key={k}
                disabled={action.busy}
                className="rounded-lg px-2.5 py-2 text-white/70 hover:text-white aria-pressed:bg-orange-400/10 aria-pressed:text-orange-200"
                aria-pressed={k === mode}
                onClick={() => {
                  action.clearError();
                  choose(k);
                }}
              >
                {operations[k]}
              </button>
            ))}
          </div>
          {mode === "ledger" ? (
            <>
              {account.value.badges.length > 0 && (
                <div className="flex flex-wrap gap-3">
                  {account.value.badges.map((b) => (
                    <span key={b.id} className="flex items-center gap-1">
                      <BottleCap size={24} image={b.image} />
                      {b.name}
                    </span>
                  ))}
                </div>
              )}
              {!account.value.entries.length ? (
                <Blank>暂无瓶盖明细</Blank>
              ) : (
                <div className="divide-y divide-white/10">
                  <p className={muted}>瓶盖明细 · 最近 100 笔 · 北京时间</p>
                  {account.value.entries.map((e) => (
                    <div key={e.id} className="flex justify-between gap-4 py-2">
                      <div className="min-w-0 wrap-anywhere">
                        <span>{e.reason}</span>
                        <p className={muted}>{when(e.createdAt)}</p>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <b className={e.delta > 0 ? "text-orange-200" : ""}>
                          {e.delta > 0 ? "+" : ""}
                          {e.delta}
                        </b>
                        <p className={muted}>余额 {e.balance}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <form
              key={mode}
              id="account-action"
              onSubmit={(e) => {
                e.preventDefault();
                const values = new FormData(e.currentTarget);
                const reason =
                  String(values.get("reason") || "").trim() ||
                  (mode === "badge" && badge
                    ? "限定瓶盖 · " + badge.name
                    : mode === "attend" && show
                      ? "确认到场 · " + show.title + " · " + when(show.date)
                      : "");
                const payload = {
                  action: mode,
                  reason,
                  delta: mode === "adjust" ? delta : undefined,
                  badgeId: mode === "badge" ? badge?.id : undefined,
                  eventId: mode === "attend" ? show?.eventId : undefined,
                  stop: mode === "attend" ? show?.stop : undefined,
                };
                // A retry after a lost response must not credit the account twice.
                const text = JSON.stringify(payload);
                if (retry.current.payload !== text) retry.current = { payload: text, id: crypto.randomUUID() };
                void action.run(async (signal) => {
                  await request(access, "/users/" + id, signal, { ...payload, requestId: retry.current.id });
                  saved(user.name + " · " + (mode === "badge" ? "已发放限定瓶盖" : operations[mode] + "成功"));
                });
              }}
            >
              <fieldset className="grid min-w-0 gap-4" disabled={action.busy}>
                {mode === "adjust" && (
                  <>
                    <Field label="调整数量（增加填正数，扣减填负数）">
                      <input
                        required
                        className={input}
                        type="number"
                        min={-10000}
                        max={10000}
                        value={Number.isNaN(delta) ? "" : delta}
                        onChange={(e) => change(e.target.valueAsNumber)}
                      />
                    </Field>
                    {!!delta && (
                      <p className="text-orange-200">
                        {user.balance + delta < 0
                          ? "余额不足"
                          : "调整后余额 " + (user.balance + delta) + " 瓶盖"}
                      </p>
                    )}
                  </>
                )}
                {mode === "attend" && (
                  <>
                    <ShowPicker
                      required
                      shows={data.shows.filter((s) => Date.parse(s.date) <= Date.now())}
                      show={show}
                      choose={pick}
                    />
                    <p className="text-orange-200">
                      {user.suspended
                        ? "瓶盖功能已暂停。"
                        : !user.verified
                          ? "需要用户先绑定手机号。"
                          : data.rules.attendance
                            ? "请核实本人已到场。每人每场仅可领取一次，同时会记录演出足迹。"
                            : "到场奖励已关闭，请先修改发放规则。"}
                    </p>
                  </>
                )}
                {mode === "badge" && (
                  <Field label="可发放的限定瓶盖">
                    <select
                      className={input}
                      required
                      value={badgeId || ""}
                      onChange={(e) => select(Number(e.target.value))}
                    >
                      <option value="">{badges.length ? "选择限定瓶盖" : "暂无可发放的限定瓶盖"}</option>
                      {badges.map((b) => (
                        <option value={b.id} key={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                {mode === "suspend" && (
                  <p>暂停后该用户将无法签到、领取到场奖励或兑换商品。已兑换的订单仍可在「兑换订单」中处理。</p>
                )}
                <Field label={"操作原因" + (mode === "attend" || mode === "badge" ? "（选填）" : "（必填）")}>
                  <textarea
                    rows={2}
                    maxLength={200}
                    required={mode !== "attend" && mode !== "badge"}
                    className={input}
                    name="reason"
                    placeholder="请勿填写个人隐私信息"
                  />
                </Field>
              </fieldset>
            </form>
          )}
        </div>
      )}
    </Dialog>
  );
}
