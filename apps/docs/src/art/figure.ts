import { CUBE, monk, PLACES } from "./monk";
import type { MonkKind } from "./monk";
import { cube } from "./polyhedron";

/**
 * The picture of a process: a monk and the incense that burns while its lease runs. Both stand on the bottom
 * edge. All lengths are in the units of the icon.
 */
export const FIGURE = {
  width: 2900,
  height: 2800,
  /** The point where the monk sits. */
  seat: { x: 1360, y: 2800 },
  incense: { x: 2690, y: 2800 - 130, height: 1000 },
};

const incense = () => {
  const { x, y, height } = FIGURE.incense;
  const top = y - height;

  return (
    `<g class="incense"><path class="smoke" d="M${x} ${top - 60}c-90 -140 90 -240 0 -400s90 -220 10 -380"/>` +
    `<g class="stick" style="transform-origin:${x}px ${y}px"><path class="outline" d="M${x} ${y}V${top}"/><path class="wood" d="M${x} ${y}V${top}"/></g>` +
    `<circle class="ember" cx="${x}" cy="${top}" r="52"/>` +
    `<path class="bowl" d="M${x - 180} ${y - 50}H${x + 180}L${x + 120} ${y + 130}H${x - 120}Z"/></g>`
  );
};

/**
 * The cubes stand still here. The script of the page replaces them with cubes that move. With `shown`, the last
 * cube is the job in the panel.
 */
export const figure = (kind: MonkKind, jobs: number, shown = false): string => {
  const { x, y } = FIGURE.seat;

  const cubes = PLACES.slice(0, jobs).map(([dx, dy], index) =>
    cube(x + dx, y + dy, CUBE, shown && index === jobs - 1 ? "claimed shown" : "claimed"),
  );

  return `${incense()}${monk(kind, x, y, 1)}<g class="cubes">${cubes.join("")}</g>`;
};
