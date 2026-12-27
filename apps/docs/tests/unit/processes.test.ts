import { describe, expect, it } from "vite-plus/test";

import { crash, LEASE, Processes } from "../../src/landing/hero/processes";
import type { Process } from "../../src/landing/hero/processes";

const reactions = {
  added() {},
  claimed() {},
  completed() {},
  recovered() {},
};

const create = () => new Processes(3, reactions);

const pass = (processes: Processes, minutes: number, busy = false) => {
  for (let time = 0; time < minutes; time += 0.02) {
    processes.step(0.02, busy);
  }
};

const count = ({ jobs }: Process) => jobs.filter((job) => job !== null).length;

describe(Processes, () => {
  it("gives the jobs of a crashed process to the others after its lease ended", () => {
    const processes = create();
    const [a, b, c] = processes.all;
    crash(a);
    pass(processes, LEASE - 1);

    expect(processes.lost).toHaveLength(5);

    pass(processes, 3);

    expect(processes.lost).toHaveLength(0);
    expect([a, b, c].map(count)).toStrictEqual([0, 5, 5]);
  });

  it("keeps an old lease when the process starts and crashes again", () => {
    const processes = create();
    const [a] = processes.all;
    crash(a);
    pass(processes, 1);
    const before = processes.lost.map(({ lease }) => lease);
    processes.start(a);
    crash(a);

    expect(processes.lost.map(({ lease }) => lease)).toStrictEqual(before);
  });

  it("does not recover jobs while no process runs", () => {
    const processes = create();
    const [a] = processes.all;

    for (const process of processes.all) {
      crash(process);
    }

    pass(processes, 2 * LEASE);

    expect(processes.lost).toHaveLength(10);

    processes.start(a);
    pass(processes, 3);

    expect(count(a)).toBe(5);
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
