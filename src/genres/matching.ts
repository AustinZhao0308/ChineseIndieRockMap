// Exact aliases only. Removing punctuation, word breaks or accents would
// collapse unrelated names, for example Hyper Techno and Hypertechno.
export function normalizeLabel(label: string) {
  return label.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
}

export function splitLabels(raw: string) {
  // Protect known compound spellings while preserving "Pop / Rock" as two labels.
  return (raw || "").replace(/(^|[,，、/／])(\s*)(pop\/rock|singer\/songwriter)(?=\s*(?:[,，、/／]|$))/giu,
    (_, sep, space, alias) => sep + space + alias.replace("/", "-"))
    .split(/[,，、/／]+/u).map(s => s.trim()).filter(Boolean);
}

// Band hubs already join and de-duplicate the original fields on the server.
export function sourceKey(raw: string) {
  return [...new Set(splitLabels(raw).map(normalizeLabel))].join(" / ");
}

export function createMatcher(terms: string[][]) {
  const names = new Map<string, string>();
  for (const [name, ...aliases] of terms) {
    for (const label of [name, ...aliases]) {
      if (!label) continue;
      const key = normalizeLabel(label);
      if (names.has(key) && names.get(key) !== name) throw new Error("Conflicting genre: " + key);
      names.set(key, name);
    }
  }
  const resolve = (value: string) => names.get(normalizeLabel(value));
  function match(raw: string) {
    const unique = new Map<string, string>();
    for (const label of splitLabels(raw)) {
      const canonical = resolve(label) ?? label;
      const key = normalizeLabel(canonical);
      if (!unique.has(key)) unique.set(key, canonical);
    }
    return [...unique.values()];
  }
  return { resolve, match };
}
