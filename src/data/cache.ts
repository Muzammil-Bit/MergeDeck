// Active panes own their data. This shared LRU retains only recent raw
// patches, never parsed line arrays or React elements.
interface Entry {
  value: unknown;
  size: number;
  generation?: number;
}

export class RepositoryCache {
  #entries = new Map<string, Entry>();
  #bytes = 0;
  budget: number;
  capacity: number;

  constructor(budget = 8 * 1024 * 1024, capacity = 64) {
    this.budget = budget;
    this.capacity = capacity;
  }

  // The key says what was stored, so the caller knows the type.
  get<T>(key: string): T | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value as T;
  }

  delete(key: string) {
    const entry = this.#entries.get(key);
    if (entry) this.#bytes -= entry.size;
    this.#entries.delete(key);
  }

  isCurrent(key: string, generation: number) {
    return this.#entries.get(key)?.generation === generation;
  }

  put(key: string, value: unknown, generation?: number, length = (value as { length: number }).length) {
    this.delete(key);
    // Approximate UTF-16 storage and per-entry object overhead.
    const size = 256 + 2 * key.length + 2 * length;
    if (size > this.budget) return;
    this.#entries.set(key, { value, size, generation });
    this.#bytes += size;
    while (this.#bytes > this.budget || this.#entries.size > this.capacity)
      this.delete(this.#entries.keys().next().value!);
  }

  invalidate(id: number) {
    for (const key of this.#entries.keys())
      if (key.startsWith(id + ":")) this.delete(key);
  }
}
