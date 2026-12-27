import { FIGURE } from "../../art/figure";
import { find } from "../../art/find";
import { calm, Loop } from "../../art/loop";
import { CUBE, PLACES } from "../../art/monk";
import { heightOf, separate, Solid, svg } from "../../art/solid";
import { clamp } from "../../art/vector";
import type { Vector } from "../../art/vector";
import { clock, countOf, newsOf } from "./news";
import { LEASE, Processes } from "./processes";
import type { Job, Process } from "./processes";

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

  /** `lease` is the time until the oldest lease of a crash ends, or `null` without a crash. */
  show(process: Process, lease: number | null): void {
    const count = process.jobs.filter((job) => job !== null).length;
    const work = count > 0 ? `Runs ${countOf(count)}` : "Waits for jobs";
    write(this.#status, process.up ? work : "Crashed");
    write(this.#action, process.up ? "Crash" : "Start");
    this.#node.classList.toggle("down", !process.up);
    const left = clamp((lease ?? (process.up ? LEASE : 0)) / LEASE, 0, 1);
    this.#incense.style.setProperty("--left", left.toFixed(3));
    this.#incense.classList.toggle("out", left === 0);
  }
}

interface Options {
  /** The text for the time when nothing happens. */
  text: string;
  paused: boolean;
  signal: AbortSignal;
}

const play = (root: HTMLElement, { text, paused, signal }: Options): Loop => {
  const scene = find(root, ".scene", HTMLElement);
  const stage = find(root, ".stage", SVGSVGElement);
  const live = find(root, "[data-live]", HTMLElement);
  const status = find(root, "[data-field=status]", HTMLElement);
  const claimedBy = find(root, "[data-field=claimedBy]", HTMLElement);
  const expiry = find(root, "[data-field=leaseExpiresAt]", HTMLElement);
  const news = find(root, "[data-news]", HTMLElement);
  const pause = find(root, "[data-pause]", HTMLButtonElement);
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
  let note = text;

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

    const lease = shown?.lease ?? LEASE;
    const time = lease > 0 ? `in ${clock(lease)} min` : "in the past";
    write(expiry, owner ? time : "not set");
  };

  const rest = () => {
    if ([...processes.jobs].every(({ lease, owner }) => owner !== null && lease === null)) {
      for (const post of posts) {
        post.set("alert", false);
        post.glance(0);
      }
    }
  };

  /** Shows a job of the highest step, because low screens show that process first. */
  const choose = () => {
    shown = processes.all.flatMap(({ jobs }) => jobs).findLast((job) => job !== null) ?? null;

    if (shown) {
      shown.work = 14;
      solids.get(shown)?.mark("shown");
      describe();
    }
  };

  let ready = false;
  measure();

  const processes = new Processes(posts.length === 2 ? 2 : 3, {
    added(job, { index }, place) {
      const post = posts[index];

      const solid = new Solid(layer, { size: CUBE * post.step.unit, shadows });
      solid.mark("claimed");
      solids.set(job, solid);
      solid.hold(() => post.place(place));

      if (ready) {
        solid.appear();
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

      if (processes.waiting.length === 0) {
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

    recovered() {
      for (const [job, solid] of solids) {
        solid.mark("claimed", job.owner !== null);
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
    const { alive, all, lost } = processes;

    for (const process of all) {
      const oldest = lost.find(({ owner }) => owner === process);
      posts[process.index].show(process, oldest?.lease ?? null);
    }

    const sentence = newsOf(processes, note);
    write(news, sentence);

    if (processes.settled) {
      write(live, sentence);
    }

    if (alive.length === 0) {
      write(crashOne, "Start the processes");
    } else {
      write(crashOne, calm() && lost.length > 0 ? "Let the lease end" : "Crash a process");
    }

    if (shown && shown.lease !== null) {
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
        solid.position = [x, y + seconds * 900 * unit, z];
        solid.opacity -= seconds * 1.8;

        if (solid.opacity <= 0) {
          leaving.delete(solid);
          solid.remove();
        }
      }

      if (shown === null && leaving.size === 0) {
        choose();
      }
    },
    draw() {
      for (const solid of [...solids.values(), ...leaving]) {
        if (calm()) {
          solid.settle();
        }

        solid.draw(stepOf(solid).floor);
      }

      show();
    },
    moves: () => true,
  });

  const setPaused = (on: boolean) => {
    loop.paused = on;
    scene.classList.toggle("paused", on);
    pause.setAttribute("aria-label", on ? "Play the scene" : "Pause the scene");
  };

  pause.addEventListener(
    "click",
    () => {
      setPaused(!loop.paused);
    },
    { signal },
  );

  /** With reduced motion, the lease stays visible until the reader lets it end. */
  const go = (seconds: number, message: () => string) => {
    setPaused(false);
    loop.start(seconds);

    while (calm() && processes.claims) {
      loop.start(1);
    }

    if (!processes.settled) {
      write(live, message());
    }
  };

  const stop = (process: Process) => {
    const post = posts[process.index];
    const lost = processes.crash(process);
    note = `Process ${process.letter} crashed. It ran no jobs.`;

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

    go(3, () => (lost.length > 0 ? newsOf(processes, note) : note));
  };

  const start = (...stopped: Process[]) => {
    for (const process of stopped) {
      processes.start(process);
      posts[process.index].set("off", false);
    }

    note =
      stopped.length === 1 ? `Process ${stopped[0].letter} started.` : "All processes started.";
    go(3, () => note);
  };

  for (const process of processes.all) {
    const post = posts[process.index];

    const toggle = () => {
      if (process.up) {
        stop(process);
      } else {
        start(process);
      }
    };

    post.button.addEventListener("click", toggle, { signal });
    post.monk.addEventListener("click", toggle, { signal });
  }

  /** Crashes the process of the job in the panel, because the panel then shows what happens. */
  const crashNext = () => {
    if (calm() && processes.lost.length > 0 && processes.alive.length > 0) {
      go(8, () => newsOf(processes, note));

      return;
    }

    const owner = shown?.owner;
    const process = owner?.up === true ? owner : processes.alive.at(-1);

    if (process) {
      stop(process);
    } else {
      start(...processes.all);
    }
  };

  crashOne.addEventListener("click", crashNext, { signal });

  ready = true;
  root.classList.add("live");
  write(live, "");
  choose();
  setPaused(paused);

  const resize = new ResizeObserver(() => {
    const before = [...solids.values()].map((solid) => {
      const post = stepOf(solid);
      const { left, unit } = post.step;
      const [x, y, z] = solid.position;

      return { solid, post, from: [(x - left) / unit, (y - post.floor) / unit, z / unit] as const };
    });

    measure();

    for (const { solid, post, from } of before) {
      const { left, unit } = post.step;
      const [x, y, z] = from;
      solid.position = [left + x * unit, post.floor + y * unit, z * unit];
      solid.settle();
    }

    loop.start();
  });

  resize.observe(scene);
  signal.addEventListener("abort", () => {
    loop.stop();
    resize.disconnect();
    stage.replaceChildren();
  });

  return loop;
};

/** Phones show two processes. If the number changes, the scene starts again. */
export const hero = (root: HTMLElement): void => {
  const wide = matchMedia("(min-width: 45rem)");
  const text = find(root, "[data-news]", HTMLElement).textContent?.trim() ?? "";
  let run = new AbortController();
  let loop = play(root, { text, paused: false, signal: run.signal });
  wide.addEventListener("change", () => {
    run.abort();
    run = new AbortController();
    loop = play(root, { text, paused: loop.paused, signal: run.signal });
  });
};
