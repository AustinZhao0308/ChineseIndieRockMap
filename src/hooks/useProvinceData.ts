import type { Province } from "../data";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { MapRequests } from "./useMapRequests";
import { buildDirectory, patchBand, type BandUpdate } from "../lib/provinceDirectory";

export function useProvinceData({ bands, venues, rooms, spots }: MapRequests) {
  const resources = [bands, venues, rooms, spots];
  const failed = resources.filter(item => item.failed);
  const [recovering, setRecovering] = useState(false);
  const waiting = resources.some(item => item.loading);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) {
      setRecovering(false);
      setSlow(false);
      return;
    }
    // Coalesce fast responses, but never wait for the slowest directory
    // request to time out before letting people explore the available data.
    const timer = window.setTimeout(() => setSlow(true), 300);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  const hasData = resources.some(item => !item.loading && !item.failed);
  const loading = waiting && (!hasData || (!recovering && !slow));
  const pending = resources.filter(item => item.loading).map(item => item.category).join("、");
  const error = failed.length === resources.length ? failed[0].error || "地图资料格式异常，请稍后重试。" : null;
  const unavailable = failed.map(item => item.category).join("、");
  const retry = () => {
    setRecovering(!error);
    failed.forEach(item => item.retry());
  };

  const directory = useMemo<Record<string, Province>>(() => {
    if (loading || error) return {};
    return buildDirectory(bands.value, venues.value, rooms.value, spots.value);
  }, [loading, error, bands.value, venues.value, rooms.value, spots.value]);
  // Retrying a venue/spot/room request rebuilds the directory without refetching bands.
  // Replay confirmed local changes until the band list itself is fetched again.
  const [view, setView] = useState(() => ({
    source: bands.value, base: directory, data: directory, updates: new Map<string, BandUpdate>()
  }));
  if (view.base !== directory) {
    const updates = view.source === bands.value ? view.updates : new Map<string, BandUpdate>();
    let data = directory;
    for (const [id, changes] of updates) data = patchBand(data, id, changes);
    setView({ source: bands.value, base: directory, data, updates });
  }
  const updateBand = useCallback((id: string, changes: BandUpdate) => {
    setView(current => current.source !== bands.value ? current : {
      ...current,
      data: patchBand(current.data, id, changes),
      updates: new Map(current.updates).set(id, changes)
    });
  }, [bands.value]);
  return { data: view.data, loading, error, unavailable, pending, recovering: recovering && waiting, updateBand, retry };
}
