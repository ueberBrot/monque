import { tower } from "../art/buildings";
import { FIGURE, figure } from "../art/figure";
import { CUBE, monk, PLACES } from "../art/monk";
import type { MonkKind } from "../art/monk";
import { cube } from "../art/polyhedron";
import { sheet } from "../art/sheet";

export const WIDTH = 300;
export const GROUND = 200;

const SCALE = 0.066;

const worker = (kind: MonkKind, jobs: number, x = 170, scale = SCALE): string => {
  const cubes = PLACES.slice(0, jobs).map(([dx, dy]) =>
    cube(x + dx * scale, GROUND + dy * scale, CUBE * scale, "claimed"),
  );

  return `${monk(kind, x, GROUND, scale)}${cubes.join("")}`;
};

const pile = [
  [112, 41],
  [214, 41],
  [163, 117],
]
  .map(([x, y]) => cube(x, GROUND - y, 62))
  .join("");

const lease = `<g class="icon" transform="translate(74 ${GROUND - FIGURE.height * 0.062 + 22}) scale(0.062)">${figure("a", 1)}</g>`;

const sheets = `<path class="beam" d="M-10 8H310"/><g transform="translate(0 10) scale(0.82)">${[
  "1",
  "8",
]
  .map((day, index) => sheet(90 + index * 170, 0, { day, weekday: "Mon", time: "09:00" }))
  .join("")}</g>`;

const floors = `<g transform="translate(160 ${GROUND}) scale(0.44)">${tower([2, 4])}</g>`;

const team = worker("c", 1, 58, 0.05) + worker("a", 1, 158, 0.05) + worker("b", 1, 258, 0.05);

/** The drawings for the pages whose topic one can draw. */
export const FIGURES = new Map([
  ["core-concepts/jobs", pile],
  ["core-concepts/workers", worker("a", 5)],
  ["core-concepts/scheduling", sheets],
  ["core-concepts/retry", floors],
  ["advanced/atomic-claim", team],
  ["advanced/heartbeat", lease],
]);
