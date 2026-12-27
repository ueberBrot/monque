import { find } from "../../art/find";
import { Loop } from "../../art/loop";
import { POLYHEDRA } from "../../art/polyhedron";
import { heightOf, Solid } from "../../art/solid";
import type { Vector } from "../../art/vector";
import { SLAB } from "./slab";

const PAYLOADS = {
  right: {
    key: "to",
    value: '"ada@example.com"',
    verdict: "No errors. The worker gets job.data.to as a string.",
    solid: { size: 50, form: POLYHEDRA.cube },
  },
  number: {
    key: "to",
    value: "42",
    verdict: "Type 'number' is not assignable to type 'string'.",
    solid: { size: 62, form: POLYHEDRA.pyramid },
  },
  name: {
    key: "too",
    value: '"ada@example.com"',
    verdict:
      "Object literal may only specify known properties, and 'too' does not exist in type 'JobPayload<{ to: string; }>'.",
    solid: { size: 58, form: POLYHEDRA.long },
  },
};

type Payload = keyof typeof PAYLOADS;

const START: Vector = [320, heightOf(-70), 0];
const HANDS: Vector = [320, heightOf(396), 0];

export const define = (root: HTMLElement): void => {
  const below = find(root, "[data-layer=below]", SVGGElement);
  const above = find(root, "[data-layer=above]", SVGGElement);
  const shadows = find(root, "[data-layer=shadows]", SVGGElement);
  const monk = find(root, ".monk", SVGGElement);
  const key = find(root, "[data-key]", HTMLElement);
  const value = find(root, "[data-value]", HTMLElement);
  const verdict = find(root, ".verdict", HTMLElement);
  const old = new Set<Solid>();
  const floor = heightOf(SLAB.hole);

  const world = {
    gravity: 2200,
    floor: () => floor,
    contain(solid: Solid) {
      solid.confine(0, 90, 550);
      solid.confine(2, -30, 45);
    },
  };

  below.replaceChildren();
  let current = new Solid(below, PAYLOADS.right.solid);
  current.mark("claimed");
  current.hold(() => HANDS);

  const loop = new Loop(root, {
    step(seconds, time) {
      for (const solid of [current, ...old]) {
        solid.step(seconds, time, world);
      }

      for (const solid of old) {
        solid.opacity -= seconds * 4;

        if (solid.opacity <= 0) {
          old.delete(solid);
          solid.remove();
        }
      }
    },
    draw() {
      for (const solid of [current, ...old]) {
        solid.draw(floor);
      }
    },
    moves: () => old.size > 0 || current.moves,
  });

  const drop = (payload: Payload) => {
    const { solid } = PAYLOADS[payload];
    const right = payload === "right";
    old.add(current);
    current = right ? new Solid(below, solid) : new Solid(above, { ...solid, shadows });
    current.position = START;

    if (right) {
      const solidInHands = current;
      monk.classList.add("alert");
      current.fly(() => HANDS, {
        duration: 0.75,
        turns: 0,
        land() {
          solidInHands.mark("claimed");
          monk.classList.remove("alert");
        },
      });
    } else {
      current.mark("wrong");
      current.fall(140);
      monk.classList.remove("alert");
    }
  };

  const show = (payload: Payload) => {
    const choice = PAYLOADS[payload];
    const right = payload === "right";
    key.textContent = choice.key;
    value.textContent = choice.value;
    key.classList.toggle("mistake", !right);
    verdict.textContent = choice.verdict;
    verdict.classList.toggle("bad", !right);
  };

  for (const input of root.querySelectorAll<HTMLInputElement>("input[name=payload]")) {
    input.addEventListener("change", () => {
      const payload = Object.keys(PAYLOADS).find((name): name is Payload => name === input.value);

      if (payload) {
        show(payload);
        drop(payload);
        loop.start(4);
      }
    });
  }
};
