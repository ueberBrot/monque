/** The minutes of a lease. One second on the page is one minute in production. */
export const LEASE = 5;

/** How many jobs a process runs at most. */
const LIMIT = 5;

/** The processes at the start. After one crash, the others have a place for all jobs. */
export const START = [
  { letter: "A", kind: "a", jobs: 2 },
  { letter: "B", kind: "b", jobs: 3 },
  { letter: "C", kind: "c", jobs: 5 },
] as const;

export interface Process {
  readonly index: number;
  readonly letter: string;
  /** The jobs that the process runs. The index is the place of the cube. */
  readonly jobs: (Job | null)[];
  up: boolean;
}

export interface Job {
  /** The process that claimed the job. */
  owner: Process | null;
  /** Minutes until the lease ends, after the owner crashed. A running owner renews it. */
  lease: number | null;
  /** Seconds until the job is completed. */
  work: number;
}

export interface Reactions {
  added: (job: Job, process: Process, place: number) => void;
  claimed: (job: Job, process: Process, place: number) => void;
  completed: (job: Job) => void;
  /** A running process found jobs with an old lease and made them pending. */
  recovered: () => void;
}

const running = (process: Process) => process.jobs.filter((job) => job !== null).length;

const placeIn = (process: Process) => process.jobs.indexOf(null);

const give = (job: Job, process: Process): number => {
  const place = placeIn(process);
  process.jobs[place] = job;
  job.owner = process;

  return place;
};

/** Processes that share the jobs of one collection, as Monque runs them. */
export class Processes {
  readonly all: readonly Process[];
  readonly jobs = new Set<Job>();
  /** The process that crashed or started last. */
  latest: Process | null = null;
  /** How many jobs each process took after the last crash or start, until it had no more places. */
  readonly taken = new Map<Process, number>();
  #counts = false;
  readonly #load: readonly number[];
  readonly #react: Reactions;
  #nextClaim = 0;
  #nextJob = 2;

  constructor(count: 2 | 3, react: Reactions) {
    this.#react = react;
    const start = START.slice(0, count);
    this.#load = start.map(({ jobs }) => jobs);
    this.all = start.map(({ letter }, index) => ({
      index,
      letter,
      jobs: Array.from({ length: LIMIT }, () => null),
      up: true,
    }));

    for (const process of this.all) {
      for (let job = 0; job < this.#load[process.index]; job += 1) {
        this.#add(process);
      }
    }
  }

  get alive(): Process[] {
    return this.all.filter(({ up }) => up);
  }

  /** The jobs of crashed processes. The one with the lease that ends first is the first. */
  get lost(): Job[] {
    return [...this.jobs]
      .filter(({ lease }) => lease !== null)
      .toSorted((a, b) => (a.lease ?? 0) - (b.lease ?? 0));
  }

  /** The jobs that no process claimed. */
  get waiting(): Job[] {
    return [...this.jobs].filter(({ owner }) => owner === null);
  }

  /** True while a process has a place for a job that waits. */
  get claims(): boolean {
    return this.waiting.length > 0 && this.alive.some((process) => placeIn(process) !== -1);
  }

  /** True when a crash is over: all leases ended, and no process can take another job. */
  get settled(): boolean {
    return this.lost.length === 0 && this.taken.size + this.waiting.length > 0 && !this.claims;
  }

  /** Stops a process. Its jobs keep their lease, but nobody renews it. */
  crash(process: Process): Job[] {
    const lost = process.jobs.filter((job) => job !== null);
    const lease = LEASE - Math.random() * 0.4;
    process.up = false;
    process.jobs.fill(null);
    this.latest = process;
    this.#count();

    for (const job of lost) {
      job.lease = lease;
    }

    return lost;
  }

  /** A process that starts again has a new ID, so its old leases still have to end. */
  start(process: Process): void {
    this.#count();
    process.up = true;
    this.latest = process;
    this.#nextJob = 0.2;
  }

  /** `busy` adds and completes jobs. Without it, only a crash changes something. */
  step(seconds: number, busy: boolean): void {
    this.#burn(seconds);
    this.#nextClaim -= seconds;

    if (this.#nextClaim < 0) {
      this.#claim();
    }

    // A place that becomes free later is part of the normal work.
    this.#counts &&= !this.settled;

    if (busy) {
      this.#work(seconds);
      this.#nextJob -= seconds;

      if (this.#nextJob < 0) {
        this.#nextJob = 0.7 + Math.random() * 1.6;
        this.#refill();
      }
    }
  }

  #count(): void {
    this.taken.clear();
    this.#counts = true;
  }

  #burn(seconds: number): void {
    for (const job of this.lost) {
      job.lease = Math.max(0, (job.lease ?? 0) - seconds);
    }

    const ended = this.lost.filter(({ lease }) => lease === 0);

    if (ended.length === 0 || this.alive.length === 0) {
      return;
    }

    for (const job of ended) {
      job.owner = null;
      job.lease = null;
    }

    this.#nextClaim = 0.55;
    this.#react.recovered();
  }

  #claim(): void {
    const job = this.waiting.at(0);

    const process = this.alive
      .filter((candidate) => placeIn(candidate) !== -1)
      .toSorted((a, b) => running(a) - running(b))
      .at(0);

    if (job && process) {
      this.#nextClaim = 0.16;

      if (this.#counts) {
        this.taken.set(process, (this.taken.get(process) ?? 0) + 1);
      }

      this.#react.claimed(job, process, give(job, process));
    }
  }

  #work(seconds: number): void {
    for (const job of this.jobs) {
      if (job.owner !== null && job.lease === null) {
        job.work -= seconds;

        if (job.work < 0) {
          job.owner.jobs[job.owner.jobs.indexOf(job)] = null;
          this.jobs.delete(job);
          this.#react.completed(job);
        }
      }
    }
  }

  #refill(): void {
    const free = this.alive.filter((process) => placeIn(process) !== -1);

    const process =
      free.find((candidate) => running(candidate) < this.#load[candidate.index]) ?? free.at(0);

    const wanted = this.#load.reduce((sum, load) => sum + load, 0);

    if (process && this.jobs.size < wanted) {
      this.#add(process);
    }
  }

  #add(process: Process): void {
    const job: Job = { owner: null, lease: null, work: 7 + Math.random() * 9 };
    this.jobs.add(job);
    this.#react.added(job, process, give(job, process));
  }
}
