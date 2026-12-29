import { useMemo, useRef, useState } from "react";
import { Check, Plus, Search, X } from "lucide-react";
import { bandTags, findGenre, vocabulary } from "./catalog";
import { normalizeLabel } from "./matching";
import { genreLimit } from "./selection";
import "./GenrePicker.css";

const popular = ["Indie Rock","Alternative Rock","Emo","Math Rock","Shoegaze","Post-Rock","Punk","Post-Punk","Indie Pop","Dream Pop","Hardcore","Metal","Folk Rock","Electronic"];
const index = vocabulary.map(({genre,keys}) => ({ ...genre, terms:keys }));
const common = popular.flatMap(name => index.filter(g => g.name === name));
const initial = [...common, ...index.filter(g => !common.includes(g))];

export default function GenrePicker({ value, onChange, bandId, optional, title = "音乐风格" }: {
  value: string; onChange: (next: string) => void; bandId?: number | null; optional?: boolean; title?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const tags = bandTags(bandId ?? undefined, value || "");
  const [draft, setDraft] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(60);
  const list = useRef<HTMLDivElement>(null);
  const q = normalizeLabel(query);
  const hits = useMemo(() => {
    if (!draft) return [];
    if (!q) return initial;
    const exact = [], start = [], rest = [];
    for (const g of index) {
      if (g.terms.includes(q)) exact.push(g);
      else if (g.terms.some(t => t.startsWith(q))) start.push(g);
      else if (g.terms.some(t => t.includes(q))) rest.push(g);
    }
    return [...exact, ...start, ...rest];
  }, [q, !!draft]);
  const next = draft?.join(" / ") ?? "";
  const unknown = draft?.some(t => !findGenre(t));
  const reason = unknown ? "请移除未收录的旧标签，再选择正式风格" : next.length > genreLimit ? "组合超过 100 个字符，请减少标签" : "";
  function toggle(name: string) {
    setDraft(prev => prev?.includes(name) ? prev.filter(t => t !== name) : [...(prev || []), name]);
  }
  return <div className="gp">
    <div className="gp-label">{title}{optional ? "（选填）" : " *"}</div>
    <button className="gp-open" type="button" aria-label={'选择'+title} aria-haspopup="dialog" onClick={() => {
      setDraft([...tags]); setQuery(""); setLimit(60); dialog.current?.showModal();
    }}>
      {tags.map(t => <span key={t}>{t}</span>)}<i><Plus size={15}/>{tags.length ? "编辑" : "选择风格，可多选"}</i>
    </button>
    <dialog aria-label="选择音乐风格" ref={dialog} onClose={() => setDraft(null)}
      onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}>
      {draft && <div className="gp-sheet">
        <div className="gp-head"><strong>选择音乐风格</strong><button type="button" aria-label="取消选择" onClick={() => dialog.current?.close()}><X size={19}/></button></div>
        <label className="gp-filter"><Search size={17}/><input autoFocus={window.matchMedia("(pointer:fine)").matches} type="search" aria-label="查找音乐风格" placeholder="搜索中文、英文或别名" value={query}
          onChange={e => { setQuery(e.target.value); setLimit(60); list.current?.scrollTo(0,0); }}
          onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); if (q && hits.length === 1) toggle(hits[0].name); } }}/></label>
        {draft.length > 0 && <div className="gp-picked">{draft.map(t => <button type="button" key={t} onClick={() => toggle(t)}>{t}{!findGenre(t) && "（旧标签）"}<X size={13}/></button>)}</div>}
        <div className="gp-list" ref={list}>
          {!q && <p>常用风格</p>}
          {hits.slice(0,limit).map(({ name,zh }, i) => <div key={name}>
            {!q && i === common.length && <p>全部风格 · A–Z</p>}
            <button type="button" aria-pressed={draft.includes(name)} onClick={() => toggle(name)}>
              <span>{name} <small>{zh}</small></span>{draft.includes(name) && <Check size={17}/>}
            </button>
          </div>)}
          {hits.length > limit && <button type="button" onClick={() => setLimit(limit+80)}>查看更多</button>}
          {!hits.length && <p>没有匹配的风格，试试其他名称或别名。</p>}
        </div>
        <div className="gp-foot"><span role="status">{reason || '已选 '+draft.length+' 项'}</span>
          <button type="button" disabled={!!reason || (!optional && !next)} onClick={() => {
            if (next !== tags.join(" / ")) onChange(next);
            dialog.current?.close();
          }}>完成</button></div>
      </div>}
    </dialog>
  </div>;
}
