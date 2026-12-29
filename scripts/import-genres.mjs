// Rebuild from the reviewed export: node --import tsx scripts/import-genres.mjs path/to/genres.json
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createMatcher, sourceKey } from "../src/genres/matching.ts";

const { terms, bands, edges } = JSON.parse(readFileSync(process.argv[2], "utf8"));
const name = key => {
  assert(Object.hasOwn(terms, key), "Unknown genre: " + key);
  return terms[key].name;
};
const labels = Object.values(terms).map(({ name, zh, aliases }) => [name, zh, ...aliases]);
const { match } = createMatcher(labels);
const overrides = [];
const ids = new Set();
for (const { id, raw, tags, suggest } of bands) {
  assert(Number.isSafeInteger(id) && !ids.has(id) && tags.length && !suggest.length);
  ids.add(id);
  const selected = tags.map(name);
  assert.equal(selected.length, new Set(selected).size);
  if (match(raw).join("/") !== selected.join("/")) overrides.push([id, sourceKey(raw), selected]);
}
const relations = edges.map(([a, kind, b]) => [name(a), kind, name(b)]);
assert.equal(relations.length, new Set(relations.map(row => JSON.stringify(row))).size);
for (const [file, rows] of Object.entries({ labels, overrides, relations })) {
  // Keep diffs per entry and exclude intros, contacts, submission notes and other private fields.
  const contents = rows.map(row => "  " + JSON.stringify(row)).join(",\n");
  writeFileSync(new URL("../src/genres/" + file + ".json", import.meta.url), "[\n" + contents + "\n]\n");
  console.log(file, rows.length);
}
