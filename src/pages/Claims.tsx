
import { useSession } from "../hooks/useSession";
import { useState } from "react";
import { useResource } from "../hooks/useResource";
import { adminFetch } from "../lib/adminFetch";
import { Fields, useRegions } from "./MapSubmissionPage";
import type { SubmissionFields } from "../lib/mapSubmissions";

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
  const [edit, start] = useState<{
    identity: Identity;
    action: string;
    band: number;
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
  if (!d)
    return error ? (
      <button onClick={retry}>{error} · 重试</button>
    ) : (
      <p>正在加载身份…</p>
    );
  return (
    <section className="grid min-w-0 gap-4 border-y border-white/10 py-4 text-sm">
      <div className="flex items-center justify-between gap-3 font-semibold">
        {admin ? "身份认领 · 待审 " + d.pending.length : "身份与管理"}
        <button className={button} onClick={retry}>
          刷新
        </button>
      </div>
      {msg && (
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
      {!admin &&
        (session.user?.isPlatformAdmin ? (
          <a className={primary} href="/admin">
            平台管理员 · 进入管理后台 ↗
          </a>
        ) : (
          null
        ))}
      {edit ? (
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
function Manager({
  identity: i,
  action,
  band,
  token,
  save,
  cancel,
  busy,
  data,
}: {
  identity: Identity;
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
  const event = action === "event";
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (confirm("保存后将直接公开，确认继续？"))
          save(
            event
              ? { ...Object.fromEntries(f), acts: f.getAll("acts") }
              : values || r.value?.values || {},
            r.value?.version,
          );
      }}
    >
      <strong>
        {title(i)} ·{" "}
        {event
          ? "新增主办演出"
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
            placeholder="演出名称"
          />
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
          <textarea
            required
            className={field}
            name="description"
            placeholder="演出介绍"
          />
          <input
            className={field}
            type="url"
            name="image"
            placeholder="海报链接（HTTPS，选填）"
          />
          <input
            className={field}
            type="url"
            name="ticket"
            placeholder="购票链接（HTTPS，选填）"
          />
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
        <button disabled={busy || r.loading || !!r.error} className={primary}>
          {event ? "发布演出" : "保存并公开"}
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
