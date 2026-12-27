import { find } from "../../art/find";
import { calm, Loop } from "../../art/loop";
import { heightOf, Solid } from "../../art/solid";
import type { Vector } from "../../art/vector";
import { Dates } from "./dates";
import { HEIGHT, JOB, RAIL, Row } from "./row";

const DAY = new Intl.DateTimeFormat("en", { weekday: "short", day: "numeric", month: "short" });

const TIME = new Intl.DateTimeFormat("en", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const nameOf = (date: Date) => `${DAY.format(date)}, ${TIME.format(date)}`;

const SWING = [0, 13, -10, 7, -4.5, 2, 0].map((angle) => ({
  transform: `rotate(${angle}deg)`,
  easing: "ease-in-out",
}));

const WORLD = { gravity: 0, floor: () => 0 };

export const schedule = (root: HTMLElement): void => {
  const drawing = find(root, ".drawing", SVGSVGElement);
  const layer = find(root, "[data-layer=row]", SVGGElement);
  const jobLayer = find(root, "[data-layer=job]", SVGGElement);
  const outcome = find(root, ".outcome", HTMLElement);
  const next = find(root, "[data-next]", HTMLButtonElement);
  const power = find(root, "[data-power]", HTMLButtonElement);
  const height = heightOf(RAIL - 26);
  jobLayer.replaceChildren();
  const solid = new Solid(jobLayer, { size: JOB });
  solid.still = true;

  const cron = () => find(root, "input[name=cron]:checked", HTMLInputElement).value;

  let row = new Row(drawing.clientWidth);
  let dates = new Dates(cron(), new Date());
  let runs = true;
  /** What happens when the cube is at the bell. */
  let arrival: { timer: number; land: () => void } | null = null;

  const setMonk = (state: string, on: boolean) => {
    layer.querySelector(".monk")?.classList.toggle(state, on);
  };

  const bells = () => [...layer.querySelectorAll(".bell")];

  /** Writes the dates below the bells. */
  const write = () => {
    const marks = [...layer.querySelectorAll(".mark")];
    const shown = [...dates.passed, ...dates.next(row.bells - dates.passed.length)];

    for (const [index, label] of layer.querySelectorAll(".date").entries()) {
      const entry = shown[index];
      const date = entry instanceof Date ? entry : entry.date;
      const state = entry instanceof Date ? "" : ` ${entry.state}`;
      label.textContent = DAY.format(date).replace(",", "");
      marks[index].textContent = `${TIME.format(date)}${state}`;
    }
  };

  const showMissed = () => {
    for (const [index, bell] of bells().entries()) {
      bell.classList.toggle("missed", dates.passed.at(index)?.state === "missed");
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

  /** The place of the cube: the bell of the last date, or the start of the rail. */
  const place = (): Vector => {
    const index = dates.passed.length - 1;

    return [index < 0 ? row.start : row.x(index), height, 0];
  };

  const show = () => {
    const at = place();
    arrive(false);
    write();
    showMissed();
    solid.hold(() => at);
    solid.draw();
  };

  const reset = () => {
    dates = new Dates(cron(), new Date());
    show();
    outcome.textContent = `The next date is ${nameOf(dates.next(1)[0])}.`;
  };

  /** Draws as many bells as fit. The dates that passed stay the same. */
  const build = () => {
    row = new Row(drawing.clientWidth);
    drawing.setAttribute("viewBox", `0 0 ${row.width} ${HEIGHT}`);
    layer.innerHTML = row.markup();
    setMonk("off", !runs);
    dates.keep(row.bells);
    show();
  };

  const ring = (index: number) => {
    setMonk("alert", true);
    setTimeout(() => {
      setMonk("alert", false);
    }, 900);

    if (!calm()) {
      const bell = bells()[index];

      for (const animation of bell.getAnimations()) {
        animation.cancel();
      }

      bell.animate(SWING, 1500);
    }
  };

  /** Moves the cube to the bell of the last date. */
  const jump = (arc: number) => {
    const at = place();
    const index = dates.passed.length - 1;
    const rings = runs;
    arrive(true);
    solid.fly(() => at, { arc, duration: 0.75 });
    arrival = {
      land() {
        showMissed();

        if (rings) {
          ring(index);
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
    if (dates.passed.length === row.bells) {
      arrive(false);
      dates.turn();
      showMissed();
    }

    const name = nameOf(dates.pass(runs));

    if (runs) {
      outcome.textContent = `The job ran on ${name}. Its next date is ${nameOf(dates.next(1)[0])}.`;
      jump(84);
    } else {
      outcome.textContent = `${name} passed. The application did not run, so nothing happened.`;
      jump(40);
    }
  });

  power.addEventListener("click", () => {
    runs = !runs;
    setMonk("off", !runs);
    power.textContent = runs ? "Stop the application" : "Start the application";

    if (!runs) {
      outcome.textContent = "The application is stopped. Go on to the next dates.";

      return;
    }

    const missed = dates.catchUp();

    if (missed === 0) {
      outcome.textContent = "The application runs again. No date passed in the meantime.";

      return;
    }

    const passed = missed === 1 ? "one date" : `${missed} dates`;
    outcome.textContent = `The job ran once, although ${passed} passed.`;
    jump(84);
  });

  for (const input of root.querySelectorAll("input[name=cron]")) {
    input.addEventListener("change", reset);
  }

  build();
  reset();
  new ResizeObserver(() => {
    if (new Row(drawing.clientWidth).bells !== row.bells) {
      build();
    }
  }).observe(drawing);
};
