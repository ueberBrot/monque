import { DELAYS, windowOf } from "../../art/buildings";
import { find } from "../../art/find";
import { calm, Loop } from "../../art/loop";
import { CUBE, PLACES } from "../../art/monk";
import { heightOf, Solid } from "../../art/solid";
import type { Vector } from "../../art/vector";
import { GROUND, MONK, TOWER } from "./place";

const HANDS: Vector = [MONK.x, heightOf(MONK.y + PLACES[0][1] * MONK.scale), 0];

export const retry = (root: HTMLElement): void => {
  const layer = find(root, "[data-layer=solids]", SVGGElement);
  const shadows = find(root, "[data-layer=shadows]", SVGGElement);
  const monk = find(root, ".monk", SVGGElement);
  const title = find(root, ".outcome b", HTMLElement);
  const detail = find(root, ".outcome span", HTMLElement);
  const fail = find(root, "[data-fail]", HTMLButtonElement);
  const succeed = find(root, "[data-succeed]", HTMLButtonElement);
  const again = find(root, "[data-again]", HTMLButtonElement);
  const floors = [...root.querySelectorAll(".floor")];
  const ground = heightOf(GROUND);
  let failures = 0;
  let nextAttempt: number | undefined;
  let waits = false;

  const create = () => {
    const created = new Solid(layer, { size: CUBE * MONK.scale * 0.78, shadows });
    created.mark("claimed");
    created.hold(() => HANDS);

    return created;
  };

  layer.replaceChildren();
  let solid = create();

  const loop = new Loop(root, {
    step(seconds, time) {
      solid.step(seconds, time, {
        gravity: 2200,
        floor: (falling) => ground + falling.lift,
        contain(falling) {
          falling.confine(0, 40, 330);
          falling.confine(2, 0, 0);
        },
      });
    },
    draw() {
      const down = solid.motion.kind === "falling" || solid.motion.kind === "resting";
      solid.draw(down ? ground + solid.lift : undefined);
    },
    moves: () => solid.moves,
  });

  const say = (heading: string, text: string) => {
    title.textContent = heading;
    detail.textContent = text;
  };

  const light = (level: number) => {
    for (const [index, floor] of floors.entries()) {
      floor.classList.toggle("lit", index === level);
    }
  };

  const showButtons = (stopped: boolean) => {
    const focused = root.contains(document.activeElement);
    fail.hidden = stopped;
    succeed.hidden = stopped;
    again.hidden = !stopped;

    if (focused) {
      (stopped ? again : fail).focus({ preventScroll: true });
    }
  };

  const ready = () => {
    say(`Attempt ${failures + 1} runs`, "Decide how it ends.");
  };

  const comeBack = () => {
    waits = false;
    light(-1);
    solid.still = false;
    solid.fly(() => HANDS, {
      duration: 0.8,
      arc: 70,
      land() {
        solid.mark("claimed");
        monk.classList.remove("alert");
        ready();
      },
    });
    loop.start(2);
  };

  const wait = () => {
    const level = failures - 1;
    const { x, y } = windowOf(level);
    const place: Vector = [TOWER + x, heightOf(GROUND + y), 0];
    solid.mark("claimed", false);
    solid.still = true;
    solid.fly(() => place, {
      duration: 0.7 + level * 0.05,
      arc: 60,
      land() {
        light(level);
      },
    });
    say(
      `It waits ${DELAYS[level]} seconds`,
      `${failures} ${failures === 1 ? "failure" : "failures"} so far. Then attempt ${failures + 1} runs.`,
    );

    // With reduced motion, the reader starts the next attempt.
    if (calm()) {
      waits = true;
      again.textContent = `Start attempt ${failures + 1}`;
      showButtons(true);
    } else {
      nextAttempt = window.setTimeout(comeBack, 1500 + level * 130);
    }
  };

  const giveUp = () => {
    solid.mark("claimed", false);
    solid.mark("failed");
    solid.fly(() => HANDS, {
      duration: 0.45,
      arc: 30,
      turns: 0,
      land() {
        solid.fall(260);
      },
    });
    monk.classList.remove("alert");
    say(
      "The job failed",
      "Attempt 10 was the last one. The job keeps its error, and you can retry it after you fix the cause.",
    );
    again.textContent = "Retry the failed job";
    showButtons(true);
  };

  fail.addEventListener("click", () => {
    clearTimeout(nextAttempt);
    failures += 1;
    light(-1);
    monk.classList.add("alert");

    if (failures > DELAYS.length) {
      giveUp();
    } else {
      wait();
    }

    loop.start(4);
  });

  succeed.addEventListener("click", () => {
    clearTimeout(nextAttempt);
    light(-1);
    monk.classList.remove("alert");
    solid.mark("claimed", false);
    solid.mark("done");
    solid.still = false;
    solid.fly(() => HANDS, { duration: 0.5, arc: 20, turns: 0 });
    say(
      "The job is completed",
      failures === 0 ? "It worked at the first attempt." : `It took ${failures + 1} attempts.`,
    );
    again.textContent = "Run another job";
    showButtons(true);
    loop.start(2);
  });

  again.addEventListener("click", () => {
    showButtons(false);

    if (waits) {
      comeBack();

      return;
    }

    solid.remove();
    solid = create();
    failures = 0;
    ready();
    loop.start(1);
  });
};
