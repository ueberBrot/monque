import { find } from "../../art/find";
import { Loop } from "../../art/loop";
import { POLYHEDRA } from "../../art/polyhedron";
import { heightOf, Solid } from "../../art/solid";
import type { Vector } from "../../art/vector";
import { GROUND, HANDS as HEIGHT_OF_HANDS, MONK, SIZE, WIDTH } from "./place";

const PAYLOADS = {
  right: {
    key: "to",
    value: '"ada@example.com"',
    verdict: "No errors. The worker gets job.data.to as a string.",
    solid: { size: SIZE, form: POLYHEDRA.cube },
  },
  number: {
    key: "to",
    value: "42",
    verdict: "Type 'number' is not assignable to type 'string'.",
    solid: { size: 80, form: POLYHEDRA.pyramid },
  },
  name: {
    key: "too",
    value: '"ada@example.com"',
    verdict:
      "Object literal may only specify known properties, and 'too' does not exist in type 'JobPayload<{ to: string; }>'.",
    solid: { size: 68, form: POLYHEDRA.long },
  },
};

type Payload = keyof typeof PAYLOADS;

const HANDS: Vector = [MONK.x, heightOf(HEIGHT_OF_HANDS), 0];

/** A job of the right type comes from above the monk. A wrong one comes from above the free floor. */
const ABOVE: Vector = [MONK.x, heightOf(-60), 0];
const BESIDE: Vector = [WIDTH - 100, heightOf(-60), 0];

export const define = (root: HTMLElement): void => {
  const layer = find(root, "[data-layer=solids]", SVGGElement);
  const shadows = find(root, "[data-layer=shadows]", SVGGElement);
  const monk = find(root, ".monk", SVGGElement);
  const key = find(root, "[data-key]", HTMLElement);
  const value = find(root, "[data-value]", HTMLElement);
  const expected = find(root, ".expected", SVGGElement);
  const verdict = find(root, ".verdict", HTMLElement);
  const old = new Set<Solid>();
  const floor = heightOf(GROUND);

  const world = {
    gravity: 2200,
    floor: (solid: Solid) => floor + solid.lift,
    contain(solid: Solid) {
      solid.confine(0, WIDTH - 140, WIDTH - 80);
      solid.confine(2, 0, 0);
    },
  };

  layer.replaceChildren();
  let current = new Solid(layer, PAYLOADS.right.solid);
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
        solid.draw(world.floor(solid));
      }
    },
    moves: () => old.size > 0 || current.moves,
  });

  const drop = (payload: Payload) => {
    const { solid } = PAYLOADS[payload];
    const right = payload === "right";
    old.add(current);
    current = new Solid(layer, right ? solid : { ...solid, shadows });
    current.position = right ? ABOVE : BESIDE;
    expected.classList.toggle("open", !right);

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
