import { find } from "../../art/find";
import { calm, Loop } from "../../art/loop";
import { CUBE, PLACES } from "../../art/monk";
import { heightOf, separate, Solid, svg } from "../../art/solid";
import { clamp } from "../../art/vector";
import type { Vector } from "../../art/vector";
import { FIGURE } from "./figure";
import { crash, LEASE, Processes } from "./processes";
import type { Job, Process } from "./processes";

const jobs = (count: number) => `${count} ${count === 1 ? "job" : "jobs"}`;

const clock = (minutes: number) =>
  `${Math.floor(minutes)}:${String(Math.floor((minutes % 1) * 60)).padStart(2, "0")}`;

const write = (node: Element, text: string) => {
  if (node.textContent !== text) {
    node.textContent = text;
  }
};

/** The step of one process, in the pixels of the scene. */
interface Step {
  left: number;
  right: number;
  /** The front edge of the step. */
  front: number;
  /** The size of one unit of the icon. */
  unit: number;
}

/** The drawing and the text of one process. */
class Post {
  readonly button: HTMLButtonElement;
  readonly monk: SVGGElement;
  step: Step = { left: 0, right: 0, front: 0, unit: 0 };
  readonly #node: HTMLElement;
  readonly #figure: SVGSVGElement;
  readonly #status: HTMLElement;
  readonly #action: HTMLElement;
  readonly #look: SVGGElement;
  readonly #incense: SVGGElement;
  #origin = 0;
  #rest: number | undefined;

  constructor(node: HTMLElement) {
    this.#node = node;
    this.#figure = find(node, "svg", SVGSVGElement);
    this.monk = find(node, ".monk", SVGGElement);
    this.button = find(node, "button", HTMLButtonElement);
    this.#status = find(node, "[data-status]", HTMLElement);
    this.#action = find(node, "[data-action]", HTMLElement);
    this.#look = find(node, ".look", SVGGElement);
    this.#incense = find(node, ".incense", SVGGElement);
    this.set("off", false);
    this.set("alert", false);
    this.glance(0);
  }

  measure(scene: DOMRect): void {
    const column = this.#node.getBoundingClientRect();
    const picture = this.#figure.getBoundingClientRect();
    this.step = {
      left: column.left - scene.left,
      right: column.right - scene.left,
      front: picture.bottom - scene.top,
      unit: picture.width / FIGURE.width,
    };
    this.#origin = picture.left - scene.left;
  }

  /** The point in the world where the cube with this number floats. */
  place(index: number): Vector {
    const { front, unit } = this.step;
    const [x, y] = PLACES[index];
    const z = FIGURE.depth * 0.12 * unit;

    return [
      this.#origin + (FIGURE.seat.x + x) * unit,
      heightOf(front + (FIGURE.seat.y - FIGURE.height + y) * unit, z),
      z,
    ];
  }

  get floor(): number {
    return heightOf(this.step.front, (FIGURE.depth / 2) * this.step.unit);
  }

  set(state: "alert" | "off" | "reach", on = true): void {
    this.monk.classList.toggle(state, on);
  }

  glance(units: number): void {
    this.#look.style.transform = `translateX(${units}px)`;
  }

  reach(): void {
    this.set("alert");
    this.set("reach");
    clearTimeout(this.#rest);
    this.#rest = window.setTimeout(() => {
      this.set("reach", false);
    }, 1300);
  }

  show(process: Process, lost: number): void {
    const count = process.jobs.filter((job) => job !== null).length;
    let text = count > 0 ? `Runs ${jobs(count)}` : "Waits for jobs";

    if (!process.up) {
      text = lost > 0 ? `Crashed. Lease ends in ${clock(process.lease)}` : "Crashed. Holds no jobs";
    }

    write(this.#status, text);
    write(this.#action, process.up ? "Crash" : "Start");
    this.#node.classList.toggle("down", !process.up);
    const left = clamp(process.lease / LEASE, 0, 1);
    this.#incense.style.setProperty("--left", left.toFixed(3));
    this.#incense.classList.toggle("out", left === 0);
  }
}

const play = (root: HTMLElement, signal: AbortSignal) => {
  const scene = find(root, ".scene", HTMLElement);
  const stage = find(root, ".stage", SVGSVGElement);
  const live = find(root, "[data-live]", HTMLElement);
  const status = find(root, "[data-field=status]", HTMLElement);
  const claimedBy = find(root, "[data-field=claimedBy]", HTMLElement);
  const lease = find(root, "[data-field=lease]", HTMLElement);
  const crashOne = find(root, "[data-crash]", HTMLButtonElement);
  const shadows = svg("g", stage);
  const layer = svg("g", stage);

  const posts = root
    .querySelectorAll<HTMLElement>(".process")
    .values()
    .filter((node) => node.checkVisibility())
    .map((node) => new Post(node))
    .toArray();

  const solids = new Map<Job, Solid>();
  const leaving = new Set<Solid>();
  /** The job in the panel that shows the document in MongoDB. */
  let shown: Job | null = null;

  const measure = () => {
    const box = scene.getBoundingClientRect();
    stage.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);

    for (const post of posts) {
      post.measure(box);
    }

    stage.style.setProperty("--line", `${50 * posts[0].step.unit}px`);

    for (const solid of solids.values()) {
      solid.size = CUBE * posts[0].step.unit;
    }
  };

  const describe = (completed = false) => {
    const owner = completed ? null : (shown?.owner ?? null);
    const state = owner ? "processing" : "pending";
    write(status, completed ? "completed" : state);
    status.dataset.status = status.textContent ?? "";
    write(claimedBy, owner ? `process-${owner.letter.toLowerCase()}` : "not set");

    const time =
      shown?.lost === true && owner ? `ends in ${clock(owner.lease)}` : "renewed every 30 s";

    write(lease, owner ? time : "not set");
  };

  const say = (text: string) => {
    live.textContent = text;
  };

  const rest = () => {
    if ([...processes.jobs].every(({ lost, owner }) => owner !== null && !lost)) {
      for (const post of posts) {
        post.set("alert", false);
        post.glance(0);
      }
    }
  };

  const takers = new Map<Process, number>();
  let ready = false;
  measure();

  const processes = new Processes(posts.length, {
    added(job, { index }, place) {
      const post = posts[index];

      const solid = new Solid(layer, { size: CUBE * post.step.unit, shadows });
      solid.mark("claimed");
      solids.set(job, solid);
      solid.hold(() => post.place(place));

      if (ready) {
        const [x, , z] = solid.position;
        solid.position = [x, heightOf(-80), z];
        solid.fly(() => post.place(place), { duration: 1.1, turns: 0.5 });
      }

      if (shown === null) {
        shown = job;
        job.work = 14;
        solid.mark("shown");
        describe();
      }
    },

    claimed(job, process, place) {
      const post = posts[process.index];
      const solid = solids.get(job);
      const far = Math.abs(post.place(0)[0] - (solid?.position[0] ?? 0)) / stage.clientWidth;
      const { unit } = post.step;
      solid?.mark("claimed");
      solid?.fly(() => post.place(place), {
        duration: 0.85 + far * 0.5,
        arc: (300 + far * 900) * unit,
      });
      post.reach();
      takers.set(process, (takers.get(process) ?? 0) + 1);

      if ([...processes.jobs].every(({ owner }) => owner)) {
        const parts = [...takers].map(
          ([{ letter }, count]) => `Process ${letter} took ${jobs(count)}.`,
        );

        say(`The lease ended. ${parts.join(" ")}`);
        takers.clear();
        setTimeout(rest, 1500);
      }

      describe();
    },

    completed(job) {
      const solid = solids.get(job);

      if (solid) {
        solid.mark("claimed", false);
        solid.mark("done");
        leaving.add(solid);
        solids.delete(job);
      }

      if (job === shown) {
        describe(true);
        shown = null;
      }
    },

    expired(process) {
      for (const [job, solid] of solids) {
        solid.mark("claimed", job.owner !== null);
      }

      if (processes.alive.length === 0) {
        say(
          `The lease of process ${process.letter} ended. No process runs, so the jobs wait in MongoDB.`,
        );
      }

      describe();
    },
  });

  const stepOf = ({ position: [x] }: Solid) =>
    posts.findLast(({ step }) => x >= step.left) ?? posts[0];

  const world = {
    gravity: 2400,
    floor: (solid: Solid) => stepOf(solid).floor,
    contain(solid: Solid) {
      const { step } = stepOf(solid);
      const radius = solid.size * 0.72;
      const front = (FIGURE.depth / 2) * step.unit - radius * 0.95;
      solid.confine(0, step.left + radius, step.right - radius);
      solid.confine(2, 0, Math.max(front, 0));
    },
  };

  const show = () => {
    for (const process of processes.all) {
      posts[process.index].show(process, processes.lostBy(process).length);
    }

    write(crashOne, processes.alive.length > 0 ? "Crash a process" : "Start the processes");

    if (shown?.lost === true) {
      describe();
    }
  };

  const loop = new Loop(scene, {
    step(seconds, time) {
      processes.step(seconds, !calm());

      for (const solid of [...solids.values(), ...leaving]) {
        solid.step(seconds, time, world);
      }

      separate([...solids.values()]);

      for (const solid of leaving) {
        const { unit } = posts[0].step;
        const [x, y, z] = solid.position;
        solid.position = [x, y + seconds * 1200 * unit, z];
        solid.opacity -= seconds;

        if (solid.opacity <= 0) {
          leaving.delete(solid);
          solid.remove();
        }
      }

      if (shown === null && leaving.size === 0) {
        shown = [...processes.jobs].find(({ lost, owner }) => owner !== null && !lost) ?? null;

        if (shown) {
          shown.work = 14;
          solids.get(shown)?.mark("shown");
          describe();
        }
      }
    },
    draw() {
      for (const solid of [...solids.values(), ...leaving]) {
        solid.draw(stepOf(solid).floor);
      }

      show();
    },
    moves: () => true,
  });

  const stop = (process: Process) => {
    const post = posts[process.index];
    const lost = crash(process);

    for (const [index, job] of lost.entries()) {
      solids.get(job)?.fall(1000 * post.step.unit, index * 0.05);
    }

    post.set("off");
    post.set("alert", false);
    post.set("reach", false);

    for (const { index } of processes.alive) {
      posts[index].set("alert");
      posts[index].glance(index > process.index ? -46 : 46);
    }

    say(`Process ${process.letter} crashed. ${jobs(lost.length)} fell down. The lease still runs.`);
  };

  const start = (process: Process) => {
    processes.start(process);
    posts[process.index].set("off", false);
    say(`Process ${process.letter} started.`);
  };

  for (const process of processes.all) {
    const post = posts[process.index];

    const toggle = () => {
      if (process.up) {
        stop(process);
      } else {
        start(process);
      }

      show();
      loop.start(9);
    };

    post.button.addEventListener("click", toggle, { signal });
    post.monk.addEventListener("click", toggle, { signal });
  }

  /** Crashes the process of the job in the panel, because the panel then shows what happens. */
  const crashNext = () => {
    const owner = shown?.owner;
    const process = owner?.up === true ? owner : processes.alive.at(0);

    if (process) {
      stop(process);
    } else {
      for (const stopped of processes.all) {
        start(stopped);
      }
    }

    show();
    loop.start(9);
  };

  crashOne.addEventListener("click", crashNext, { signal });

  ready = true;
  root.classList.add("live");
  loop.start();

  const resize = new ResizeObserver(() => {
    measure();

    for (const solid of solids.values()) {
      if (solid.motion.kind === "resting") {
        solid.fall();
      }
    }

    loop.start();
  });

  resize.observe(scene);
  signal.addEventListener("abort", () => {
    loop.stop();
    resize.disconnect();
    stage.replaceChildren();
  });
};

/** Phones show two processes. If the number changes, the scene starts again. */
export const hero = (root: HTMLElement): void => {
  const wide = matchMedia("(min-width: 45rem)");
  let run = new AbortController();
  play(root, run.signal);
  wide.addEventListener("change", () => {
    run.abort();
    run = new AbortController();
    play(root, run.signal);
  });
};
