import { COS, draw, POLYHEDRA, SIN, UPRIGHT, VISIBLE } from "./polyhedron";
import type { Polyhedron } from "./polyhedron";
import {
  add,
  between,
  blend,
  clamp,
  combine,
  cross,
  dot,
  length,
  multiply,
  ORIGIN,
  rotate,
  rotateBy,
  subtract,
  turn,
} from "./vector";
import type { Quaternion, Vector } from "./vector";

const SVG = "http://www.w3.org/2000/svg";

export const svg = <Name extends keyof SVGElementTagNameMap>(
  name: Name,
  parent: Element,
  className = "",
): SVGElementTagNameMap[Name] => {
  const node = document.createElementNS(SVG, name);

  if (className !== "") {
    node.setAttribute("class", className);
  }

  parent.append(node);

  return node;
};

/** The height of a point in the world that is drawn at `y` on the screen, where y points down. */
export const heightOf = (y: number, z = 0): number => (z * SIN - y) / COS;

const easeOut = (t: number) => 1 - (1 - t) ** 4;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
const either = (range: number) => (Math.random() - 0.5) * range;

export interface World {
  gravity: number;
  floor: (solid: Solid) => number;
  /** Keeps a falling solid inside the walls. */
  contain?: (solid: Solid) => void;
}

interface Flight {
  /** Seconds. */
  duration: number;
  /** How far the path rises over the straight line. */
  arc?: number;
  turns?: number;
  land?: () => void;
}

type Place = () => Vector;

type Motion =
  | { kind: "held"; place: Place }
  | ({ kind: "flying"; from: Vector; spin: Quaternion; place: Place; time: number } & Flight)
  | { kind: "falling"; wait: number; calm: number; grounded: number }
  | { kind: "resting" };

interface Options {
  size: number;
  form?: Polyhedron;
  /** The layer for the shadow. Without it, the solid has no shadow. */
  shadows?: Element;
}

/** A solid with flat faces and one dark outline, like the cubes of the icon. */
export class Solid {
  size: number;
  position: Vector = ORIGIN;
  velocity: Vector = ORIGIN;
  spin: Vector = ORIGIN;
  rotation: Quaternion = UPRIGHT;
  opacity = 1;
  /** Without this, a held solid moves up and down a little. */
  still = false;
  motion: Motion = { kind: "resting" };
  readonly node: SVGGElement;
  readonly #form: Polyhedron;
  readonly #faces: SVGPathElement[];
  readonly #bands: SVGPathElement[];
  readonly #shadow: SVGEllipseElement | undefined;
  readonly #phase = Math.random() * 2 * Math.PI;
  /** From 0 to 1 while the solid appears. */
  #grown = 1;
  #drawn = "";

  constructor(layer: Element, { size, form = POLYHEDRA.cube, shadows }: Options) {
    this.size = size;
    this.#form = form;
    this.#shadow = shadows && svg("ellipse", shadows, "shadow");
    this.node = svg("g", layer, "solid");
    this.#faces = Array.from({ length: VISIBLE.faces }, () => svg("path", this.node));
    this.#bands = Array.from({ length: VISIBLE.sides }, () => svg("path", this.node, "band"));
  }

  /**
   * The front corners of a solid are drawn below its place on the floor. A floor that is higher by this much
   * keeps the whole solid above a line.
   */
  get lift(): number {
    const front = Math.max(...this.#form.corners.map((corner) => rotate(this.rotation, corner)[2]));

    return (front * this.size * SIN) / COS;
  }

  get moves(): boolean {
    return this.motion.kind !== "resting" && !(this.motion.kind === "held" && this.still);
  }

  mark(name: string, on = true): void {
    this.node.classList.toggle(name, on);
  }

  remove(): void {
    this.node.remove();
    this.#shadow?.remove();
  }

  /** Lets the solid appear at its place. */
  appear(): void {
    this.#grown = 0;
  }

  /** Puts a held or flying solid at its place, for example after the place moved. */
  settle(): void {
    if (this.motion.kind === "held" || this.motion.kind === "flying") {
      this.hold(this.motion.place);
      this.rotation = UPRIGHT;
      this.#grown = 1;
    }
  }

  hold(place: Place): void {
    this.motion = { kind: "held", place };
    this.position = place();
    this.velocity = ORIGIN;
  }

  fly(place: Place, flight: Flight): void {
    const { position: from, rotation: spin } = this;
    this.motion = { ...flight, kind: "flying", time: 0, from, place, spin };
  }

  fall(push = 0, wait = 0): void {
    this.motion = { wait, kind: "falling", calm: 0, grounded: 0 };
    this.velocity = add(this.velocity, [either(push), 0, 40]);
    this.spin = [either(9), either(9), either(9)];
  }

  step(seconds: number, time: number, world: World): void {
    const { motion } = this;
    this.#grown = Math.min(1, this.#grown + seconds / 0.4);

    if (motion.kind === "flying") {
      this.#fly(motion, seconds);
    } else if (motion.kind === "held") {
      const lift = this.still ? 0 : Math.sin(time * 1.1 + this.#phase) * this.size * 0.09;
      const pull = subtract(add(motion.place(), [0, lift, 0]), this.position);
      const force = add(multiply(pull, 70), this.velocity, -13);
      this.velocity = add(this.velocity, force, seconds);
      this.position = add(this.position, this.velocity, seconds);
      this.rotation = blend(this.rotation, UPRIGHT, Math.min(1, seconds * 7));
    } else if (motion.kind === "falling") {
      motion.wait -= seconds;

      for (let part = 0; part < 3 && motion.wait <= 0; part += 1) {
        this.#collide(motion, seconds / 3, world);
      }
    }
  }

  #fly(motion: Motion & { kind: "flying" }, seconds: number): void {
    motion.time += seconds;
    const { from, spin, place, duration, arc = 0, turns = 1, land } = motion;
    const share = clamp(motion.time / duration, 0, 1);

    const next = add(between(from, place(), easeInOut(share)), [
      0,
      Math.sin(Math.PI * share) * arc,
      0,
    ]);

    this.velocity = multiply(subtract(next, this.position), 1 / Math.max(seconds, 0.001));
    this.position = next;
    this.rotation = combine(
      turn([0, 1, 0], easeInOut(share) * 2 * Math.PI * turns),
      blend(spin, UPRIGHT, easeOut(share)),
    );

    if (share === 1) {
      this.hold(place);
      this.rotation = UPRIGHT;
      land?.();
    }
  }

  /** A rigid body on a floor: every corner that touches the floor gets an impulse. */
  #collide(motion: Motion & { kind: "falling" }, seconds: number, world: World): void {
    this.velocity = add(this.velocity, [0, -world.gravity, 0], seconds);
    this.position = add(this.position, this.velocity, seconds);
    this.rotation = rotateBy(this.rotation, this.spin, seconds);
    const floor = world.floor(this);
    let depth = 0;
    let touching = 0;

    for (const corner of this.#form.corners) {
      const arm = multiply(rotate(this.rotation, corner), this.size);
      const gap = this.position[1] + arm[1] - floor;

      if (gap < 0) {
        touching += 1;
        depth = Math.min(depth, gap);
        this.#bounce(arm);
      }
    }

    this.position = add(this.position, [0, -depth * 0.8, 0]);
    world.contain?.(this);
    const slow = 1 - (touching >= 3 ? 5.5 : 0.5) * seconds;
    this.spin = [
      clamp(this.spin[0] * slow, -14, 14),
      clamp(this.spin[1] * slow, -14, 14),
      clamp(this.spin[2] * slow, -14, 14),
    ];

    if (touching >= 3) {
      const drag = 1 - 4 * seconds;
      this.velocity = [this.velocity[0] * drag, this.velocity[1], this.velocity[2] * drag];
      const energy = length(this.velocity) + length(this.spin) * this.size;
      motion.calm = energy < 34 ? motion.calm + seconds : 0;
      motion.grounded += seconds;

      if (motion.calm > 0.16 || motion.grounded > 1.6) {
        this.motion = { kind: "resting" };
        this.velocity = ORIGIN;
        this.spin = ORIGIN;
      }
    }
  }

  #bounce(arm: Vector): void {
    const inertia = this.size ** 2 / 6;
    const speed = add(this.velocity, cross(this.spin, arm));

    if (speed[1] >= 0) {
      return;
    }

    const push = (direction: Vector, amount: number) => {
      this.velocity = add(this.velocity, direction, amount);
      this.spin = add(this.spin, cross(arm, direction), amount / inertia);
    };

    const mass = (direction: Vector) => {
      const lever = cross(arm, direction);

      return 1 / (1 + dot(lever, lever) / inertia);
    };

    const up: Vector = [0, 1, 0];
    const lift = -(speed[1] < -120 ? 1.32 : 1) * speed[1] * mass(up);
    push(up, lift);
    const slide = Math.hypot(speed[0], speed[2]);

    if (slide > 1) {
      const back: Vector = [-speed[0] / slide, 0, -speed[2] / slide];
      push(back, Math.min(0.55 * lift, slide * mass(back)));
    }
  }

  /** Keeps the solid between two walls, and pushes it back from them. */
  confine(axis: 0 | 2, low: number, high: number): void {
    const at = this.position[axis];

    if (at >= low && at <= high) {
      return;
    }

    const speed = Math.abs(this.velocity[axis]) * (at < low ? 0.4 : -0.4);
    const [x, y, z] = this.position;
    const [vx, vy, vz] = this.velocity;
    const inside = clamp(at, low, high);
    this.position = axis === 0 ? [inside, y, z] : [x, y, inside];
    this.velocity = axis === 0 ? [speed, vy, vz] : [vx, vy, speed];
  }

  /** Without a floor, the solid has no shadow. */
  draw(floor?: number): void {
    const [x, height, z] = this.position;
    const y = z * SIN - height * COS;
    const grown = easeOut(this.#grown);
    const opacity = this.opacity * grown;
    this.node.setAttribute(
      "transform",
      `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(0.6 + 0.4 * grown).toFixed(3)})`,
    );
    this.node.style.opacity = opacity.toFixed(2);

    if (this.#shadow && floor === undefined) {
      this.#shadow.style.opacity = "0";
    } else if (this.#shadow && floor !== undefined) {
      const near = clamp(1 - (height - floor) / (this.size * 9), 0, 1);
      this.#shadow.setAttribute(
        "transform",
        `translate(${x.toFixed(1)} ${(z * SIN - floor * COS).toFixed(1)}) scale(${(this.size * (0.95 - near * 0.1)).toFixed(1)} ${(this.size * 0.5).toFixed(1)})`,
      );
      this.#shadow.style.opacity = (near ** 2 * 0.34 * opacity).toFixed(2);
    }

    const key = [...this.rotation, this.size].map((value) => value.toFixed(3)).join(" ");

    if (key !== this.#drawn) {
      this.#drawn = key;
      this.#outline();
    }
  }

  #outline(): void {
    const { faces, bands } = draw(this.#form, this.rotation, this.size);

    for (const [index, node] of this.#faces.entries()) {
      const face = faces.at(index);
      node.setAttribute("d", face?.path ?? "");
      node.setAttribute("class", face?.tone ?? "");
    }

    for (const [index, node] of this.#bands.entries()) {
      node.setAttribute("d", bands.at(index) ?? "");
    }
  }
}

/** Pushes falling solids apart. A ball for each solid is close enough at this size. */
export const separate = (solids: readonly Solid[]): void => {
  const loose = solids.filter(({ motion: { kind } }) => kind === "falling" || kind === "resting");

  for (const [index, a] of loose.entries()) {
    for (const b of loose.slice(index + 1)) {
      const [x, y, z] = subtract(b.position, a.position);
      const distance = Math.hypot(x, y, z);
      const wanted = (a.size + b.size) * 0.62;

      if (distance < wanted && distance > 0) {
        const away: Vector = [x / distance, 0, z / distance];

        for (const [solid, sign] of [
          [a, -1],
          [b, 1],
        ] as const) {
          solid.position = add(solid.position, away, ((wanted - distance) / 2) * sign);
          solid.velocity = add(solid.velocity, away, 26 * sign);

          if (solid.motion.kind === "resting") {
            solid.motion = { kind: "falling", wait: 0, calm: 0, grounded: 0 };
          }
        }
      }
    }
  }
};
