import type { Province } from "../data";
import { useCallback, useMemo, useState } from "react";
import { useSession } from "./useSession";
import { useResource } from "./useResource";
import { buildDirectory, patchBand, type BandUpdate } from "../lib/provinceDirectory";

type Rows = Parameters<typeof buildDirectory>[0];

export function useProvinceData() {
  const { appToken } = useSession();
  const bands = useResource<Rows>("/api/bands", appToken);
  const venues = useResource<Rows>("/api/venues");
  const rooms = useResource<Rows>("/api/rehearsal_rooms");
  const spots = useResource<Rows>("/api/spots");
  const resources = [bands, venues, rooms, spots];
  const error = resources.find(item => item.error)?.error;
  const loading = !error && resources.some(item => item.loading);
  const retry = () => resources.forEach(item => { if (item.error) item.retry(); });

  const directory = useMemo<Record<string, Province>>(() => {
    if (!bands.value || !venues.value || !rooms.value || !spots.value) return {};
    return buildDirectory(bands.value, venues.value, rooms.value, spots.value);
  }, [bands.value, venues.value, rooms.value, spots.value]);
  const [patched, setPatched] = useState<{ base: typeof directory; data: typeof directory } | null>(null);
  if (patched && patched.base !== directory) setPatched(null);
  const updateBand = useCallback((id: string, changes: BandUpdate) => {
    setPatched(current => ({
      base: directory,
      data: patchBand(current?.base === directory ? current.data : directory, id, changes)
    }));
  }, [directory]);
  return { data: patched?.base === directory ? patched.data : directory, loading, error, updateBand, retry };
}
