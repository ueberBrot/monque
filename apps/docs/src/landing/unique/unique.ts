import { find } from "../../art/find";
import { Loop } from "../../art/loop";
import { heightOf, Solid } from "../../art/solid";
import { BAYS, FLOOR } from "./shelf";

const SIZE = 82;
const FIRST_ID = 0x3a_d0;

interface Bay {
  key: string;
  x: number;
  /** The job that holds the key. */
  job: { id: number; solid: Solid } | null;
  /** Cubes that fall and find the key in use. */
  extra: Set<Solid>;
}

export const unique = (root: HTMLElement): void => {
  const layer = find(root, "[data-layer=solids]", SVGGElement);
  const shadows = find(root, "[data-layer=shadows]", SVGGElement);
  const calls = find(root, ".calls", HTMLOListElement);
  const bays: Bay[] = BAYS.map((bay) => ({ ...bay, job: null, extra: new Set() }));
  const leaving = new Set<Solid>();
  const floor = heightOf(FLOOR);
  let nextId = FIRST_ID;

  const inside = (x: number) => ({
    gravity: 2300,
    floor: () => floor,
    contain(solid: Solid) {
      solid.confine(0, x - 42, x + 42);
      solid.confine(2, -14, 14);
    },
  });

  const add = (bay: Bay) => {
    const solid = new Solid(layer, { size: SIZE, shadows });
    solid.position = [bay.x + (Math.random() - 0.5) * 20, heightOf(-80), 0];
    solid.velocity = [0, -200, 0];
    solid.fall(20);
    solid.spin = [solid.spin[0] * 0.35, solid.spin[1] * 0.35, solid.spin[2] * 0.35];

    return solid;
  };

  const report = (left: string, right: string, kind: string) => {
    const line = document.createElement("li");
    const [call, result] = [document.createElement("span"), document.createElement("span")];
    call.textContent = left;
    result.textContent = right;
    result.className = kind;
    line.append(call, result);
    calls.prepend(line);

    while (calls.children.length > 4) {
      calls.lastElementChild?.remove();
    }
  };

  const enqueue = (bay: Bay) => {
    const solid = add(bay);
    const stored = bay.job;

    if (stored) {
      bay.extra.add(solid);
    } else {
      bay.job = { id: nextId, solid };
      nextId += 1;
    }

    const id = (bay.job?.id ?? 0).toString(16);
    report(
      `enqueue(…, { uniqueKey: "${bay.key}" })`,
      `${stored ? "same" : "new"} job …${id}`,
      stored ? "same" : "new",
    );
  };

  /** A second cube with the key disappears in the first one, which jumps. */
  const join = ({ extra, job }: Bay) => {
    for (const solid of extra) {
      if (job && solid.position[1] - job.solid.position[1] < SIZE * 1.1) {
        extra.delete(solid);
        solid.remove();
        job.solid.velocity = [0, 220, 0];
        job.solid.fall();
        job.solid.spin = [Math.random() * 2 - 1, 0, Math.random() * 2 - 1];
      }
    }
  };

  const all = () => bays.flatMap(({ extra, job }) => (job ? [job.solid, ...extra] : [...extra]));

  const loop = new Loop(root, {
    step(seconds, time) {
      for (const bay of bays) {
        for (const solid of bay.job ? [bay.job.solid, ...bay.extra] : bay.extra) {
          solid.step(seconds, time, inside(bay.x));
        }

        join(bay);
      }

      for (const solid of leaving) {
        const [x, y, z] = solid.position;
        solid.position = [x, y + seconds * 420, z];
        solid.opacity -= seconds * 1.4;

        if (solid.opacity <= 0) {
          leaving.delete(solid);
          solid.remove();
        }
      }
    },
    draw() {
      for (const solid of [...all(), ...leaving]) {
        solid.draw(floor);
      }
    },
    moves: () => leaving.size > 0 || all().some(({ moves }) => moves),
  });

  layer.replaceChildren();
  calls.replaceChildren();
  enqueue(bays[0]);

  for (const bay of bays) {
    find(root, `[data-key="${bay.key}"]`, HTMLButtonElement).addEventListener("click", () => {
      enqueue(bay);
      loop.start(2);
    });
  }

  find(root, "[data-finish]", HTMLButtonElement).addEventListener("click", () => {
    if (bays.every(({ job }) => job === null)) {
      return;
    }

    for (const bay of bays) {
      for (const solid of bay.job ? [bay.job.solid, ...bay.extra] : bay.extra) {
        solid.mark("done");
        leaving.add(solid);
      }

      bay.job = null;
      bay.extra.clear();
    }

    report("The jobs ended", "The keys are free again", "");
    loop.start(2);
  });

  loop.start(2);
};
