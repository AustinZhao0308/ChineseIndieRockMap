import {
  useImperativeHandle,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type Ref,
  type ComponentProps,
} from "react";
import { Link } from "react-router-dom";
import { BadgeCheck, Plus, Search, X } from "lucide-react";
import { Avatar } from "../components/AccountAvatar";
import { useSession } from "../hooks/useSession";

const kinds = { user: "用户", band: "乐队", venue: "场地", label: "厂牌" };
type Kind = keyof typeof kinds;
export type Mention = {
  username?: string;
  start: number;
  kind: Kind;
  id: number;
  name: string;
};
type Target = Omit<Mention, "start"> & {
  avatarUrl?: string;
  roles?: string;
  verified?: number;
  writer?: number;
  following?: number;
  city?: string;
};

export function trimmedMentions(text: string, mentions: Mention[] = []) {
  const offset = text.length - text.trimStart().length;
  return mentions.map((m) => ({ ...m, start: m.start - offset }));
}

export function MentionBody({
  text,
  mentions,
  post,
}: {
  text: string;
  mentions: Mention[];
  post?: string;
}) {
  let cursor = 0;
  const plain = (from: number, to: number) =>
    post ? (
      <Link key={"p" + from} state={{ fromFeed: true }} to={post}>
        {text.slice(from, to)}
      </Link>
    ) : (
      text.slice(from, to)
    );
  const parts = [];
  for (const m of mentions) {
    if (m.start < cursor || !text.startsWith("@" + m.name, m.start)) continue;
    if (cursor < m.start) parts.push(plain(cursor, m.start));
    parts.push(
      <Link
        key={m.start}
        state={{ fromCommunity: true }}
        className="font-medium text-orange-300 hover:underline"
        to={
          m.kind === "label" && m.username
            ? "/labels/" + encodeURIComponent(m.username)
            : m.kind === "band"
              ? "/bands/" + m.id
              : "/community/" +
                (m.kind === "user" ? "profile" : "org" + m.kind) +
                "/" +
                m.id
        }
      >
        @{m.name}
      </Link>,
    );
    cursor = m.start + 1 + m.name.length;
  }
  return (
    <>
      {parts}
      {cursor < text.length && plain(cursor, text.length)}
    </>
  );
}

function TargetPicker({
  close,
  choose,
}: {
  close: () => void;
  choose: (item: Target) => void;
}) {
  const { appToken } = useSession();
  const dialog = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<Kind>("user");
  const [query, search] = useState("");
  const [items, setItems] = useState<Target[]>([]);
  const [status, setStatus] = useState("");
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setItems([]);
    setStatus("搜索中…");
    const timer = setTimeout(
      async () => {
        try {
          const res = await fetch(
            "/api/community/mentions?" +
              new URLSearchParams({ kind, q: query }),
            {
              signal: controller.signal,
              headers: { Authorization: "Bearer " + appToken },
              cache: "no-store",
            },
          );
          if (!res.ok) throw Error();
          const { items } = await res.json();
          if (!controller.signal.aborted) {
            setItems(items);
            setStatus(items.length ? "" : "没有匹配的" + kinds[kind]);
          }
        } catch {
          if (!controller.signal.aborted) setStatus("暂时无法加载，请稍后重试");
        }
      },
      query ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind, query, appToken]);
  return (
    <dialog
      ref={dialog}
      aria-label="提及对象"
      onClose={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target instanceof HTMLInputElement)
          e.preventDefault();
      }}
      className="m-auto w-[min(92vw,26rem)] rounded-3xl border border-white/10 bg-[#201e1d] p-4 text-stone-100 shadow-2xl backdrop:bg-black/60"
    >
      <div className="mb-3 flex items-center justify-between">
        <strong>提及对象</strong>
        <button
          type="button"
          aria-label="关闭选择"
          className="p-2"
          onClick={close}
        >
          <X size={18} />
        </button>
      </div>
      <label className="flex items-center gap-2 rounded-xl bg-black/25 px-3 text-stone-400">
        <Search size={17} />
        <input
          autoFocus
          className="min-w-0 flex-1 bg-transparent py-3 text-base text-white outline-none"
          placeholder={"搜索" + kinds[kind]}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <div className="mt-3 flex border-b border-white/10">
        {(Object.keys(kinds) as Kind[]).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={k === kind}
            className="flex-1 border-b-2 border-transparent py-3 text-sm text-stone-400 aria-pressed:border-orange-400 aria-pressed:text-orange-300"
            onClick={() => setKind(k)}
          >
            {kinds[k]}
          </button>
        ))}
      </div>
      <div className="h-[min(46dvh,21rem)] overflow-auto overscroll-contain">
        {status && (
          <p className="py-8 text-center text-sm text-stone-400" role="status">
            {status}
          </p>
        )}
        {items.map((t) => (
          <button
            type="button"
            key={t.kind + t.id}
            onClick={() => choose(t)}
            className="flex w-full items-center gap-3 rounded-xl px-1 py-3 text-left hover:bg-white/5"
          >
            <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-orange-300/10 text-orange-200">
              <Avatar name={t.name} url={t.avatarUrl} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 font-semibold">
                <span className="truncate">{t.name}</span>
                {!!(t.writer || t.verified || t.roles) && (
                  <BadgeCheck
                    size={16}
                    className="shrink-0 fill-orange-400 text-stone-900"
                  />
                )}
              </span>
              <span className="text-xs text-stone-400">
                {[
                  t.writer ? "作者" : t.roles ? "" : kinds[t.kind],
                  t.roles,
                  t.verified ? "已认领" : "",
                  t.city,
                  t.following ? "已关注" : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <Plus size={18} className="text-stone-400" />
          </button>
        ))}
      </div>
    </dialog>
  );
}

export function MentionEditor({
  value,
  mentions = [],
  update,
  action,
  ...props
}: ComponentProps<"textarea"> & {
  action?: Ref<() => void>;
  value: string;
  mentions?: Mention[];
  update: (text: string, items: Mention[]) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [range, pick] = useState<[number, number]>();
  const [error, warn] = useState("");
  const restore = useRef<number>(null);
  useLayoutEffect(() => {
    if (range || restore.current === null) return;
    input.current?.focus();
    input.current?.setSelectionRange(restore.current, restore.current);
    restore.current = null;
  }, [range]);
  function openButton() {
    if (input.current)
      open(input.current.selectionStart, input.current.selectionEnd);
  }
  useImperativeHandle(action, () => openButton);
  function open(start: number, end: number) {
    if (mentions.length >= 20) return warn("一次最多提及 20 次");
    pick([start, end]);
  }
  function replace(next: string, left: number, right: number, added?: Target) {
    const delta = next.length - value.length;
    const kept = mentions.flatMap((m) =>
      m.start >= right
        ? [{ ...m, start: m.start + delta }]
        : m.start + 1 + m.name.length <= left
          ? [m]
          : [],
    );
    if (added)
      kept.push({
        start: left,
        kind: added.kind,
        id: added.id,
        name: added.name,
      });
    warn("");
    update(
      next,
      kept.sort((a, b) => a.start - b.start),
    );
  }
  function close(caret = range?.[1] ?? 0) {
    pick(undefined);
    restore.current = caret;
  }
  return (
    <>
      <textarea
        {...props}
        ref={input}
        value={value}
        onChange={(e) => {
          const next = e.target.value,
            caret = e.target.selectionStart;
          const delta = next.length - value.length;
          let left = 0,
            right = value.length;
          while (
            left < caret &&
            left < value.length &&
            next[left] === value[left]
          )
            left++;
          while (
            right > left &&
            right + delta > left &&
            value[right - 1] === next[right + delta - 1]
          )
            right--;
          replace(next, left, right);
          const event = e.nativeEvent as InputEvent;
          if (
            !event.isComposing &&
            ["@", "＠"].includes(next[caret - 1]) &&
            (event.data === next[caret - 1] ||
              (delta === 1 && event.inputType === "insertText"))
          )
            open(caret - 1, caret);
        }}
      />
      {!action && (
        <button
          type="button"
          aria-label="提及"
          disabled={props.disabled}
          className="inline-flex size-10 items-center justify-center text-xl text-stone-300 hover:text-orange-300"
          onClick={openButton}
        >
          @
        </button>
      )}
      {error && <small role="status">{error}</small>}
      {range && (
        <TargetPicker
          close={() => close()}
          choose={(t) => {
            const token = "@" + t.name + " ";
            replace(
              value.slice(0, range[0]) + token + value.slice(range[1]),
              range[0],
              range[1],
              t,
            );
            close(range[0] + token.length);
          }}
        />
      )}
    </>
  );
}
