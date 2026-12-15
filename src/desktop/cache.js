// Active panes own their data. This shared LRU retains only recent snapshots
// and raw patches, never parsed line arrays or React elements.
export class RepositoryCache {
  #entries = new Map();
  #bytes = 0;

  constructor(budget = 8 * 1024 * 1024, capacity = 64) {
    this.budget = budget;
    this.capacity = capacity;
  }

  get(key) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  delete(key) {
    const entry = this.#entries.get(key);
    if (entry) this.#bytes -= entry.size;
    this.#entries.delete(key);
  }

  isCurrent(key, generation) {
    return this.#entries.get(key)?.generation === generation;
  }

  put(key, value, generation) {
    this.delete(key);
    // Approximate UTF-16 storage and per-file object overhead.
    const size =
      256 +
      2 * key.length +
      (typeof value === "string"
        ? 2 * value.length
        : 2 * value.branch.length +
          value.files.reduce((n, f) => n + 160 + 2 * f.name.length, 0));
    if (size > this.budget) return;
    this.#entries.set(key, { value, size, generation });
    this.#bytes += size;
    while (this.#bytes > this.budget || this.#entries.size > this.capacity)
      this.delete(this.#entries.keys().next().value);
  }

  invalidate(id) {
    for (const key of this.#entries.keys())
      if (key.startsWith(id + ":")) this.delete(key);
  }
}

export const cache = new RepositoryCache();
