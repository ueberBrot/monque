import { monk } from "../../art/monk";
import { sheet } from "../../art/sheet";

export const HEIGHT = 384;
export const RAIL = 322;

/** The size of the cube. */
export const JOB = 44;

/** The middle of the cube when it stands on the rail. */
export const REST = RAIL - JOB * 0.82;

const GAP = 180;

/** A row of calendar sheets. Wide rows have a monk at the start. */
export class Row {
  readonly sheets: number;
  readonly width: number;
  readonly start: number;
  readonly #left: number;

  constructor(available: number) {
    const wide = available > 640;
    this.sheets = 3;

    if (wide) {
      this.sheets = available > 1080 ? 6 : 4;
    }

    this.#left = wide ? 262 : 0;
    this.start = wide ? 240 : 32;
    this.width = this.#left + this.sheets * GAP;
  }

  x(index: number): number {
    return this.#left + GAP / 2 + index * GAP;
  }

  markup(): string {
    const sheets = Array.from({ length: this.sheets }, (_, index) => {
      const x = this.x(index);

      return `${sheet(x, 40)}<text class="mark" x="${x}" y="374"></text>`;
    });

    return (
      `<path class="rail" d="M0 40H${this.width}M0 ${RAIL}H${this.width}"/>` +
      `${sheets.join("")}${this.#left > 0 ? monk("c", 104, RAIL, 0.1) : ""}`
    );
  }
}
