
import { loadPage } from "../components/loadPage";
import { useSession } from "../hooks/useSession";
import { useState } from "react";
import { useResource } from "../hooks/useResource";
import { compressImageForUpload } from "../lib/imageCompression";
import { adminFetch } from "../lib/adminFetch";
import { Fields, useRegions } from "./MapSubmissionPage";
import type { SubmissionFields } from "../lib/mapSubmissions";

const LabelShop = loadPage(() => import("./AdminShop"));

const kinds = { band: "乐队", venue: "场地", label: "厂牌" };
type Kind = keyof typeof kinds;
type Identity = {
  id: number;
  name: string;
  city: string;
  kind: Kind;
  managed?: number;
  hidden?: number;
};
type Claim = Identity & {
  nickname: string;
  userId: number;
  target: number;
  reason: string;
  state: string;
  proof: string;
};
type Data = {
  options: Identity[];
  bound: Identity[];
  pending: Claim[];
  requests: Claim[];
  bands: { id: number; name: string; labelId: number }[];
  events?: {id:number;labelId:number;title:string;date:string}[];
  members?: {id:number;labelId:number;name:string}[];
};
const field =
  "w-full min-w-0 rounded-lg border border-white/15 bg-stone-950 p-2.5 text-sm";
const button =
  "rounded-lg border border-white/15 px-3 py-2 text-sm hover:border-orange-300 disabled:opacity-50";
const primary = button + " text-orange-200 bg-orange-400/10";
const title = (d: Identity) =>
  kinds[d.kind] + " · " + d.name + (d.city ? " · " + d.city : "");
function Selector({
  data,
  bind,
  busy,
  admin = false,
}: {
  data: Data;
  bind: (i: Identity, proof: string) => void;
  busy: boolean;
  admin?: boolean;
}) {
  const [kind, set] = useState<Kind>("band"),
    [q, query] = useState(""),
    [target, pick] = useState<number>(),
    [proof, note] = useState("");
  const options = data.options.filter(
    (d) =>
      d.kind === kind &&
      title(d).toLowerCase().includes(q.trim().toLowerCase()),
  );
  const selected = options.find((d) => d.id === target);
  return (
    <div className="grid gap-3">
      <div className="flex gap-2">
        {(Object.keys(kinds) as Kind[]).map((k) => (
          <button
            key={k}
            onClick={() => {
              set(k);
              pick(undefined);
              query("");
            }}
            className={kind === k ? primary : button}
          >
            {kinds[k]}
          </button>
        ))}
      </div>
      <input
        className={field}
        placeholder={"查找" + kinds[kind]}
        value={q}
        onChange={(e) => {
          query(e.target.value);
          pick(undefined);
        }}
      />
      <select
        className={field}
        value={target || ""}
        onChange={(e) => pick(Number(e.target.value))}
      >
        <option value="">选择{kinds[kind]}</option>
        {options.map((i) => (
          <option key={i.id} value={i.id}>
            {title(i)} · #{i.id}
          </option>
        ))}
      </select>
      {!admin && (
        <textarea
          className={field}
          aria-label="核实说明"
          value={proof}
          maxLength={500}
          placeholder="说明你的职责，附可核实的公开链接。仅供管理员查看，请勿提交证件或密码。"
          onChange={(e) => note(e.target.value)}
        />
      )}
      <p className="text-xs text-stone-400">
        绑定后将在个人主页公开身份，可直接
        {kind === "label"
          ? "新增和管理旗下乐队、发布主办演出"
          : "修改该条目资料"}
        。
      </p>
      <button
        disabled={busy || !selected || (!admin && !proof.trim())}
        className={primary}
        onClick={() => selected && bind(selected, proof)}
      >
        {admin ? "绑定并授权" : "提交认领申请"}
      </button>
    </div>
  );
}
export function Claims({
  token,
  user,
  changed,
  admin = false,
}: {
  token: string;
  user?: { id: number; nickname: string };
  changed?: () => void;
  admin?: boolean;
}) {
  const session = useSession();
  const api = admin ? "/api/admin/claims" : "/api/account/claims";
  const {
    value: d,
    error,
    retry,
  } = useResource<Data>(api + (user ? "?user=" + user.id : ""), token);
  const [msg, say] = useState(""),
    [busy, wait] = useState(false);
  const [shopLabel, setShopLabel] = useState<number>();
  const [edit, start] = useState<{
    identity: Identity;
    action: string;
    band: number;
    eventId?: number;
  }>();
  async function send(body: object, url = api) {
    wait(true);
    say("");
    try {
      const r = await (admin ? adminFetch : fetch)(url, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      const result = await r.json().catch(() => null);
      if (!r.ok || !result?.ok)
        throw Error(result?.error || "操作失败，请刷新重试");
      changed?.();
      start(undefined);
      say(url === api ? "操作成功" : "已保存到地图");
      retry();
      return true;
    } catch (e) {
      say((e as Error).message);
      return false;
    } finally {
      wait(false);
    }
  }
  const shop = !admin && d?.bound.find(i => i.kind === "label" && i.managed && i.id === shopLabel);
  if (!d)
    return error ? (
      <button onClick={retry}>{error} · 重试</button>
    ) : (
      <p>正在加载身份…</p>
    );
  return (
    <section className="grid min-w-0 gap-4 border-y border-white/10 py-4 text-sm">
      {!shop && <div className="flex items-center justify-between gap-3 font-semibold">
        {admin ? "身份认领 · 待审 " + d.pending.length : "身份与管理"}
        <button className={button} onClick={retry}>
          刷新
        </button>
      </div>}
      {msg && !shop && (
        <p role="status" className="text-orange-200">
          {msg}
        </p>
      )}
      {admin &&
        d.pending.map((i) => (
          <div key={i.id} className="grid gap-2 rounded-xl bg-white/5 p-4">
            <strong>
              {i.nickname} #{i.userId} 申请认领 {title(i)} #{i.target}
            </strong>
            <p className="whitespace-pre-wrap wrap-anywhere text-stone-300">
              {i.proof}
            </p>
            <div className="flex gap-2">
              <button
                disabled={busy}
                className={primary}
                onClick={() =>
                  confirm(
                    "确认已核实 " +
                      i.nickname +
                      " 的身份并授予 " +
                      title(i) +
                      " 管理权限？",
                  ) && send({ action: "approve", id: i.id })
                }
              >
                通过并授权
              </button>
              <button
                disabled={busy}
                className={button}
                onClick={() => {
                  const reason = prompt("驳回理由（申请人可见）");
                  if (reason?.trim())
                    send({ action: "reject", id: i.id, reason });
                }}
              >
                驳回
              </button>
            </div>
          </div>
        ))}
      {!admin && !shop &&
        (session.user?.isPlatformAdmin ? (
          <a className={primary} href="/admin">
            平台管理员 · 进入管理后台 ↗
          </a>
        ) : (
          null
        ))}
      {shop ? (
        <div className="@container min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={button} onClick={() => setShopLabel(undefined)}>← 返回</button>
            <strong>{shop.name} · 赠票管理</strong>
          </div>
          <LabelShop key={shop.id} token={token} labelId={shop.id}/>
        </div>
      ) : edit ? (
        <Manager
          {...edit}
          token={token}
          data={d}
          busy={busy}
          cancel={() => start(undefined)}
          save={(values, version) =>
            send(
              {
                kind: edit.identity.kind,
                target: edit.identity.id,
                action: edit.action,
                band: edit.band,
                values,
                version,
              },
              "/api/account/management",
            )
          }
        />
      ) : (
        <>
          {d.bound.map((i) => (
            <div
              key={i.kind + i.id}
              className="flex flex-wrap items-center gap-2"
            >
              <strong>
                {title(i)}
                {i.hidden ? " · 主页隐藏" : " · 主页展示"}
                {i.managed ? " · 可署名、管理" : " · 无管理权限"}
              </strong>
              {admin && <button disabled={busy} className={button} onClick={() =>
                send({action:i.hidden ? "show" : "hide",userId:user?.id,kind:i.kind,target:i.id})}>
                {i.hidden ? "显示在主页" : "从主页隐藏"}
              </button>}
              {!admin &&
                !!i.managed &&
                (i.kind === "label" ? (
                  <>
                    <button
                      className={primary}
                      onClick={() =>
                        start({ identity: i, action: "create", band: 0 })
                      }
                    >
                      新增旗下乐队
                    </button>
                    <button
                      className={primary}
                      onClick={() =>
                        start({ identity: i, action: "event", band: 0 })
                      }
                    >
                      新增主办演出
                    </button>
                    <button type="button" className={primary} onClick={()=>setShopLabel(i.id)}>
                      管理赠票
                    </button>
                    <details className="basis-full space-y-2">
                      <summary className="cursor-pointer py-1">主办演出 · {d.events?.filter(e=>e.labelId===i.id).length || 0}</summary>
                      {d.events?.filter(e=>e.labelId===i.id).map(e=>(
                        <button type="button" key={e.id} className="flex w-full flex-wrap justify-between gap-1 border-t border-white/10 py-2 text-left" onClick={()=>start({identity:i,action:"editEvent",band:0,eventId:e.id})}>
                          <span>{e.title}</span><span className="text-stone-400">{e.date} · 编辑</span>
                        </button>
                      ))}
                    </details>
                    <details className="basis-full space-y-2">
                      <summary className="cursor-pointer py-1">公开成员</summary>
                      <p>{d.members?.filter(m=>m.labelId===i.id).map(m=>m.name).join("、") || "暂无公开成员"}</p>
                      <p className="text-stone-400">成员可申请认领，平台管理员审核通过后才能署名和维护资料。</p>
                    </details>
                    {d.bands
                      .filter((b) => b.labelId === i.id)
                      .map((b) => (
                        <button
                          className={button}
                          key={b.id}
                          onClick={() =>
                            start({ identity: i, action: "edit", band: b.id })
                          }
                        >
                          编辑 · {b.name}
                        </button>
                      ))}
                  </>
                ) : (
                  <button
                    className={primary}
                    onClick={() =>
                      start({ identity: i, action: "edit", band: 0 })
                    }
                  >
                    编辑资料
                  </button>
                ))}
              <button
                disabled={busy}
                className={button}
                onClick={() =>
                  confirm("解除 " + title(i) + " 的绑定和权限？") &&
                  send({
                    action: admin ? "unbind" : "leave",
                    userId: user?.id,
                    kind: i.kind,
                    target: i.id,
                  })
                }
              >
                解绑
              </button>
            </div>
          ))}
          {d.requests?.map((i) => (
            <div className="flex flex-wrap gap-2 items-center" key={i.id}>
              {title(i)} ·{" "}
              {i.state === "pending" ? "待审核" : "已驳回 · " + i.reason}
              <button
                disabled={busy}
                className={button}
                onClick={() => send({ action: "withdraw", id: i.id })}
              >
                {i.state === "pending" ? "撤回" : "移除记录"}
              </button>
            </div>
          ))}
          {admin ? (
            user && (
              <BatchBindings data={d} busy={busy} user={user} send={send} />
            )
          ) : (
            <Selector
              data={d}
              busy={busy}
              bind={(i, proof) => {
                send({ action: "apply", kind: i.kind, target: i.id, proof });
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
type ManagedStop = {
  label:string; start:string; price:string; tickets:{label:string;url:string}[];
};
type ManagedEvent = {
  title:string; description:string; image?:string; ticket?:string; stops:ManagedStop[];
};
function Manager({
  identity: i,
  eventId,
  action,
  band,
  token,
  save,
  cancel,
  busy,
  data,
}: {
  identity: Identity;
  eventId?: number;
  action: string;
  band: number;
  token: string;
  save: (values: object, version?: string) => void;
  cancel: () => void;
  busy: boolean;
  data: Data;
}) {
  const { regions } = useRegions();
  const r = useResource<{ values: SubmissionFields; version: string }>(
    action === "edit"
      ? "/api/account/management/" + i.kind + "/" + i.id + "/" + band
      : null,
    token,
  );
  const [values, set] = useState<SubmissionFields>();
  const event = action === "event" || action === "editEvent";
  const eventRecord = useResource<{values:ManagedEvent;version:string}>(
    eventId ? "/api/account/management/label/" + i.id + "/events/" + eventId : null, token);
  const original = eventRecord.value?.values;
  const [editedStops, setStops] = useState<ManagedStop[]>();
  const stops = editedStops ?? original?.stops ?? [];
  const changeStop = (index:number, changes:Partial<ManagedStop>) =>
    setStops(stops.map((s,n)=> n===index ? {...s,...changes} : s));
  const [poster, setPoster] = useState("");
  const [converting, setConverting] = useState(false);
  const [posterError, setPosterError] = useState("");
  async function choosePoster(file?:File) {
    if (!file) return;
    setConverting(true);
    setPosterError("");
    try {
      const compressed = await compressImageForUpload(file, undefined, undefined, undefined, true);
      const dataURL = await new Promise<string>((resolve, reject)=>{
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("无法读取海报"));
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(compressed);
      });
      setPoster(dataURL);
    } catch (err) { setPosterError((err as Error).message); }
    finally {setConverting(false);}
  }
  if (eventRecord.loading) return <p>正在读取演出…</p>;
  if (eventRecord.error) return <p>{eventRecord.error} <button className={button} onClick={cancel}>返回</button></p>;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (confirm("保存后将直接公开，确认继续？"))
          save(
            event
              ? { ...Object.fromEntries(f), poster:poster.split(",")[1],
                  ...(eventId ? {eventId,stops} : {acts:f.getAll("acts")}) }
              : values || r.value?.values || {},
            eventRecord.value?.version || r.value?.version,
          );
      }}
    >
      <strong>
        {title(i)} ·{" "}
        {event
          ? eventId ? "维护主办演出" : "新增主办演出"
          : action === "edit"
            ? "编辑资料"
            : "新增旗下乐队"}
      </strong>
      {event ? (
        <>
          <input
            className={field}
            required
            name="title"
            defaultValue={original?.title}
            placeholder="演出名称"
          />
          {!eventId && <>
          <label>
            演出时间（北京时间）
            <input
              className={field}
              required
              type="datetime-local"
              name="start"
            />
          </label>
          <select className={field} name="venue" required>
            <option value="">选择场地</option>
            {data.options
              .filter((o) => o.kind === "venue")
              .map((o) => (
                <option value={o.id} key={o.id}>
                  {title(o)}
                </option>
              ))}
          </select>
          <fieldset className="grid max-h-48 overflow-auto gap-2">
            <legend>参演乐队</legend>
            {data.options
              .filter((o) => o.kind === "band")
              .map((o) => (
                <label key={o.id}>
                  <input type="checkbox" name="acts" value={o.id} /> {o.name} ·{" "}
                  {o.city}
                </label>
              ))}
          </fieldset>
          </>}
          <textarea
            defaultValue={original?.description}
            required={!eventId}
            className={field}
            name="description"
            placeholder="演出介绍"
          />
          <div className="flex flex-wrap items-center gap-3">
            {(poster || original?.image) && <img className="max-h-28 max-w-28 rounded object-contain" alt="当前海报" src={poster || original?.image}/>}
            <label className={button+" cursor-pointer"}>
              {converting ? "压缩中…" : original?.image || poster ? "更换海报" : "上传海报"}
              <input className="sr-only" type="file" accept="image/*" disabled={converting || busy}
                onChange={e=>{void choosePoster(e.target.files?.[0]); e.target.value="";}}/>
            </label>
            {poster && <button type="button" onClick={()=>setPoster("")}>撤销更换</button>}
            {posterError && <p role="alert" className="text-red-200">{posterError}</p>}
          </div>
          {!eventId && !poster && <input className={field} type="url" name="image" placeholder="或填写 HTTPS 海报链接"/>}
          {!stops.length && <input className={field} type="url" name="ticket" defaultValue={original?.ticket} placeholder="购票链接（选填）"/>}
          {stops.map((stop,index)=>(
            <fieldset className="grid min-w-0 gap-2 border-t border-white/10 pt-3" key={index}>
              <legend className="pr-2">{stop.label} · {stop.start.slice(0,10)}</legend>
              <input className={field} placeholder="票价或入场说明" value={stop.price} onChange={e=>changeStop(index,{price:e.target.value})}/>
              {stop.tickets.map((ticket,n)=>(
                <div key={n} className="grid grid-cols-[1fr_2fr_auto] gap-2">
                  <input required className={field} aria-label="渠道" value={ticket.label} onChange={e=>changeStop(index,{tickets:stop.tickets.map((t,k)=>k===n?{...t,label:e.target.value}:t)})}/>
                  <input required type="url" className={field} aria-label="购票网址" value={ticket.url} onChange={e=>changeStop(index,{tickets:stop.tickets.map((t,k)=>k===n?{...t,url:e.target.value}:t)})}/>
                  <button type="button" onClick={()=>changeStop(index,{tickets:stop.tickets.filter((_,k)=>k!==n)})}>移除</button>
                </div>
              ))}
              <button type="button" className={button} onClick={()=>changeStop(index,{tickets:[...stop.tickets,{label:"购票",url:""}]})}>添加购票渠道</button>
            </fieldset>
          ))}
          {eventId && <p className="text-stone-400">海报、介绍和票务保存后立即公开。修改阵容、场地和时间请联系平台管理员。</p>}
        </>
      ) : r.loading || r.error ? (
        <span>{r.error || "加载中…"}</span>
      ) : (
        <Fields
          kind={i.kind === "venue" ? "venue" : "band"}
          bandId={action === "edit" ? band || i.id : undefined}
          original={r.value?.values}
          regions={regions}
          values={values || r.value?.values || {}}
          onChange={set}
        />
      )}
      <div className="flex gap-3">
        <button disabled={busy || converting || r.loading || !!r.error} className={primary}>
          {event && !eventId ? "发布演出" : "保存并公开"}
        </button>
        <button type="button" className={button} onClick={cancel}>
          取消
        </button>
      </div>
    </form>
  );
}

function BatchBindings({
  data,
  busy,
  user,
  send,
}: {
  data: Data;
  busy: boolean;
  user: { id: number; nickname: string };
  send: (body: object) => Promise<boolean>;
}) {
  const [chosen, choose] = useState<Identity[]>([]),
    [kind, setKind] = useState<Kind>("band"),
    [q, search] = useState("");
  const key = (i: Identity) => i.kind + ":" + i.id;
  const selected = new Set(chosen.map(key)),
    bound = new Set(data.bound.filter((i) => i.managed).map(key));
  const matches = data.options.filter(
    (i) =>
      i.kind === kind &&
      !bound.has(key(i)) &&
      title(i).toLowerCase().includes(q.trim().toLowerCase()),
  );
  const remove = (i: Identity) =>
    choose(chosen.filter((j) => key(i) !== key(j)));
  return (
    <fieldset
      disabled={busy}
      className="grid min-w-0 gap-3 rounded-xl border border-white/10 p-3"
    >
      <legend className="px-1 font-semibold">新增管理身份</legend>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(kinds) as Kind[]).map((k) => (
          <button
            key={k}
            aria-pressed={k === kind}
            className={k === kind ? primary : button}
            onClick={() => {
              setKind(k);
              search("");
            }}
          >
            {kinds[k]}
          </button>
        ))}
        <input
          type="search"
          className={field + " flex-1 basis-44"}
          placeholder={"搜索" + kinds[kind] + "名称或城市"}
          value={q}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <div
        className="grid max-h-44 overflow-y-auto overscroll-contain @lg:grid-cols-2"
        key={kind + q}
      >
        {matches.map((i) => (
          <label
            className="flex cursor-pointer items-center gap-2 rounded-md p-2 hover:bg-white/5 wrap-anywhere"
            key={key(i)}
          >
            <input
              type="checkbox"
              className="accent-orange-500"
              checked={selected.has(key(i))}
              disabled={chosen.length >= 30 && !selected.has(key(i))}
              onChange={(e) =>
                e.target.checked ? choose([...chosen, i]) : remove(i)
              }
            />
            {i.name}{" "}
            <span className="text-xs text-stone-400">
              {i.city} #{i.id}
            </span>
          </label>
        ))}
        {!matches.length && (
          <p className="p-2 text-stone-400">没有可添加的{kinds[kind]}</p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
        {chosen.map((i) => (
          <button className={button} key={key(i)} onClick={() => remove(i)}>
            {title(i)} ×
          </button>
        ))}
        {chosen.length === 1 && <button className={button} onClick={async () => {
          const item = chosen[0];
          if (confirm("仅添加主页身份，不授予署名和管理权限？") &&
              await send({action:"display",userId:user.id,kind:item.kind,target:item.id})) choose([]);
        }}>仅添加展示身份</button>}
        <button
          disabled={!chosen.length}
          className={primary + " ml-auto"}
          onClick={async () => {
            if (
              confirm(
                "确认授权 " +
                  user.nickname +
                  " #" +
                  user.id +
                  " 管理以下条目？\n" +
                  chosen.map((i) => title(i) + " #" + i.id).join("\n"),
              ) &&
              (await send({
                action: "bindMany",
                userId: user.id,
                items: chosen.map((i) => ({ kind: i.kind, target: i.id })),
              }))
            )
              choose([]);
          }}
        >
          绑定并授权 · {chosen.length}
        </button>
      </div>
    </fieldset>
  );
}
