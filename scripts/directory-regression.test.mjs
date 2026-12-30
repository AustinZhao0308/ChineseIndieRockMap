import { localDraft } from "../src/lib/localDraft.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { buildDirectory, patchBand } from "../src/lib/provinceDirectory.ts";
import { provinceData } from "../src/data.ts";
import { eventSearchText, getEventDateLabel, getEventPlaceLabel, getEventStatus, getEventYear, getEventYears, isPastEventStop, sortArchiveEvents, sortYearDesc, stopTime } from "../src/lib/eventArchive.ts";

const city = { province_id: "Zhejiang", province_zh: "浙江省", city_id: "Hangzhou", city_zh: "杭州市" };
const band = { ...city, id: 9, name_zh: "测试", band_id: "old-name", cheerCount: 7 };

test("directory groups all four kinds, normalizes locations and leaves seed data intact", () => {
  const seed = structuredClone(provinceData);
  const directory = buildDirectory([band], [{ ...city, city_zh: "杭州", venue_id: "stage" }],
    [{ ...city, province_zh: "浙江", room_id: "studio" }], [{ ...city, spot_id: "corner" }]);
  const cities = directory.浙江.cities.filter(row => row.name_zh === "杭州");
  assert.equal(cities.length, 1);
  const [row] = cities;
  assert.equal(row.bands.length, 1);
  assert.equal(row.bands[0].dbId, 9);
  assert.equal(row.venues[0].id, "stage");
  assert.equal(row.rehearsalRooms[0].id, "studio");
  assert.equal(row.spots[0].id, "corner");
  assert.deepEqual(provinceData, seed);
});

test("city bands rank by cheers then display name, including confirmed likes and unlikes", () => {
  const rows = [
    ["ten", "band 10", 2], ["two", "", 2], ["z", "浙江", 3],
    ["a", "安徽", 3], ["zero", "Alpha"], ["top", "Zoo", 10],
  ].map(([band_id, name_zh, cheerCount], id) => ({
    ...city, id, band_id, name_zh, name: band_id === "two" ? "Band 2" : "Alias", cheerCount
  }));
  const ids = data => data.浙江.cities.find(c => c.name_zh === "杭州").bands.map(b => b.id);
  const initial = buildDirectory(rows, [], [], []);
  const expected = ["top", "a", "z", "two", "ten", "zero"];
  assert.deepEqual(ids(initial), expected);
  const moved = patchBand(initial, "z", { cheerCount: 4, viewerHasCheered: true });
  assert.deepEqual(ids(moved), ["top", "z", "a", "two", "ten", "zero"]);
  assert.deepEqual(ids(patchBand(moved, "z", { cheerCount: 3, viewerHasCheered: false })), expected);
  assert.deepEqual(ids(initial), expected);
});

test("liking one band does not copy other provinces, rows or venue lists", () => {
  const before = buildDirectory([band, { ...band, band_id: "other" },
    { ...band, city_zh: "宁波市", city_id: "Ningbo", band_id: "new" }], [], [], []);
  const state = { cheerCount: 8, viewerHasCheered: true };
  const after = patchBand(before, band.band_id, state);
  const row = (data, cityName) => data.浙江.cities.find(entry => entry.name_zh === cityName);
  assert.equal(row(before, "杭州").bands[0].cheerCount, 7);
  assert.equal(row(after, "杭州").bands[0].cheerCount, 8);
  assert.equal(row(before, "杭州").bands[1], row(after, "杭州").bands[1]);
  assert.equal(row(before, "杭州").venues, row(after, "杭州").venues);
  assert.equal(row(before, "宁波"), row(after, "宁波"));
  assert.ok(before.北京 && before.北京 === after.北京);
  assert.equal(patchBand(after, "unknown", state), after);
});

const tour = { id: 1, title: "巡演", stops: [
  { label: "A", venue: { city_zh: "上海" }, start_at: "2027-01-04T21:00:00+08:00" },
  { label: "B", venue: { city_zh: "宁波" }, start_at: "待定" },
  { label: "末站", venue: { name_zh: "七里山塘", name: "Riverside", city_zh: "苏州" }, start_at: "2026-12-30T19:00" }
] };
test("archive search includes stops outside the summary and preserves original order", () => {
  assert.equal(getEventPlaceLabel(tour), "上海 / 宁波 等 3 城 · 3 站巡演");
  for (const term of ["七里山塘", "riverside", "末站", "苏州"]) assert.ok(eventSearchText(tour).includes(term));
  assert.equal(getEventYear(tour), "2026");
  assert.equal(getEventDateLabel(tour), "2026/12/30 - 2027/01/04");
  assert.equal(tour.stops[0].label, "A");
});

test("event dates use venue time even on devices in other time zones", () => {
  assert.equal(stopTime("2027-01-01 00:05"), Date.parse("2026-12-31T16:05Z"));
  const event = { ...tour, stops: [{ start_at: "2026-12-31T16:05:00Z" }, { start_at: "2027-01-01T19:00:00" }] };
  assert.equal(getEventYear(event), "2027");
  assert.equal(getEventDateLabel(event), "01/01");
  assert.equal(getEventDateLabel({ ...tour, stops: [tour.stops[1], tour.stops[2]] }), "2 站巡演");
  assert.equal(getEventYear({ date_str: "2023.11.02" }), "2023");
  assert.equal(getEventYear({}), "未归档");
  assert.deepEqual(["未归档", "2021", "2027"].sort(sortYearDesc), ["2027", "2021", "未归档"]);
});

test("multi-day shows and cross-year tours retain the venue, years and guest names", () => {
  const venue = { city_zh: "北京", name_zh: "灯塔音乐现场" };
  const stops = [1, 2, 3].map(day => ({ start_at: `2026-12-0${day} 19:30`, venue, venue_id: "v1" }));
  assert.equal(getEventPlaceLabel({ stops }), "北京 · 灯塔音乐现场 · 3 场");
  const show = {
    lineup: [{ bands: [{ name: "FRESHWATER" }] }],
    stops: [{ start_at: "2027-01-01T00:00", guestBands: [{ name_zh: "末站乐队" }] }, ...stops]
  };
  const before = structuredClone(show);
  assert.deepEqual(getEventYears(show), ["2026", "2027"]);
  assert.equal(getEventYear(show), "2026");
  for (const term of ["freshwater", "末站乐队"]) assert.ok(eventSearchText(show).includes(term));
  assert.deepEqual(show, before);
});

test("past sales end on the next local day, without guessing missing dates or replacing cancellations", () => {
  const now = Date.parse("2026-12-31T16:01:00Z");
  assert.equal(stopTime("2027-01-01"), Date.parse("2026-12-31T16:00:00Z"));
  assert.equal(stopTime("2027-01-01 00:01"), now);
  assert.ok(isPastEventStop("2026-12-31T23:59+08:00", now));
  assert.ok(!isPastEventStop("2027-01-01T00:00", now));
  const show = { status: "on_sale", stops: [{ start_at: "2026-12-31" }] };
  assert.equal(getEventStatus(show, now), "ended");
  for (const status of ["postponed", "cancelled"]) assert.equal(getEventStatus({ ...show, status }, now), status);
  for (const start_at of [undefined, "待定", 0, "1970-01-01", "2027-01-01"]) {
    assert.equal(getEventStatus({ ...show, stops: [...show.stops, { start_at }] }, now), "on_sale");
  }
});

function store() {
  const items = new Map();
  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key)
  };
}
test("saving or closing one tab leaves another editor's local draft intact", () => {
  const shared = store(), otherTab = store();
  const a = localDraft("article", shared, store());
  const b = localDraft("article", shared, otherTab);
  assert.equal(a.read(), null);
  assert.equal(b.read(), null);
  assert.equal(a.write("A"), "local");
  assert.equal(b.write("B"), "tab");
  b.clearSaved();
  assert.equal(shared.getItem("article"), "A");
  assert.equal(b.write("B2"), "tab");
  assert.equal(localDraft("article", shared, otherTab).read(), "B2");
  shared.setItem("article", "changed elsewhere");
  a.clearSaved();
  assert.equal(shared.getItem("article"), "changed elsewhere");
});

test("archive uses venue dates, next stops and most recent past stops instead of insertion order", () => {
  const show = (id, ...dates) => ({ id, title: String(id), stops: dates.map(start_at => ({ start_at })) });
  const events = [
    show(99, "2024-01-01"), show(98, "invalid"), show(97, "2027-01-09"),
    show(6, "2026-12-28", "2026-12-03"), show(5, "2026-12-29"),
    show(4, "2027-01-02", "2026-12-26"), show(3, "2026-12-30 20:00"),
    show(2, "2026-12-29T17:00:00Z"), show(1),
  ];
  const now = Date.parse("2026-12-30T12:00:00+08:00");
  const ids = year => sortArchiveEvents(events, year, now).map(e => e.id);
  assert.deepEqual(ids("all"), [2, 3, 4, 97, 5, 6, 99, 1, 98]);
  assert.deepEqual(ids("2026").slice(0, 5), [2, 3, 5, 6, 4]);
  assert.equal(events[0].id, 99);
});
