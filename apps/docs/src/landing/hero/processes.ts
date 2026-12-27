/** The lease of a claimed job. One second on the page is one minute in production. */
export const LEASE = 5;

/** How many jobs a process runs at most, and how many each one has at the start. */
const LIMIT = 5;
const LOAD = [5, 3, 2];

export interface Process {
  readonly index: number;
  readonly letter: string;
  /** The jobs that the process runs. The index is the place of the cube. */
  readonly jobs: (Job | null)[];
  up: boolean;
  /** Minutes until the leases of the lost jobs end. */
  lease: number;
}

export interface Job {
  /** The process that holds the lease. */
  owner: Process | null;
  /** The owner crashed, and its lease did not end yet. */
  lost: boolean;
  /** Seconds until the job is completed. */
  work: number;
}

export interface Reactions {
  added: (job: Job, process: Process, place: number) => void;
  claimed: (job: Job, process: Process, place: number) => void;
  completed: (job: Job) => void;
  expired: (process: Process) => void;
}

const running = (process: Process) => process.jobs.filter((job) => job !== null).length;

const placeIn = (process: Process) => process.jobs.indexOf(null);

const give = (job: Job, process: Process): number => {
  const place = placeIn(process);
  process.jobs[place] = job;
  job.owner = process;

  return place;
};

/** Stops a process. Its jobs are lost until their lease ends. */
export const crash = (process: Process): Job[] => {
  const lost = process.jobs.filter((job) => job !== null);
  process.up = false;
  process.lease = lost.length > 0 ? LEASE - Math.random() * 0.4 : 0;
  process.jobs.fill(null);

  for (const job of lost) {
    job.lost = true;
  }

  return lost;
};

/** Processes that share the jobs of one collection, as Monque runs them. */
export class Processes {
  readonly all: readonly Process[];
  readonly jobs = new Set<Job>();
  readonly #react: Reactions;
  #nextClaim = 0;
  #nextJob = 2;

  constructor(count: number, react: Reactions) {
    this.#react = react;
    this.all = LOAD.slice(0, count).map((_, index) => ({
      index,
      letter: "ABC".charAt(index),
      jobs: Array.from({ length: LIMIT }, () => null),
      up: true,
      lease: LEASE,
    }));

    for (const process of this.all) {
      for (let job = 0; job < LOAD[process.index]; job += 1) {
        this.#add(process);
      }
    }
  }

  get alive(): Process[] {
    return this.all.filter(({ up }) => up);
  }

  lostBy(process: Process): Job[] {
    return [...this.jobs].filter(({ lost, owner }) => lost && owner === process);
  }

  /** A process that starts again has a new ID, so its old leases still have to end. */
  start(process: Process): void {
    process.up = true;
    this.#nextJob = 0.2;

    if (this.lostBy(process).length === 0) {
      process.lease = LEASE;
    }
  }

  /** `busy` adds and completes jobs. Without it, only a crash changes something. */
  step(seconds: number, busy: boolean): void {
    for (const process of this.all) {
      this.#burn(process, seconds);
    }

    this.#nextClaim -= seconds;

    if (this.#nextClaim < 0) {
      this.#claim();
    }

    if (busy) {
      this.#work(seconds);
      this.#nextJob -= seconds;

      if (this.#nextJob < 0) {
        this.#nextJob = 0.7 + Math.random() * 1.6;
        this.#refill();
      }
    }
  }

  #burn(process: Process, seconds: number): void {
    const lost = this.lostBy(process);

    if (lost.length === 0) {
      return;
    }

    process.lease = Math.max(0, process.lease - seconds);

    if (process.lease === 0) {
      for (const job of lost) {
        job.owner = null;
        job.lost = false;
      }

      if (process.up) {
        process.lease = LEASE;
      }

      this.#nextClaim = 0.55;
      this.#react.expired(process);
    }
  }

  #claim(): void {
    const job = [...this.jobs].find(({ owner }) => owner === null);

    const process = this.alive
      .filter((candidate) => placeIn(candidate) !== -1)
      .toSorted((a, b) => running(a) - running(b))
      .at(0);

    if (job && process) {
      this.#nextClaim = 0.16;
      this.#react.claimed(job, process, give(job, process));
    }
  }

  #work(seconds: number): void {
    for (const job of this.jobs) {
      if (job.owner !== null && !job.lost) {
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
      free.find((candidate) => running(candidate) < LOAD[candidate.index]) ?? free.at(0);

    const wanted = LOAD.slice(0, this.all.length).reduce((sum, load) => sum + load, 0);

    if (process && this.jobs.size < wanted) {
      this.#add(process);
    }
  }

  #add(process: Process): void {
    const job: Job = { owner: null, lost: false, work: 7 + Math.random() * 9 };
    this.jobs.add(job);
    this.#react.added(job, process, give(job, process));
  }
}
