import { describe, expect, it } from "vite-plus/test";

import { newsOf } from "../../src/landing/hero/news";
import { LEASE, Processes } from "../../src/landing/hero/processes";
import type { Process } from "../../src/landing/hero/processes";

const reactions = {
  added() {},
  claimed() {},
  completed() {},
  recovered() {},
};

const create = (count: 2 | 3 = 3) => new Processes(count, reactions);

const pass = (processes: Processes, minutes: number, busy = false) => {
  for (let time = 0; time < minutes; time += 0.02) {
    processes.step(0.02, busy);
  }
};

const load = ({ jobs }: Process) => jobs.filter((job) => job !== null).length;

describe(Processes, () => {
  it("gives the jobs of a crashed process to the others after its lease ended", () => {
    const processes = create();
    const [a, b, c] = processes.all;
    processes.crash(c);
    pass(processes, LEASE - 1);

    expect(processes.lost).toHaveLength(5);

    pass(processes, 3);

    expect(processes.lost).toHaveLength(0);
    expect([a, b, c].map(load)).toStrictEqual([5, 5, 0]);
  });

  it("keeps an old lease when the process starts and crashes again", () => {
    const processes = create();
    const [a] = processes.all;
    processes.crash(a);
    pass(processes, 1);
    const before = processes.lost.map(({ lease }) => lease);
    processes.start(a);
    processes.crash(a);

    expect(processes.lost.map(({ lease }) => lease)).toStrictEqual(before);
  });

  it("does not recover jobs while no process runs", () => {
    const processes = create();
    const [a] = processes.all;

    for (const process of processes.all) {
      processes.crash(process);
    }

    pass(processes, 2 * LEASE);

    expect(processes.lost).toHaveLength(10);

    processes.start(a);
    pass(processes, 3);

    expect(load(a)).toBe(5);
    expect([...processes.jobs].filter(({ owner }) => owner === null)).toHaveLength(5);
  });

  it("completes jobs and adds new ones", () => {
    const processes = create();
    const first = [...processes.jobs];
    pass(processes, 30, true);

    expect(first.some((job) => processes.jobs.has(job))).toBe(false);
    expect(processes.jobs.size).toBeGreaterThan(0);
    expect(processes.jobs.size).toBeLessThanOrEqual(10);
  });
});

describe(newsOf, () => {
  it.each([
    [2, "Process B", "Process A took 3 jobs."],
    [3, "Process C", "Process A took 3 jobs, B took 2."],
  ] as const)("explains a crash with %s processes from start to end", (count, name, result) => {
    const processes = create(count);
    processes.crash(processes.all[count - 1]);

    expect(newsOf(processes, "")).toContain(`${name} crashed. Its lease ends in 4:`);

    pass(processes, LEASE + 1.5);

    expect(processes.settled).toBe(true);
    expect(newsOf(processes, "")).toBe(`The lease ended. ${result}`);
  });

  it("tells about the last process that crashed or started", () => {
    const processes = create();
    const [a, b] = processes.all;
    processes.crash(a);
    pass(processes, 1);
    processes.crash(b);

    expect(newsOf(processes, "")).toMatch(/^Process B crashed\. .* can take its 3 jobs\.$/u);

    processes.start(a);

    expect(newsOf(processes, "")).toMatch(
      /^Process A runs again with a new ID\. Its old lease ends in 3:/u,
    );
  });

  it("does not count the jobs that a full process takes later", () => {
    const processes = create();
    const [a, b, c] = processes.all;
    processes.crash(b);
    processes.crash(c);
    pass(processes, LEASE + 1.5, true);

    const later = processes.taken.get(a);
    pass(processes, 8, true);

    expect(processes.taken.get(a)).toBe(later);
    expect(later).toBeLessThanOrEqual(5);
  });

  it("counts the jobs that have no place", () => {
    const processes = create();
    const [, b, c] = processes.all;
    processes.crash(c);
    processes.crash(b);
    pass(processes, LEASE + 1.5);

    expect(processes.settled).toBe(true);
    expect(newsOf(processes, "")).toBe(
      "The lease ended. Process A took 3 jobs. 5 jobs wait for a free place.",
    );
  });

  it("does not repeat an old result after the next crash", () => {
    const processes = create();
    const [, b, c] = processes.all;
    processes.crash(c);
    pass(processes, LEASE + 1.5);
    processes.crash(b);

    expect(newsOf(processes, "")).toMatch(/^Process B crashed\./u);

    pass(processes, LEASE + 1.5);

    expect(newsOf(processes, "")).toBe("The lease ended. 5 jobs wait for a free place.");
  });
});
