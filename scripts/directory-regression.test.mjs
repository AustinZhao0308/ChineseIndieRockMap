import { localDraft } from "../src/lib/localDraft.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { buildDirectory, patchBand } from "../src/lib/provinceDirectory.ts";
import { provinceData } from "../src/data.ts";
import { eventSearchText, getEventDateLabel, getEventPlaceLabel, getEventYear, sortYearDesc, stopTime } from "../src/lib/eventArchive.ts";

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
