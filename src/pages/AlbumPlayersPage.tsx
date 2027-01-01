import ProgressiveRows from "../components/ProgressiveRows";
import { useLocation } from "react-router-dom";
import { useResource } from "../hooks/useResource";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { normalizeSearch, useCatalogSearch } from "../hooks/useCatalogSearch";
import type { Release } from "../lib/releases";
import { AudioLines, Disc3, Search, X } from "lucide-react";

type AlbumPlayer = {
  id: number;
  slug: string;
  title: string;
  artist: string;
  description: string;
  site_url: string;
  cover_image_url?: string | null;
  style_label: string;
};

type RecordPage = { releases: (Release & { artist: string })[]; next: number | null };
type ShelfItem = AlbumPlayer & { interactive: boolean };

function recordKey({ title, artist }: AlbumPlayer) {
  return JSON.stringify([title, artist]).toLowerCase().replace(/\s/g, "");
}

function usePublicRecords() {
  const [offset, setOffset] = useState<number | null>(0);
  const [records, setRecords] = useState<ShelfItem[]>([]);
  const page = useResource<RecordPage>(offset === null ? null : `/api/directory/search?scope=records&offset=${offset}`);
  useEffect(() => {
    if (!page.value || offset === null) return;
    const { releases, next } = page.value;
    setRecords(previous => {
      const ids = new Set(previous.map(record => record.id));
      const added = releases.filter(r => r.status === "published" && !ids.has(r.id)).map(r => ({
        ...r, interactive: false, cover_image_url: r.cover_url, style_label: r.kind,
        site_url: `/releases/${encodeURIComponent(r.slug)}`
      }));
      return [...previous, ...added];
    });
    setOffset(next !== null && next > offset ? next : null);
  }, [page.value, offset]);
  return { records, loading: offset !== null && !page.error, error: page.error, retry: page.retry };
}

function AlbumCover({ player, eager }: { player: AlbumPlayer; eager: boolean }) {
  const [failed, setFailed] = useState(false);
  return player.cover_image_url && !failed
    ? <img loading={eager ? "eager" : "lazy"} decoding="async" src={player.cover_image_url} alt="" onError={() => setFailed(true)}
        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" referrerPolicy="no-referrer" />
    : <div aria-hidden className="absolute inset-0 grid place-items-center bg-[radial-gradient(circle_at_40%_35%,#4e2b1f,#1b1410_80%)] text-orange-200/60">
        <Disc3 size={64} strokeWidth={1} />
      </div>;
}

export default function AlbumPlayersPage() {
  const interactive = useResource<AlbumPlayer[]>("/api/album_players");
  const catalog = usePublicRecords();
  const players = useMemo(() => {
    const playable = (interactive.value ?? []).filter(p => p.site_url).map(p => ({ ...p, interactive: true }));
    const keys = new Set(playable.map(recordKey));
    return [...playable, ...catalog.records.filter(r => !keys.has(recordKey(r)))];
  }, [interactive.value, catalog.records]);
  const loading = interactive.loading || catalog.loading;
  const error = interactive.error || catalog.error;
  const retry = () => {
    if (interactive.error) interactive.retry();
    if (catalog.error) catalog.retry();
  };
  const location = useLocation();
  const { query, input, handlers, clear } = useCatalogSearch();
  const needle = useDeferredValue(normalizeSearch(query));
  const index = useMemo(() => players?.map(player => ({
    player,
    text: normalizeSearch([player.title, player.artist, player.style_label, player.description].filter(Boolean).join(" "))
  })) ?? [], [players]);
  const filteredPlayers = useMemo(() => index.filter(item => item.text.includes(needle)).map(item => item.player), [index, needle]);

  return (
    <div className="min-h-[100dvh] bg-[#0a0502] px-5 pb-16 pt-[calc(4.25rem+env(safe-area-inset-top))] text-white sm:px-6 md:px-10 md:pt-20 lg:px-12 xl:px-14">
      <header className="mx-auto max-w-[1500px] border-b border-white/10 pb-6">
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="flex items-center gap-3 text-xs text-[#ffb18a]">
              <Disc3 size={15} />
              <span className="font-mono uppercase tracking-[0.2em]">Record Collection</span>
            </div>
            <h1 className="mt-3 font-serif text-4xl leading-tight sm:text-5xl">唱片</h1>
          </div>
          <div className="relative block w-full md:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/35" size={16} />
            <input
              ref={input}
              aria-label="搜索唱片、艺人或风格"
              {...handlers}
              placeholder="搜索唱片、艺人或风格"
              className="h-11 w-full border border-white/10 bg-black/45 pl-9 pr-11 text-base md:text-sm text-white outline-none placeholder:text-white/28 focus:border-[#ff4e00]/70"
            />
            {query && <button type="button" aria-label="清除搜索" className="absolute right-0 top-0 grid h-11 w-11 place-items-center text-white/70"
              onClick={() => { clear(); input.current?.focus(); }}><X size={17} /></button>}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1500px] pt-8">
        {error && (
          <div role="alert" className="mb-4 border border-red-400/25 bg-red-400/5 px-5 py-4 text-center text-sm text-red-200">
            部分唱片加载失败。<button type="button" onClick={retry} className="underline">重试</button>
          </div>
        )}
        {filteredPlayers.length === 0 && loading ? (
          <div className="py-20 text-center font-mono text-sm text-[#ffb18a]">正在加载唱片…</div>
        ) : filteredPlayers.length === 0 ? error ? null : (
          <div className="border border-white/10 bg-white/[0.03] px-5 py-16 text-center text-sm text-white/50">{needle ? "没有找到匹配的唱片或艺人。" : "暂无公开唱片。"}</div>
        ) : (
          <ProgressiveRows items={filteredPlayers} restoreKey={location.key}>{(rows, more) => (
            <>
              <div className="grid grid-cols-2 wrap-anywhere sm:grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-4">
                {rows.map((player, index) => (
                  <article key={(player.interactive ? "player-" : "release-") + player.id} className="group overflow-hidden border border-white/10 bg-[#100c09] transition-colors hover:border-[#ff4e00]/60">
                    <a href={player.site_url} className="block h-full focus-visible:outline-offset-[-3px]">
                      <div className="relative aspect-square overflow-hidden bg-[#201a17]">
                        <AlbumCover key={player.cover_image_url} player={player} eager={index < 2} />
                        {player.interactive && (
                          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-[#c83b12] px-2.5 py-1 text-xs font-bold text-white">
                            <AudioLines size={14} aria-hidden />互动唱片
                          </span>
                        )}
                      </div>
                      <div className="p-3.5">
                        <h2 className="font-serif text-base leading-snug transition-colors group-hover:text-[#ffb18a] sm:text-lg">{player.title}</h2>
                        {player.artist && <p className="mt-1 text-xs text-white/60">{player.artist}</p>}
                      </div>
                    </a>
                  </article>
                ))}
              </div>
              {more}
            </>
          )}</ProgressiveRows>
        )}
      </main>
    </div>
  );
}
