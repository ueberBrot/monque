import type { MonqueClock } from "../types.js";

const MAX_ENTRIES = 100;

/**
 * Keeps results for `ttl` milliseconds, the most recently used ones. Readers of one key share a
 * running load, also with a `ttl` of 0. A failed load is not kept.
 */
export class QueryCache<T> {
  private readonly entries = new Map<string, { readonly value: T; readonly loadedAt: number }>();
  private readonly pending = new Map<string, Promise<T>>();
  private generation = 0;
  private readonly clock: Pick<MonqueClock, "monotonicNow">;
  private readonly ttl: number;
  constructor(clock: Pick<MonqueClock, "monotonicNow">, ttl: number) {
    this.clock = clock;
    this.ttl = ttl;
  }
  async get(key: string, load: () => Promise<T>): Promise<T> {
    const cached = this.entries.get(key);

    if (cached && this.clock.monotonicNow() - cached.loadedAt < this.ttl) {
      this.entries.delete(key);
      this.entries.set(key, cached);

      return cached.value;
    }

    const pending = this.pending.get(key);

    if (pending) {
      return await pending;
    }

    const request = this.loadAndStore(key, load);
    this.pending.set(key, request);

    try {
      return await request;
    } finally {
      if (this.pending.get(key) === request) {
        this.pending.delete(key);
      }
    }
  }
  clear(): void {
    this.generation += 1;
    this.entries.clear();
    this.pending.clear();
  }
  private async loadAndStore(key: string, load: () => Promise<T>): Promise<T> {
    const { generation } = this;
    const value = await load();

    if (this.ttl > 0 && generation === this.generation) {
      this.store(key, value);
    }

    return value;
  }
  private store(key: string, value: T): void {
    this.entries.delete(key);
    const [oldest] = this.entries.keys();

    if (oldest !== undefined && this.entries.size >= MAX_ENTRIES) {
      this.entries.delete(oldest);
    }

    this.entries.set(key, { value, loadedAt: this.clock.monotonicNow() });
  }
}
