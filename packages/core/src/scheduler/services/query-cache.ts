import type { MonqueClock } from "../types.js";

const MAX_ENTRIES = 100;

/** Bounded snapshots with shared in-flight reads. Failed reads are never cached. */
export class QueryCache<T> {
  private readonly entries = new Map<
    string,
    {
      value: T;
      completedAt: number;
      ttl: number;
    }
  >();
  private readonly pending = new Map<string, Promise<T>>();
  private generation = 0;
  private readonly clock: Pick<MonqueClock, "monotonicNow">;
  constructor(clock: Pick<MonqueClock, "monotonicNow">) {
    this.clock = clock;
  }
  async get(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const cached = this.entries.get(key);

    if (ttl > 0 && cached && this.clock.monotonicNow() - cached.completedAt < cached.ttl) {
      this.entries.delete(key);
      this.entries.set(key, cached);

      return cached.value;
    }

    const pending = this.pending.get(key);

    if (pending) {
      return await pending;
    }

    const request = this.loadAndStore(key, ttl, load);
    this.pending.set(key, request);

    try {
      return await request;
    } finally {
      if (this.pending.get(key) === request) {
        this.pending.delete(key);
      }
    }
  }
  private async loadAndStore(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const { generation } = this;
    const value = await load();

    if (ttl > 0 && generation === this.generation) {
      this.store(key, ttl, value);
    }

    return value;
  }
  private store(key: string, ttl: number, value: T): void {
    this.entries.delete(key);

    if (this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;

      if (oldest !== undefined) {
        this.entries.delete(oldest);
      }
    }

    this.entries.set(key, { value, ttl, completedAt: this.clock.monotonicNow() });
  }
  clear(): void {
    this.generation += 1;
    this.entries.clear();
    this.pending.clear();
  }
}
