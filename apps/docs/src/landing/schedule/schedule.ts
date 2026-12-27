import { find } from "../../art/find";
import { calm, Loop } from "../../art/loop";
import { heightOf, Solid } from "../../art/solid";
import type { Vector } from "../../art/vector";
import { nextDates } from "./cron";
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

  let row = new Row(drawing.clientWidth);
  let dates: Date[] = [];
  /** The number of the last bell, or -1 before the first date. */
  let current = -1;
  let runs = true;
  let missed = 0;
  /** What happens when the cube is at the bell. */
  let arrival: { timer: number; land: () => void } | null = null;

  const cron = () => find(root, "input[name=cron]:checked", HTMLInputElement).value;

  const setMonk = (state: string, on: boolean) => {
    layer.querySelector(".monk")?.classList.toggle(state, on);
  };

  const mark = (index: number, text = "") => {
    const label = [...layer.querySelectorAll(".mark")][index];
    label.textContent = `${TIME.format(dates[index])} ${text}`.trim();
  };

  const bellAt = (index: number) => [...layer.querySelectorAll(".bell")][index];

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

  /** Shows the next dates after `from`. */
  const fill = (from: Date) => {
    arrive(false);
    dates = nextDates(cron(), from, row.bells);
    current = -1;

    for (const [index, label] of layer.querySelectorAll(".date").entries()) {
      label.textContent = DAY.format(dates[index]).replace(",", "");
      mark(index);
      bellAt(index).classList.remove("missed");
    }
  };

  const reset = () => {
    const place: Vector = [row.start, height, 0];
    missed = 0;
    fill(new Date());
    solid.hold(() => place);
    solid.draw();
    outcome.textContent = `The next date is ${nameOf(dates[0])}.`;
  };

  const build = () => {
    row = new Row(drawing.clientWidth);
    drawing.setAttribute("viewBox", `0 0 ${row.width} ${HEIGHT}`);
    layer.innerHTML = row.markup();
    setMonk("off", !runs);
    reset();
  };

  const ring = (index: number) => {
    setMonk("alert", true);
    setTimeout(() => {
      setMonk("alert", false);
    }, 900);

    if (!calm()) {
      const bell = bellAt(index);

      for (const animation of bell.getAnimations()) {
        animation.cancel();
      }

      bell.animate(SWING, 1500);
    }
  };

  const jump = (index: number, arc: number, land: () => void) => {
    const place: Vector = [row.x(index), height, 0];
    solid.fly(() => place, { arc, duration: 0.75 });
    arrive(true);
    arrival = {
      land,
      timer: window.setTimeout(
        () => {
          arrive(true);
        },
        calm() ? 0 : 390,
      ),
    };
    loop.start(2);
  };

  next.addEventListener("click", () => {
    if (current === row.bells - 1) {
      fill(dates[current]);
    }

    current += 1;
    const index = current;
    const date = dates[index];

    if (runs) {
      const [following] = nextDates(cron(), date, 1);
      mark(index, "ran");
      outcome.textContent = `The job ran on ${nameOf(date)}. Its next date is ${nameOf(following)}.`;
      jump(index, 84, () => {
        ring(index);
      });
    } else {
      missed += 1;
      mark(index, "missed");
      outcome.textContent = `${nameOf(date)} passed. The application did not run, so nothing happened.`;
      jump(index, 40, () => {
        bellAt(index).classList.add("missed");
      });
    }
  });

  power.addEventListener("click", () => {
    runs = !runs;
    setMonk("off", !runs);
    power.textContent = runs ? "Stop the application" : "Start the application";

    if (!runs) {
      missed = 0;
      outcome.textContent = "The application is stopped. Go on to the next dates.";
    } else if (missed > 0) {
      const index = current;
      const passed = missed === 1 ? "one date" : `${missed} dates`;
      outcome.textContent = `The job ran once, although ${passed} passed.`;
      mark(index, "ran late");
      jump(index, 84, () => {
        bellAt(index).classList.remove("missed");
        ring(index);
      });
    } else {
      outcome.textContent = "The application runs again. No date passed in the meantime.";
    }
  });

  for (const input of root.querySelectorAll("input[name=cron]")) {
    input.addEventListener("change", reset);
  }

  build();
  new ResizeObserver(() => {
    if (new Row(drawing.clientWidth).bells !== row.bells) {
      build();
    }
  }).observe(drawing);
};
