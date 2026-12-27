import { find } from "../../art/find";
import { calm, Loop } from "../../art/loop";
import { heightOf, Solid } from "../../art/solid";
import type { Vector } from "../../art/vector";
import { Dates } from "./dates";
import { HEIGHT, JOB, RAIL, Row } from "./row";

const DAY = new Intl.DateTimeFormat("en", { weekday: "short", day: "numeric", month: "short" });

const WEEKDAY = new Intl.DateTimeFormat("en", { weekday: "short" });

const MONTH = new Intl.DateTimeFormat("en", { month: "short" });

const TIME = new Intl.DateTimeFormat("en", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const nameOf = (date: Date) => `${DAY.format(date)}, ${TIME.format(date)}`;

const WORLD = { gravity: 0, floor: () => 0 };

export const schedule = (root: HTMLElement): void => {
  const drawing = find(root, ".drawing", SVGSVGElement);
  const layer = find(root, "[data-layer=row]", SVGGElement);
  const jobLayer = find(root, "[data-layer=job]", SVGGElement);
  const outcome = find(root, ".outcome", HTMLElement);
  const next = find(root, "[data-next]", HTMLButtonElement);
  const power = find(root, "[data-power]", HTMLButtonElement);
  const height = heightOf(RAIL - JOB * 0.82);
  jobLayer.replaceChildren();
  const solid = new Solid(jobLayer, { size: JOB });
  solid.still = true;

  const cron = () => find(root, "input[name=cron]:checked", HTMLInputElement).value;

  let row = new Row(drawing.clientWidth);
  let dates = new Dates(cron(), new Date());
  let runs = true;
  /** What happens when the cube is at the sheet. */
  let arrival: { timer: number; land: () => void } | null = null;

  const setMonk = (state: string, on: boolean) => {
    layer.querySelector(".monk")?.classList.toggle(state, on);
  };

  const write = () => {
    const shown = [
      ...dates.passed,
      ...dates.next(row.sheets - dates.passed.length).map((date) => ({ date, state: "" })),
    ];

    const fill = (name: string, textOf: (entry: (typeof shown)[number]) => string) => {
      for (const [index, node] of layer.querySelectorAll(`.${name}`).entries()) {
        node.textContent = textOf(shown[index]);
      }
    };

    fill("weekday", ({ date }) => `${WEEKDAY.format(date)}, ${MONTH.format(date)}`);
    fill("day", ({ date }) => String(date.getDate()));
    fill("time", ({ date }) => TIME.format(date));
    fill("mark", ({ state }) => state);
  };

  /** Shows on each sheet if the job ran. */
  const stamp = () => {
    for (const [index, sheet] of layer.querySelectorAll(".sheet").entries()) {
      const state = dates.passed.at(index)?.state;
      sheet.classList.toggle("missed", state === "missed");
      sheet.classList.toggle("ran", state === "ran" || state === "ran late");
    }
  };

  const loop = new Loop(root, {
    step(seconds, time) {
      solid.step(seconds, time, WORLD);
    },
    draw() {
      solid.draw();
    },
    moves: () => solid.moves,
  });

  /** Ends the last jump at once. Without `land`, the jump has no effect. */
  const arrive = (land: boolean) => {
    const ended = arrival;
    arrival = null;
    clearTimeout(ended?.timer);

    if (land) {
      ended?.land();
    }
  };

  /** The place of the cube: the sheet of its date, or the start of the rail. */
  const place = (): Vector => {
    const index = dates.place;

    return [index === -1 ? row.start : row.x(index), height, 0];
  };

  const show = () => {
    const at = place();
    arrive(false);
    write();
    stamp();
    solid.hold(() => at);
    solid.draw();
  };

  const announce = () => {
    outcome.textContent = `The next date is ${nameOf(dates.next(1)[0])}.`;
  };

  const reset = () => {
    dates = new Dates(cron(), new Date());
    show();
    announce();
  };

  const build = () => {
    drawing.setAttribute("viewBox", `0 0 ${row.width} ${HEIGHT}`);
    layer.innerHTML = row.markup();
    setMonk("off", !runs);
    show();
  };

  const wake = () => {
    setMonk("alert", true);
    setTimeout(() => {
      setMonk("alert", false);
    }, 900);
  };

  /** Moves the cube to the sheet of its date. */
  const jump = (arc: number) => {
    const at = place();
    const wakes = runs;
    solid.fly(() => at, { arc, duration: 0.75 });
    arrival = {
      land() {
        stamp();

        if (wakes) {
          wake();
        }
      },
      timer: window.setTimeout(
        () => {
          arrive(true);
        },
        calm() ? 0 : 390,
      ),
    };
    write();
    loop.start(2);
  };

  next.addEventListener("click", () => {
    arrive(true);

    if (dates.passed.length === row.sheets) {
      dates.turn();
      stamp();
    }

    const name = nameOf(dates.pass(runs));

    if (runs) {
      outcome.textContent = `The job ran on ${name}. Its next date is ${nameOf(dates.next(1)[0])}.`;
      jump(84);
    } else {
      outcome.textContent = `${name} passed. The application did not run, so nothing happened.`;
      jump(dates.missed === 1 ? 40 : 0);
    }
  });

  power.addEventListener("click", () => {
    arrive(true);
    runs = !runs;
    setMonk("off", !runs);
    power.textContent = runs ? "Stop the application" : "Start the application";

    if (!runs) {
      outcome.textContent = "The application is stopped. Go on to the next dates.";

      return;
    }

    const { missed } = dates;
    const late = dates.catchUp();

    if (!late) {
      outcome.textContent = "The application runs again. No date passed in the meantime.";

      return;
    }

    const once = missed === 1 ? "" : ` It ran once, although ${missed} dates passed.`;
    outcome.textContent = `The job for ${nameOf(late)} ran late.${once}`;
    jump(84);
  });

  for (const input of root.querySelectorAll("input[name=cron]")) {
    input.addEventListener("change", reset);
  }

  build();
  announce();
  new ResizeObserver(() => {
    const resized = new Row(drawing.clientWidth);

    if (resized.sheets !== row.sheets) {
      row = resized;
      dates.keep(row.sheets);
      build();
    }
  }).observe(drawing);
};
