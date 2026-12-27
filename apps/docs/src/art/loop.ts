const calmQuery = matchMedia("(prefers-reduced-motion: reduce)");

/** True if the reader wants less motion. */
export const calm = (): boolean => calmQuery.matches;

interface Scene {
  step: (seconds: number, time: number) => void;
  draw: () => void;
  /** The loop stops when the scene has nothing to move. */
  moves: () => boolean;
}

/**
 * Runs a scene while it is on the screen and something in it moves. With reduced motion, it calculates the
 * end of the scene and draws it once.
 */
export class Loop {
  readonly #scene: Scene;
  #time = 0;
  #last = 0;
  #frame: number | undefined;
  #visible = false;
  #paused = false;
  readonly #observer: IntersectionObserver;
  /** Long enough for every scene to end, if the reader turns motion off in the middle of it. */
  readonly #change = () => {
    this.start(9);
  };

  constructor(node: Element, scene: Scene) {
    this.#scene = scene;
    this.#observer = new IntersectionObserver(
      ([entry]) => {
        this.#visible = entry.isIntersecting;
        node.classList.toggle("off-screen", !entry.isIntersecting);
        this.start();
      },
      { rootMargin: "80px" },
    );
    this.#observer.observe(node);
    calmQuery.addEventListener("change", this.#change);
  }

  /** Starts the scene again after a change. With reduced motion, `seconds` is the time until the end. */
  start(seconds = 0): void {
    if (calm()) {
      for (let passed = 0; passed < seconds; passed += 1 / 60) {
        this.#time += 1 / 60;
        this.#scene.step(1 / 60, this.#time);
      }

      this.#scene.draw();
    } else if (this.#frame === undefined) {
      if (this.#runs) {
        this.#last = performance.now();
        this.#frame = requestAnimationFrame(this.#run);
      } else {
        this.#scene.draw();
      }
    }
  }

  get #runs(): boolean {
    return this.#visible && !this.#paused && !calm();
  }

  get paused(): boolean {
    return this.#paused;
  }

  set paused(paused: boolean) {
    this.#paused = paused;
    this.start();
  }

  /** Ends the scene for good. */
  stop(): void {
    this.#observer.disconnect();
    calmQuery.removeEventListener("change", this.#change);
    this.#visible = false;

    if (this.#frame !== undefined) {
      cancelAnimationFrame(this.#frame);
    }
  }

  readonly #run = (now: number) => {
    const seconds = Math.min(0.034, (now - this.#last) / 1000);
    this.#last = now;
    this.#time += seconds;
    this.#scene.step(seconds, this.#time);
    this.#scene.draw();
    this.#frame = this.#runs && this.#scene.moves() ? requestAnimationFrame(this.#run) : undefined;
  };
}
