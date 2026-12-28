// The shared copy is updated only while it still matches what this editor read.
// Concurrent editors keep a tab-local copy instead of deleting each other's work.
export function localDraft(key: string, shared: Storage, tab: Storage) {
  let known: string | null = null;
  let separate = false;
  let privateCopy: string | null = null;
  return {
    read() {
      known = shared.getItem(key);
      privateCopy = tab.getItem(key);
      separate = privateCopy !== null;
      return privateCopy ?? known;
    },
    write(value: string) {
      if (separate || shared.getItem(key) !== known) {
        tab.setItem(key, value);
        separate = true;
        privateCopy = value;
        return "tab";
      }
      shared.setItem(key, value);
      known = value;
      return "local";
    },
    clearSaved() {
      if (separate) {
        if (tab.getItem(key) === privateCopy) tab.removeItem(key);
        privateCopy = null;
      } else if (known !== null && shared.getItem(key) === known) {
        shared.removeItem(key);
        known = null;
      }
    }
  };
}
