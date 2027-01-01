import { useState } from "react";
import { EyeOff, ShieldCheck, Plus } from "lucide-react";
import { adminFetch } from "../lib/adminFetch";

const kinds = { band: "乐队", venue: "场地", label: "厂牌" };
type Kind = keyof typeof kinds;
type Identity = {
  id: number;
  kind: Kind;
  name: string;
  city: string;
  managed?: number;
  hidden?: number;
};
type Claim = Identity & {
  userId: number;
  target: number;
  nickname: string;
  proof: string;
  created: string;
};
export type ClaimsData = {
  pending: Claim[];
  bound: Identity[];
  options: Identity[];
};
type Action = {
  busy: boolean;
  send: (body: object, url?: string, success?: string) => Promise<boolean>;
};
const button =
  "rounded-lg border border-white/15 px-3 py-2 text-sm hover:border-orange-300 disabled:opacity-50";
const primary = button + " bg-orange-400/10 text-orange-200";
const field =
  "min-w-0 w-full rounded-lg border border-white/10 bg-black/25 p-2.5 text-sm outline-none focus:border-orange-300";
const title = (i: Identity) =>
  kinds[i.kind] + " · " + i.name + (i.city ? " · " + i.city : "");
export function useAdminAction(token: string, refresh: () => void) {
  const [busy, setBusy] = useState(false);
  const [msg, set] = useState<{ text: string; error?: boolean }>();
  async function send(
    body: object,
    url = "/api/admin/claims",
    success = "身份已更新",
  ) {
    if (busy) return false;
    setBusy(true);
    set(undefined);
    try {
      const r = await adminFetch(url, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || data?.ok !== true) {
        if (r.status === 409) refresh();
        throw Error(data?.error || "操作失败，请刷新重试");
      }
      set({ text: success });
      refresh();
      return true;
    } catch (e) {
      set({ text: (e as Error).message, error: true });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return {
    send,
    busy,
    clear: () => set(undefined),
    notice: msg && (
      <p
        role={msg.error ? "alert" : "status"}
        className={
          "px-5 py-3 " +
          (msg.error
            ? "bg-red-400/10 text-red-200"
            : "bg-orange-400/10 text-orange-200")
        }
      >
        {msg.text}
      </p>
    ),
  };
}

export function Review({
  claim: c,
  busy,
  send,
  open,
}: Action & { claim: Claim; open?: (id: number) => void }) {
  const [rejecting, reject] = useState(false),
    [reason, note] = useState("");
  const label = c.nickname + " #" + c.userId;
  const subject = title(c) + " #" + c.target;
  return (
    <article className="space-y-3 rounded-xl border border-white/10 bg-white/[.025] p-4">
      <div className="flex flex-wrap items-center gap-2">
        {open && (
          <button
            disabled={busy}
            onClick={() => open(c.userId)}
            className="wrap-anywhere font-semibold text-orange-200 hover:underline"
          >
            {label}
          </button>
        )}
        <span className="text-xs text-stone-400">申请认领</span>
        <strong className="wrap-anywhere">{subject}</strong>
        <time className="ml-auto text-xs text-stone-400">
          {c.created &&
            new Date(c.created.replace(" ", "T") + "Z").toLocaleString(
              "zh-CN",
              {
                timeZone: "Asia/Shanghai",
                dateStyle: "short",
                timeStyle: "short",
              },
            )}
        </time>
      </div>
      <p className="whitespace-pre-wrap wrap-anywhere border-l-2 border-white/20 pl-3 leading-6 text-stone-300">
        {c.proof || "未附说明"}
      </p>
      {rejecting ? (
        <div className="space-y-2">
          <textarea
            autoFocus
            className={field}
            maxLength={250}
            value={reason}
            onChange={(e) => note(e.target.value)}
            placeholder="填写驳回理由，申请人可见"
            aria-label="驳回理由"
          />
          <div className="flex gap-2">
            <button
              disabled={busy}
              className={button}
              onClick={() => reject(false)}
            >
              取消
            </button>
            <button
              disabled={!reason.trim() || busy}
              className={button + " text-red-300"}
              onClick={() =>
                send(
                  { action: "reject", id: c.id, reason: reason.trim() },
                  undefined,
                  "已驳回 " + label + " 的认领申请",
                )
              }
            >
              确认驳回
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            className={button}
            disabled={busy}
            onClick={() => reject(true)}
          >
            驳回
          </button>
          <button
            className={primary}
            disabled={busy}
            onClick={() =>
              confirm(
                "已核实 " +
                  label +
                  " 的身份，确认授予 " +
                  subject +
                  " 的署名和管理权限？",
              ) &&
              send(
                { action: "approve", id: c.id },
                undefined,
                "已授权 " + label + " 管理 " + subject,
              )
            }
          >
            通过并授权
          </button>
        </div>
      )}
    </article>
  );
}

export function Bindings({
  data,
  user,
  busy,
  send,
}: Action & { data: ClaimsData; user: { id: number; nickname: string } }) {
  const [adding, add] = useState(false);
  const pending = data.pending.filter((c) => c.userId === user.id);
  const waiting = (i: Identity) =>
    pending.some((c) => c.kind === i.kind && c.target === i.id);
  const act = (i: Identity, action: string, question?: string) => {
    if (
      question &&
      !confirm(
        user.nickname +
          " #" +
          user.id +
          " · " +
          title(i) +
          " #" +
          i.id +
          "\n" +
          question,
      )
    )
      return;
    return send({ action, userId: user.id, kind: i.kind, target: i.id });
  };
  return (
    <>
      {pending.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-semibold text-orange-200">
            待审核 · {pending.length}
          </h3>
          {pending.map((c) => (
            <Review key={c.id} claim={c} busy={busy} send={send} />
          ))}
        </div>
      )}
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">已绑定身份 · {data.bound.length}</h3>
        <button
          className={primary + " flex items-center gap-1"}
          aria-expanded={adding}
          onClick={() => add(!adding)}
          disabled={busy}
        >
          {adding ? (
            "取消添加"
          ) : (
            <>
              <Plus size={15} />
              绑定身份
            </>
          )}
        </button>
      </div>
      {adding && (
        <BatchBindings
          data={data}
          busy={busy}
          user={user}
          send={async (body) => {
            const ok = await send(body);
            if (ok) add(false);
            return ok;
          }}
        />
      )}
      {!data.bound.length && !adding && (
        <p className="rounded-xl border border-dashed border-white/15 px-4 py-9 text-center text-stone-400">
          尚未绑定乐队、场地或厂牌
        </p>
      )}
      {(Object.keys(kinds) as Kind[]).map((kind) => {
        const rows = data.bound.filter((i) => i.kind === kind);
        if (!rows.length) return null;
        return (
          <section key={kind}>
            <h4 className="mb-2 text-xs text-stone-400">
              {kinds[kind]} · {rows.length}
            </h4>
            <div className="divide-y divide-white/10 rounded-xl bg-white/[.035] px-4">
              {rows.map((i) => (
                <div key={i.id} className="space-y-2 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="wrap-anywhere">{i.name}</b>
                    <span className="text-xs text-stone-400">
                      {i.city} #{i.id}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    {i.managed ? (
                      <span className="inline-flex items-center gap-1 text-orange-200">
                        <ShieldCheck size={14} />
                        可署名和管理
                      </span>
                    ) : (
                      <span>无管理权限</span>
                    )}
                    <span className="inline-flex items-center gap-1 text-stone-400">
                      {i.hidden ? (
                        <>
                          <EyeOff size={14} />
                          主页隐藏
                        </>
                      ) : (
                        "主页公开"
                      )}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1 text-xs text-stone-300 [&_button]:py-1 [&_button]:hover:underline">
                    <button
                      disabled={busy}
                      onClick={() =>
                        act(
                          i,
                          i.hidden ? "show" : "hide",
                          i.hidden ? "确认在个人主页公开这项身份？" : undefined,
                        )
                      }
                    >
                      {i.hidden ? "显示在主页" : "从主页隐藏"}
                    </button>
                    {i.managed ? (
                      <button
                        disabled={busy}
                        onClick={() =>
                          act(
                            i,
                            "revokeManagement",
                            "撤销署名和管理权限？保留绑定及当前主页展示设置。",
                          )
                        }
                      >
                        撤销管理权
                      </button>
                    ) : (
                      !waiting(i) && (
                        <button
                          disabled={busy}
                          onClick={() => act(i, "bind", "授予署名和管理权限？")}
                        >
                          授予管理权
                        </button>
                      )
                    )}
                    <button
                      className="ml-auto text-red-300"
                      disabled={busy}
                      onClick={() =>
                        act(
                          i,
                          "unbind",
                          "解除绑定并移除主页身份、管理权限及相关认领记录？",
                        )
                      }
                    >
                      解绑
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })}
      <p className="text-xs leading-5 text-stone-400">
        主页展示决定其他人能否看到这项身份。管理权限决定用户能否代表该身份发布内容、维护资料。
      </p>
    </>
  );
}
function BatchBindings({
  data,
  busy,
  user,
  send,
}: {
  data: ClaimsData;
  busy: boolean;
  user: { id: number; nickname: string };
  send: (body: object) => Promise<boolean>;
}) {
  const [chosen, choose] = useState<Identity[]>([]),
    [kind, setKind] = useState<Kind>("band"),
    [q, search] = useState("");
  const key = (i: Identity) => i.kind + ":" + i.id;
  const selected = new Set(chosen.map(key)),
    bound = new Set(data.bound.map(key));
  const matches = data.options.filter(
    (i) =>
      i.kind === kind &&
      !bound.has(key(i)) &&
      !data.pending.some(
        (c) => c.userId === user.id && c.kind === i.kind && c.target === i.id,
      ) &&
      (title(i) + " #" + i.id).toLowerCase().includes(q.trim().toLowerCase()),
  );
  const remove = (i: Identity) =>
    choose(chosen.filter((j) => key(i) !== key(j)));
  return (
    <fieldset
      disabled={busy}
      className="grid min-w-0 gap-3 rounded-xl border border-white/10 p-3"
    >
      <legend className="px-1 font-semibold">选择要绑定的身份</legend>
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
        <p className="basis-full text-xs leading-5 text-stone-400">
          绑定后会在主页公开。一次可授权最多 30 项，单选时也可仅展示身份。
        </p>
        {chosen.length === 1 && (
          <button
            className={button}
            onClick={async () => {
              const item = chosen[0];
              if (
                confirm("仅添加主页身份，不授予署名和管理权限？") &&
                (await send({
                  action: "display",
                  userId: user.id,
                  kind: item.kind,
                  target: item.id,
                }))
              )
                choose([]);
            }}
          >
            仅展示身份
          </button>
        )}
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
