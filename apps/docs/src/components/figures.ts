import { tower } from "../art/buildings";
import { CUBE, monk, PLACES } from "../art/monk";
import type { MonkKind } from "../art/monk";
import { cube } from "../art/polyhedron";
import { sheet } from "../art/sheet";
import { FIGURE, figure } from "../landing/hero/figure";

export const WIDTH = 300;
export const GROUND = 200;

const SCALE = 0.066;

const worker = (kind: MonkKind, jobs: number, x = 170, scale = SCALE): string => {
  const cubes = PLACES.slice(0, jobs).map(([dx, dy]) =>
    cube(x + dx * scale, GROUND + dy * scale, CUBE * scale, "claimed"),
  );

  return `${monk(kind, x, GROUND, scale)}${cubes.join("")}`;
};

const row = (...kinds: string[]): string =>
  kinds.map((kind, index) => cube(66 + index * 84, GROUND - 37, 56, kind)).join("");

const pile = (kinds: readonly [string, string, string]): string =>
  cube(112, GROUND - 41, 62, kinds[0]) +
  cube(214, GROUND - 41, 62, kinds[1]) +
  cube(163, GROUND - 117, 62, kinds[2]);

const incense = (kind: MonkKind): string =>
  `<g class="icon" transform="translate(74 ${GROUND - FIGURE.height * 0.062 + 22}) scale(0.062)">${figure(kind, 1)}</g>`;

const sheets = `<path class="beam" d="M-10 8H310"/><g transform="translate(0 10) scale(0.82)">${[
  "1",
  "8",
]
  .map((day, index) => sheet(90 + index * 170, 0, { day, weekday: "Mon", time: "09:00" }))
  .join("")}</g>`;

const floors = `<g transform="translate(160 ${GROUND}) scale(0.44)">${tower([2, 4])}</g>`;

const team = worker("c", 1, 58, 0.05) + worker("a", 1, 158, 0.05) + worker("b", 1, 258, 0.05);

/** The drawing beside the title of a page. */
const FIGURES = new Map(
  Object.entries({
    "getting-started/quick-start": worker("a", 1),
    "getting-started/upgrade-to-2": row("done", "", ""),
    "getting-started/packages": pile(["claimed", "", "wrong"]),
    "core-concepts/jobs": pile(["", "", ""]),
    "core-concepts/workers": worker("a", 5),
    "core-concepts/scheduling": sheets,
    "core-concepts/retry": floors,
    "core-concepts/management": row("done", "failed", "claimed"),
    "core-concepts/options": worker("b", 3),
    "advanced/production-checklist": row("done", "done", "done"),
    "advanced/atomic-claim": team,
    "advanced/heartbeat": incense("a"),
    "advanced/change-streams": worker("c", 1),
    "advanced/testing": pile(["done", "done", "failed"]),
    "dashboard/setup": worker("c", 5),
    "dashboard/configuration": worker("b", 1),
    "dashboard/docker": pile(["claimed", "claimed", "claimed"]),
    "management/surface": worker("a", 3),
    "management/http-api": row("", "claimed", "done"),
    "integrations/tsed": worker("b", 5),
    "integrations/effect": worker("c", 3),
    "integrations/opentelemetry": incense("c"),
  }),
);

export const figureOf = (id: string): string => FIGURES.get(id) ?? pile(["", "", ""]);
