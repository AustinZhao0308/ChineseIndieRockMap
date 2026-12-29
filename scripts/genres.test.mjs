import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bandTags, findGenre, genreFromSlug, genres } from "../src/genres/catalog.ts";
import { connections, groupBands, searchGenres, withSubgenres } from "../src/genres/explore.ts";
import { buildDirectory } from "../src/lib/provinceDirectory.ts";
import { searchDirectory, uniqueGenre } from "../src/lib/mapDirectory.ts";

test("every genre has one stable route and aliases have a single target", () => {
  for (const g of genres) {
    assert.equal(genreFromSlug(g.slug), g);
    for (const key of [g.name, g.zh, ...g.aliases].filter(Boolean)) assert.equal(findGenre(key), g);
  }
  assert.notEqual(findGenre("Hyper Techno"), findGenre("Hypertechno"));
  assert.notEqual(findGenre("Kasékò"), findGenre("Kaseko"));
  assert.notEqual(findGenre("Hardcore"), findGenre("Hardcore Techno"));
  assert.notEqual(findGenre("Afrobeat"), findGenre("Afrobeats"));
  for (const alias of ["Emo Rock", "Punk Rock", "Avant-Folk", "Experimental Noise", "盯鞋", "数摇"]) {
    const hits = searchGenres(alias, new Map(), true).filter(hit => hit.rank === 0);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].genre, findGenre(alias));
  }
});

test("merge spellings but keep subgenres, unknowns and review decisions distinct", () => {
  assert.deepEqual(bandTags(185, "emotional punk ，post grunge"), ["Emo Punk", "Post-Grunge"]);
  assert.deepEqual(bandTags(168, "Noise experimental /Alternative/ Shoegaze"), ["Noise Experimental", "Alternative Rock", "Shoegaze"]);
  assert.deepEqual(bandTags(39, "Indie Rock / Emo / Hardcore"), ["Indie Rock", "Emo", "Hardcore"]);
  assert.deepEqual(bandTags(256, "DJ、tacky and cheesy"), ["Indie Rock"]);
  assert.deepEqual(bandTags(256, "Emogaze / Custom Genre"), ["Emogaze", "Custom Genre"]);
  assert.deepEqual(bandTags(139, "Rock"), ["Indie Rock"]);
  assert.deepEqual(bandTags(139, "摇滚"), ["Rock"]);
  assert.deepEqual(bandTags(9999, "Rock"), ["Rock"]);
  assert.deepEqual(bandTags(1, "Emo Rock、EMO / Emo-Punk / Emo Punk"), ["Emo", "Emo Punk"]);
  assert.deepEqual(bandTags(1, "Punk Rock / punk / Pop Punk / Post Punk"), ["Punk", "Pop Punk", "Post-Punk"]);
  assert.deepEqual(bandTags(1, "Indie、Indie-Rock / indie pop / Indie Folk"), ["Indie Rock", "Indie Pop", "Indie Folk"]);
  assert.deepEqual(bandTags(1, "Pop / Rock"), ["Pop", "Rock"]);
  for (const field of ["pop/rock, singer/songwriter", "hyperpop/rock/pop"]) {
    assert.deepEqual(bandTags(1, field), bandTags(1, uniqueGenre(field)));
  }
  assert.deepEqual(bandTags(1, "pop/rock, singer/songwriter"), ["Pop Rock", "Singer-Songwriter"]);
  assert.deepEqual(bandTags(198, "hyperpop/rock/pop"), ["Hyperpop", "Rock", "Pop"]);
});

test("the map can search canonical aliases without resurrecting superseded tags", () => {
  const directory = buildDirectory([{ id: 256, name: "LostWave", name_zh: "失浪潮", genre: "DJ、tacky and cheesy",
    city_zh: "北京", province_zh: "北京", band_id: "lostwave" }], [], [], []);
  assert.equal(searchDirectory(directory, "DJ").length, 0);
  assert.equal(searchDirectory(directory, "独立摇滚")[0].item.genre, "Indie Rock");
});

test("check relation endpoints, direction, duplicates and subgenre cycles", () => {
  const edges = JSON.parse(readFileSync(new URL("../src/genres/relations.json", import.meta.url)));
  const children = new Map();
  for (const [a, type, b] of edges) {
    assert.notEqual(a, b);
    assert.equal(findGenre(a)?.name, a);
    assert.equal(findGenre(b)?.name, b);
    if (type !== "分支") continue;
    if (!children.has(a)) children.set(a, []);
    children.get(a).push(b);
  }
  assert.equal(edges.length, new Set(edges.map(e => JSON.stringify(e))).size);
  const stack = new Set(), visited = new Set();
  function check(node) {
    if (visited.has(node)) return;
    assert.ok(!stack.has(node), node);
    stack.add(node);
    for (const child of children.get(node) || []) check(child);
    stack.delete(node);
    visited.add(node);
  }
  for (const n of children.keys()) check(n);
  assert.ok(connections("Noise Experimental", new Map()).parents.some(e => e.kind === "分支" && e.genre.name === "Noise"));
});

test("subgenre traversal deduplicates IDs, excludes fusion/impact edges and ranks by cheers then name", () => {
  const groups = groupBands(["Punk", "Punk / Emo Punk", "Pop Punk", "Chain Punk", "Emogaze", "Shoegaze"]
    .map((genre, id) => ({ genre, id, name: "Band " + id, cheerCount: id === 2 ? 7 : 0 })));
  assert.deepEqual(groups.get("Punk").map(b => b.id), [0, 1]);
  assert.deepEqual(withSubgenres("Punk", groups).map(b => b.id), [2, 0, 1]);
  assert.deepEqual(withSubgenres("Shoegaze", groups).map(b => b.id), [5]);
  assert.ok(connections("Shoegaze", groups).children.some(e => e.kind === "融合" && e.genre.name === "Emogaze"));
});

test("the atlas covers the catalogue exactly and keeps nearby styles within reach", async () => {
  const { buildScene } = await import("../src/genres/atlas.ts");
  const positions = JSON.parse(readFileSync(new URL("../src/genres/positions.json", import.meta.url)));
  assert.deepEqual(Object.keys(positions).sort(), genres.map(g => g.name).sort());
  assert.equal(new Set(Object.values(positions).map(p => p.join(","))).size, genres.length);
  assert.ok(Object.values(positions).every(([x,y]) => Math.abs(x) < 1500 && Math.abs(y) < 1450));
  const groups = groupBands([{ id: 10, name: "Test", genre: "Emogaze" }]);
  for (const [width, height] of [[390, 844], [682, 842], [512, 710]]) {
    for (const name of ["Shoegaze", "Rock", "Emogaze", "Noise Experimental"]) {
      const scene = buildScene(findGenre(name), groups, width, height);
      const pins = scene.points.filter(p => p.pin);
      assert.ok(pins.length > 0);
      if (name === "Shoegaze") assert.ok(pins.some(p => p.genre.name === "Emogaze" && p.relation === "融合"));
      for (const { pin, relation } of pins) {
        assert.ok(pin.color && relation);
        assert.ok(Math.abs(pin.x - scene.center.x) * scene.zoom < width / 2 - 40);
        assert.ok(Math.abs(pin.y - scene.center.y) * scene.zoom < height / 2 - 90);
      }
    }
  }
});

test("transit graph retains every edge and never invents a shortcut", async () => {
  const { buildScene, relationColors } = await import("../src/genres/atlas.ts");
  const data = JSON.parse(readFileSync(new URL("../src/genres/relations.json", import.meta.url)));
  const notes = JSON.parse(readFileSync(new URL("../src/genres/listening.json", import.meta.url)));
  for (const [name, copy] of Object.entries(notes)) {
    assert.equal(findGenre(name)?.name, name);
    assert.ok(copy.length > 20);
  }
  for (const name of ["Shoegaze", "Punk", "Rock"]) {
    const scene = buildScene(findGenre(name), new Map(), 392, 410);
    assert.equal(scene.edges.length, data.length);
    assert.ok(scene.edges.every(e => relationColors[e.kind]));
    assert.ok(scene.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
    const local = scene.edges.filter(e => e.a === scene.center || e.b === scene.center);
    assert.equal(local.length, data.filter(([a,,b]) => a === name || b === name).length);
    assert.ok(scene.neighbors.every(p => local.some(e => e.a === p || e.b === p)));
  }
});

test("represented map and alias search exclude empty styles without fabricating edges", async () => {
  const { buildScene } = await import("../src/genres/atlas.ts");
  const groups = groupBands([{id:10,name:"Test",genre:"Shoegaze / Emogaze"}]);
  const scene = buildScene(findGenre("Shoegaze"),groups,390,410,true);
  assert.deepEqual(scene.points.map(p=>p.genre.name).sort(), ["Emogaze","Shoegaze"]);
  assert.ok(scene.edges.length && scene.edges.every(e=>e.a.count && e.b.count));
  assert.deepEqual(searchGenres("punk",groups,false),[]);
  assert.ok(searchGenres("punk",groups,true).length);
  assert.equal(searchGenres("盯鞋",groups,false)[0].genre.name,"Shoegaze");
  const empty = buildScene(findGenre("Shoegaze"),new Map(),390,410,true);
  assert.equal(empty.points.length,1);
  assert.equal(empty.edges.length,0);
});

test("reference links belong to existing introductions", () => {
  const read = name => JSON.parse(readFileSync(new URL("../src/genres/"+name+".json", import.meta.url)));
  const notes = read("listening");
  const refs = read("references");
  assert.deepEqual(Object.keys(refs).sort(), Object.keys(notes).sort());
  for(const [name, links] of Object.entries(refs)) {
    assert.ok(Object.keys(links).length > 0, name);
    assert.equal(new Set(Object.values(links)).size, Object.keys(links).length, name);
    assert.ok(notes[name]);
    for(const url of Object.values(links)) assert.equal(new URL(url).protocol, "https:");
  }
});
