import { useState } from "react";
import { useResource } from "../hooks/useResource";
import { capRequest } from "../lib/capRequest";
import type { CapAddress } from "../lib/caps";
import { primary, subtle } from "./ShopParts";

type Saved = CapAddress & {id: number; version: number; isDefault?: boolean};
type Book = { items: Saved[] };
type Props = { book: ReturnType<typeof useAddressBook>; initial?: CapAddress; select?: (address: Saved) => void };
const field = "mt-1 w-full block rounded-xl border border-white/15 bg-black/25 p-3 text-base focus:border-orange-300 outline-none";

export function useAddressBook(token: string, enabled = true) {
  const {value, error, refresh} = useResource<Book>(enabled ? "/api/caps/addresses" : null, token);
  const [saved,setSaved] = useState<Book>();
  const items = (saved ?? value)?.items;
  return {token, error, refresh, setSaved, items, preferred: items?.find(a => a.isDefault) ?? items?.[0]};
}

export default function ShopAddresses({token}: {token: string}) {
  const book = useAddressBook(token);
  return <AddressList book={book} />;
}

export function AddressList({ book, initial, select }: Props) {
  const {token, error, refresh, setSaved, items, preferred} = book;
  const [draft,setDraft] = useState<CapAddress & Partial<Saved>>();
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  async function change(entry: CapAddress & Partial<Saved>, action: "delete" | "default" | "save" = "save") {
    if (busy || (action === "delete" && !window.confirm("删除此地址？已提交的订单不受影响。"))) return;
    setBusy(true);
    setNotice("");
    try {
      const book = await capRequest<Book>(token,"addresses",action !== "save" ?
        {action,id:entry.id,version:entry.version} :
        {...entry,action:entry.id ? "update" : "create"});
      setSaved(book);
      setDraft(undefined);
      if (action === "save" && select) select(book.items.find(a=>a.id===entry.id) ?? book.items[0]);
    } catch(e) {
      setNotice((e as Error).message);
      setSaved(undefined);
      refresh();
    } finally { setBusy(false); }
  }
  if (!items) return <p>{error ? <button onClick={refresh}>{error} · 重试</button> : "正在读取地址…"}</p>;
  return <section className="space-y-3 text-sm wrap-anywhere">
    {draft ? <form className="grid gap-4" onSubmit={e=>{e.preventDefault();void change(draft);}}>
      <h2 className="text-lg font-semibold">{draft.id ? "编辑地址" : "新增地址"}</h2>
      <label>收件人<input className={field} required maxLength={40} autoComplete="name" value={draft.name}
        onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
      <label>手机号<input className={field} required type="tel" pattern="1[3-9][0-9]{9}" placeholder="中国大陆手机号" autoComplete="tel-national"
        value={draft.phone} onChange={e=>setDraft({...draft,phone:e.target.value})}/></label>
      <label>收货地址<textarea className={field} required rows={3} minLength={5} maxLength={200} autoComplete="street-address"
        placeholder="省市区、街道及详细门牌号" value={draft.address} onChange={e=>setDraft({...draft,address:e.target.value})}/></label>
      <div className="flex gap-3">
        <button type="button" disabled={busy} className={subtle} onClick={()=>{setDraft(undefined);setNotice("")}}>取消</button>
        <button disabled={busy} className={primary+" grow"}>{select ? "保存并使用" : "保存地址"}</button>
      </div>
    </form> : <>
      <div className="flex items-center justify-between">
        <span className="text-white/65">已保存 {items.length} / 5</span>
        <button disabled={busy||items.length>=5} className={subtle} onClick={()=>{setNotice("");setDraft(initial ?? {name:"",phone:"",address:""})}}>新增地址</button>
      </div>
      {!items.length && <p className="py-6 text-center text-white/65">暂无地址，保存后可在网页和 App 选用。</p>}
      {items.map(a=><article key={a.id} className="rounded-2xl border border-white/10 bg-white/5 px-4 pt-4">
        <h3 className="font-semibold">{a.name}　{a.phone.slice(0,3)}****{a.phone.slice(-4)}
          {a.id === preferred?.id && <span className="ml-2 inline-block rounded-md bg-orange-300/10 px-2 py-0.5 text-xs text-orange-200">默认</span>}
        </h3>
        <p className="mt-2 text-white/75">{a.address}</p>
        <div className="mt-2 flex flex-wrap gap-x-4 border-t border-white/10 text-white/70 [&>button]:min-h-11">
          <button disabled={busy} className="min-h-11" onClick={()=>{setNotice("");setDraft(a)}}>编辑</button>
          <button disabled={busy} onClick={()=>change(a,"delete")}>删除</button>
          {a.id !== preferred?.id && <button disabled={busy} onClick={()=>change(a,"default")}>设为默认</button>}
          {select && <button className="ml-auto font-medium text-orange-300" disabled={busy} onClick={()=>select(a)}>使用此地址</button>}
        </div>
      </article>)}
    </>}
    {notice && <p role="alert" className="text-orange-200">{notice}</p>}
  </section>;
}
