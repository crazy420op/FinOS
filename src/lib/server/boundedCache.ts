/** LRU cache with idle expiry. Eviction discards only reloadable committed state. */
export class BoundedCache<K, V> {
  private entries = new Map<K, { value: V; accessed: number }>();
  constructor(private readonly capacity: number, private readonly idleMs: number, private readonly now = Date.now) {
    if (!Number.isInteger(capacity) || capacity < 1 || !Number.isFinite(idleMs) || idleMs <= 0) throw new Error("Invalid cache bounds");
  }
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (this.now() - entry.accessed >= this.idleMs) return undefined;
    this.entries.set(key, { ...entry, accessed: this.now() });
    return entry.value;
  }
  set(key: K, value: V): void {
    const now = this.now();
    for (const [oldKey, entry] of this.entries) {
      if (now - entry.accessed < this.idleMs) break;
      this.entries.delete(oldKey);
    }
    this.entries.delete(key);
    this.entries.set(key, { value, accessed: now });
    while (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value!);
  }
  delete(key: K): void { this.entries.delete(key); }
  clear(): void { this.entries.clear(); }
}
