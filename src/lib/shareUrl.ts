export const siteOrigin = "https://indierockmap.top";

// Keep the numeric key compatible with existing map links. The readable
// name is descriptive only, so renames never invalidate a shared URL.
export function mapShareUrl(kind: "bands" | "venues", id: number, name: string) {
  const url = new URL(kind === "bands" ? "/bands/" + id : "/", siteOrigin);
  if (kind === "venues") url.searchParams.set("map", "venues." + id);
  const slug = name.trim().normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  if (slug) url.searchParams.set("name", slug);
  return url.href;
}
