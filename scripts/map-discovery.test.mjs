import test from "node:test";
import assert from "node:assert/strict";
import { buildDirectory } from "../src/lib/provinceDirectory.ts";
import { drawBand, detailKey, findDetail, searchDirectory, publicBandLinks, uniqueGenre, thumbnail } from "../src/lib/mapDirectory.ts";
import { relatedEvent, getEventStatus } from "../src/lib/eventArchive.ts";

const row = { id: 42, province_zh: "浙江省", city_zh: "宁波市", city_id: "Ningbo", name: "Echo", name_zh: "回声" };
const directory = buildDirectory([{ ...row, band_id: "echo", genre: "Post-Punk" }],
  [{ ...row, venue_id: "stage", address: "老街" }], [{ ...row, room_id: "studio" }], [{ ...row, spot_id: "bar", type: "唱片店" }]);

test("map search includes aliases, normalized city, genre, addresses and all four categories", () => {
  assert.equal(searchDirectory(directory, "宁波").length, 4);
  assert.equal(searchDirectory(directory, "ＥＣＨＯ 宁波 postpunk")[0].item.id, "echo");
  assert.equal(searchDirectory(directory, "老街")[0].kind, "venues");
  assert.equal(searchDirectory(directory, "唱片店")[0].kind, "spots");
  assert.equal(searchDirectory(directory, "回声", "rehearsalRooms")[0].item.id, "studio");
  assert.equal(searchDirectory(directory, "无匹配").length, 0);
});

test("shared URL resolves only the requested category and numeric database id", () => {
  assert.equal(findDetail(directory, detailKey("venues", 42)).item.id, "stage");
  assert.equal(findDetail(directory, detailKey("bands", 42)).item.id, "echo");
  for (const key of ["bands.42.1", "__proto__.42", "venues.9", "bands.-1"]) assert.equal(findDetail(directory, key), undefined);
});

test("legacy links are identified by platform, not blindly trusted", () => {
  const netease = "https://163cn.tv/a", xiaohongshu = "https://xhslink.com/b";
  assert.deepEqual(publicBandLinks(xiaohongshu, "分享" + netease), { netease, xiaohongshu });
  assert.deepEqual(publicBandLinks(netease, netease), { netease });
  assert.deepEqual(publicBandLinks("https://163cn.tv.invalid/a", "javascript:void(0)"), {});
  assert.deepEqual(publicBandLinks("http://163cn.link/abc"), {});
  assert.equal(uniqueGenre("Garage / GARAGE，Garage Punk"), "Garage / Garage Punk");
});

test("guest and venue dates only count their own tour stops, without editing the archive", () => {
  const event = { status: "on_sale", lineup: [{ bands: [{ band_id: "headliner" }] }], stops: [
    { venue_id: "one", start_at: "2026-06-01", guestBands: [{ band_id: "echo" }] },
    { venue_id: "two", start_at: "2026-06-03" },
  ] };
  const now = Date.parse("2026-06-02T00:00:00+08:00");
  assert.equal(getEventStatus(relatedEvent(event, "venue", "one"), now), "ended");
  assert.equal(getEventStatus(relatedEvent(event, "band", "echo"), now), "ended");
  assert.equal(getEventStatus(relatedEvent(event, "band", "headliner"), now), "on_sale");
  assert.equal(relatedEvent(event, "venue", "missing"), null);
  assert.equal(event.stops.length, 2);
});

test("only flat local raster uploads use thumbnails", () => {
  assert.equal(thumbnail("/uploads/image-1.jpg"), "/map-thumbs/image-1.jpg");
  for (const url of ["/uploads/../example.jpg", "https://example.org/a.png", "/uploads/example.svg"]) assert.equal(thumbnail(url), url);
});

test("map shares always use the public HTTPS site and retain the stable record key", async () => {
  const { mapShareUrl } = await import("../src/lib/shareUrl.ts");
  assert.equal(mapShareUrl("bands", 28, "The Farmers"), "https://indierockmap.top/bands/28?name=the-farmers");
  const venue = new URL(mapShareUrl("venues", 54, "宁波 & MOSSES"));
  assert.equal(venue.searchParams.get("name"), "宁波-mosses");
  assert.equal(venue.searchParams.get("map"), "venues.54");
});

test("random discovery visits every band once per round without reordering the directory", () => {
  const pool = [1, 2, 3, 4].map(id => ({ province: id === 1 ? "浙江" : "上海", id }));
  const seen = new Set();
  let last;
  for (let round = 0; round < 5; round++) {
    const ids = new Set();
    for (let i = 0; i < pool.length; i++) {
      const next = drawBand(pool, seen, last);
      assert.notEqual(next.id, last);
      assert.equal(next.province, next.id === 1 ? "浙江" : "上海");
      ids.add(next.id);
      last = next.id;
    }
    assert.equal(ids.size, pool.length);
  }
  assert.deepEqual(pool.map(b => b.id), [1, 2, 3, 4]);
});

test("random discovery handles empty and single-band directories", () => {
  const only = { province: "浙江", id: 7 };
  assert.equal(drawBand([], new Set()), undefined);
  assert.equal(drawBand([only], new Set([7]), 7), only);
});

test("incomplete regions retain addressable bands and punctuation never selects the full map", () => {
  const atlas = buildDirectory([{...row,province_zh:"",city_zh:"",band_id:"echo",genre:"Indie Rock"}],[],[],[]);
  assert.equal(findDetail(atlas,"bands.42").province,"地区待补");
  assert.equal(searchDirectory(atlas,"独立摇滚")[0].item.dbId,42);
  for(const input of ["...", "。", " / — ", "•••"]) assert.equal(searchDirectory(atlas,input).length,0);
  assert.equal(searchDirectory(atlas,"","bands").length,1);
});
