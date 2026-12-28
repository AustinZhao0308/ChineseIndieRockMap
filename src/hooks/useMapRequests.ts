import { categories } from "../lib/mapDirectory";
import { useMemo } from "react";
import type { buildDirectory } from "../lib/provinceDirectory";
import type { ArchiveEvent } from "../lib/eventArchive";
import { useResource } from "./useResource";
import { useSession } from "./useSession";

type Rows = Parameters<typeof buildDirectory>[0];
const emptyRows: Rows = [];

function useMapRows(category: string, url: string, token?: string | null) {
  const resource = useResource<Rows>(url, token);
  const value = resource.value;
  const rows = useMemo(() => {
    if (!Array.isArray(value)) return undefined;
    const usable = value.filter(item => item && typeof item.province_zh === "string"
      && (item.city_zh == null || typeof item.city_zh === "string"));
    return usable.length || !value.length ? usable : undefined;
  }, [value]);
  return {
    ...resource, category, value: rows ?? emptyRows,
    failed: !resource.loading && !rows,
  };
}

// Start fetching the four lists while the browser loads D3 and the map.
// Keep the data local to the active route and current listener, not a shared cache.
export function useMapRequests(embedded: boolean) {
  const { appToken } = useSession();
  const bands = useMapRows("乐队", "/api/bands", appToken);
  const venues = useMapRows("场地", "/api/venues");
  const rooms = useMapRows("排练室", "/api/rehearsal_rooms");
  const spots = useMapRows(categories.spots, "/api/spots");
  const { value: featuredEvent } = useResource<ArchiveEvent>(embedded ? null : "/api/featured_events/active");
  return { bands, venues, rooms, spots, featuredEvent };
}

export type MapRequests = ReturnType<typeof useMapRequests>;
