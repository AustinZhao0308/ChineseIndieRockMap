import { useState } from "react";
import { Package, Plus, Ticket, X } from "lucide-react";
import type { CapProduct, CapShow, CapVariant } from "../../lib/caps";
import {
  Blank,
  Dialog,
  Field,
  Picture,
  SearchBox,
  ShowPicker,
  button,
  card,
  fromLocal,
  input,
  localTime,
  muted,
  pill,
  primary,
  request,
  row,
  useAction,
  when,
  type SectionProps,
} from "./shared";

export function Products(props: SectionProps) {
  const { data, access, saved } = props;
  const [edit, setEdit] = useState<CapProduct | "ticket" | "physical">();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const visible = data.products.filter(
    (p) =>
      (!filter || p.kind === filter || (filter === "draft" && !p.active)) &&
      [p.name, p.label, p.show?.title, p.show?.place].join(" ").toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox placeholder="搜索商品、场地或厂牌" onChange={setSearch} />
        {!access.staff && (
          <select
            className={input + " w-auto!"}
            aria-label="商品筛选"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">全部商品</option>
            <option value="physical">实体商品</option>
            <option value="ticket">演出赠票</option>
            <option value="draft">未上架</option>
          </select>
        )}
        {!access.staff && (
          <button className={button} onClick={() => setEdit("physical")}>
            <Plus size={16} />
            实体商品
          </button>
        )}
        <button className={primary} onClick={() => setEdit("ticket")}>
          <Plus size={16} />
          {access.staff ? "新增赠票" : "演出赠票"}
        </button>
      </div>
      {access.staff && (
        <p className={muted}>赠票提交后由平台管理员确认上架。需要调整库存或下架，请联系管理员。</p>
      )}
      <div className={card + " divide-y divide-white/[.08]"}>
        {!visible.length && <Blank>暂无匹配的商品</Blank>}
        {visible.map((p) => {
          const icon = p.kind === "ticket" ? <Ticket /> : <Package />;
          const stock = p.variants.reduce((n, v) => n + v.stock, 0);
          const image = p.image || p.show?.image;
          return (
            <div key={p.id} className={row}>
              <div className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-white/5 text-orange-200/70 @xl:size-16">
                {image ? <img loading="lazy" className="size-full object-contain" alt="" src={image} /> : icon}
              </div>
              <div className="min-w-0 flex-1 basis-40 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="text-sm">{p.name}</b>
                  <span className={p.active && p.available ? "text-xs text-emerald-300" : pill}>
                    {p.active ? (p.available ? "兑换中" : p.reason || "暂不可兑") : "未上架"}
                  </span>
                </div>
                <p className={muted}>
                  {p.kind === "ticket" ? "演出赠票" : p.pickup ? "邮寄 / 现场自提" : "实体商品"} ·{" "}
                  {p.label || "猫啤"} · #{p.id}
                </p>
                {p.show && (
                  <p className={muted}>
                    {when(p.show.date)} · {p.show.place}
                  </p>
                )}
              </div>
              <div className="flex flex-1 basis-44 items-center justify-between gap-3 @2xl:flex-none @2xl:basis-60">
                <div className="min-w-0 wrap-anywhere">
                  <b className="text-orange-200">{p.price} 瓶盖</b>
                  <p className={muted}>
                    剩余 {stock} · 每人限兑 {p.limit}
                  </p>
                  {p.variants.length > 1 && (
                    <p className={muted}>{p.variants.map((v) => v.name + " × " + v.stock).join(" / ")}</p>
                  )}
                </div>
                {!access.staff && (
                  <button
                    className={button + " shrink-0"}
                    aria-label={"编辑 " + p.name}
                    onClick={() => setEdit(p)}
                  >
                    编辑
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {edit && (
        <Editor
          {...props}
          product={typeof edit === "string" ? undefined : edit}
          kind={typeof edit === "string" ? edit : edit.kind}
          close={() => setEdit(undefined)}
          saved={(m) => {
            setEdit(undefined);
            saved(m);
          }}
        />
      )}
    </>
  );
}

function Editor({
  access,
  data,
  product: p,
  kind,
  close,
  saved,
}: SectionProps & { kind: CapProduct["kind"]; product?: CapProduct; close: () => void }) {
  const ticket = kind === "ticket";
  const action = useAction();
  const [show, setShow] = useState<CapShow | null>(p?.show || null);
  const [name, setName] = useState(p?.name || "");
  const [image, setImage] = useState(p?.image || "");
  const [active, setActive] = useState(!!p?.active);
  const [variants, setVariants] = useState<CapVariant[]>(
    p?.variants || [{ name: ticket ? "单人票" : "标准", stock: 0 }],
  );
  const change = (index: number, v: Partial<CapVariant>) =>
    setVariants((prev) => prev.map((item, i) => (i === index ? { ...item, ...v } : item)));
  const fields = ticket ? "演出赠票" : "实体商品";
  const upcoming = data.shows.filter((s) => Date.parse(s.date) > Date.now());
  return (
    <Dialog
      title={(p ? "编辑" : "新增") + fields}
      close={close}
      {...action}
      actions={
        <button type="submit" form="edit-product" className={primary} disabled={action.busy}>
          {action.busy
            ? "处理中…"
            : access.staff
              ? "提交给管理员"
              : active
                ? p?.active
                  ? "保存更改"
                  : "保存并上架"
                : p?.active
                  ? "保存并下架"
                  : "保存商品"}
        </button>
      }
    >
      <form
        id="edit-product"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const text = (field: string) => String(data.get(field) || "").trim();
          void action.run(async (signal) => {
            const startsAt = fromLocal(text("startsAt")),
              endsAt = fromLocal(text("endsAt"));
            if (startsAt && endsAt && startsAt >= endsAt) throw Error("结束时间需晚于开始时间。");
            if (
              variants.some((v) => !v.name.trim()) ||
              new Set(variants.map((v) => v.name.trim())).size !== variants.length
            )
              throw Error("请填写不重复的规格名称。");
            await request(access, "/products", signal, {
              id: p?.id,
              version: p?.version,
              kind,
              name: name.trim(),
              description: text("description"),
              pickup: ticket ? "" : text("pickup"),
              image: access.staff ? show?.image || "" : image.trim(),
              price: Number(text("price")),
              limit: ticket ? 1 : Number(text("limit")),
              variants: variants.map((v) => ({ ...v, name: v.name.trim() })),
              labelId: ticket ? show?.labelId || null : Number(text("labelId")) || null,
              eventId: show?.eventId,
              stop: show?.stop,
              startsAt,
              endsAt,
              cancelUntil: fromLocal(text("cancelUntil")),
              active,
            });
            saved(
              access.staff
                ? "赠票已提交，等待管理员上架。"
                : active
                  ? "商品已保存并上架。"
                  : "商品已保存，当前未上架。",
            );
          });
        }}
      >
        <fieldset className="grid min-w-0 gap-4" disabled={action.busy}>
          {ticket ? (
            <ShowPicker
              shows={upcoming}
              show={show}
              required={active || access.staff}
              choose={(s) => {
                if (!name || name === show?.title || name === "演出赠票")
                  setName((s?.title || "").slice(0, 80));
                if (!image || image === show?.image) setImage(s?.image || "");
                setShow(s);
              }}
            />
          ) : (
            <Field label="提供厂牌">
              <select aria-label="提供厂牌" name="labelId" className={input} defaultValue={p?.labelId || ""}>
                <option value="">平台自营</option>
                {data.labels.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="商品名称">
            <input
              className={input}
              maxLength={80}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          {!access.staff && <Picture {...action} token={access.token} image={image} change={setImage} />}
          <Field label="兑换说明">
            <textarea
              className={input}
              placeholder={ticket ? "请写明找谁领取，以及联系方式。" : "商品材质、尺码说明、发货时间等"}
              rows={3}
              name="description"
              maxLength={1000}
              defaultValue={p?.description}
            />
          </Field>
          {!ticket && (
            <div className="grid gap-1">
              <Field label="现场自提（选填）">
                <textarea
                  className={input}
                  name="pickup"
                  rows={2}
                  maxLength={200}
                  placeholder="填写自提地点、时间与领取方式"
                  defaultValue={p?.pickup || ""}
                />
              </Field>
              <p className={muted}>填写后可选邮寄或自提。留空则仅支持邮寄，已兑换的订单保留原领取方式。</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="价格（瓶盖）">
              <input
                type="number"
                min={150}
                max={1000000}
                required
                className={input}
                name="price"
                defaultValue={p?.price ?? (ticket ? 180 : 150)}
              />
            </Field>
            <Field label="每人限兑">
              <input
                type="number"
                min={1}
                max={100}
                required
                readOnly={ticket}
                className={input + " read-only:text-white/45"}
                name="limit"
                defaultValue={ticket ? 1 : p?.limit || 1}
              />
            </Field>
          </div>
          <div className="grid gap-2">
            <div className="flex items-center justify-between">
              <b>{ticket ? "赠票库存" : "规格与库存"}</b>
              {!ticket && (
                <button
                  type="button"
                  className={button}
                  disabled={variants.length >= 30}
                  onClick={() => setVariants((prev) => [...prev, { name: "", stock: 0 }])}
                >
                  <Plus size={14} />
                  添加规格
                </button>
              )}
            </div>
            {variants.map((v, i) => (
              <div key={i} className="flex min-w-0 items-end gap-2">
                {!ticket && (
                  <Field label="规格">
                    <input
                      required
                      maxLength={30}
                      className={input}
                      value={v.name}
                      onChange={(e) => change(i, { name: e.target.value })}
                      placeholder="例如 M"
                    />
                  </Field>
                )}
                <Field label="剩余数量">
                  <input
                    required
                    type="number"
                    min={0}
                    max={100000}
                    className={input}
                    value={Number.isNaN(v.stock) ? "" : v.stock}
                    onChange={(e) => change(i, { stock: e.target.valueAsNumber })}
                  />
                </Field>
                {variants.length > 1 && (
                  <button
                    type="button"
                    className={button + " min-h-11 shrink-0"}
                    aria-label={"移除规格 " + v.name}
                    onClick={() => setVariants((prev) => prev.filter((_, index) => index !== i))}
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
            ))}
            {p && <p className={muted}>请填写当前剩余库存。已有订单的商品需保留原规格和归属。</p>}
          </div>
          <div className="grid gap-3 border-t border-white/10 pt-4 sm:grid-cols-2">
            <Field label="开始兑换（北京时间）">
              <input
                className={input}
                type="datetime-local"
                name="startsAt"
                defaultValue={localTime(p?.startsAt)}
              />
            </Field>
            <Field label="结束兑换（北京时间）">
              <input
                className={input}
                type="datetime-local"
                name="endsAt"
                defaultValue={localTime(p?.endsAt)}
              />
            </Field>
            {ticket && (
              <Field label="用户退票截止（北京时间）">
                <input
                  className={input}
                  type="datetime-local"
                  name="cancelUntil"
                  defaultValue={localTime(p?.cancelUntil)}
                />
              </Field>
            )}
          </div>
          <p className={muted}>
            {ticket
              ? "留空则上架后立即开放，开演时停止兑换与退票。"
              : "时间留空则上架后立即开放，持续至下架或售罄。实体商品兑换时须填写收货信息。"}
          </p>
          {!access.staff && (
            <label className="flex items-center gap-2 border-t border-white/10 py-3">
              <input
                type="checkbox"
                className="size-4 accent-orange-500"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              在猫啤商店上架
            </label>
          )}
        </fieldset>
      </form>
    </Dialog>
  );
}
