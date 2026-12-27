import { bell } from "../../art/buildings";
import { monk } from "../../art/monk";

export const HEIGHT = 412;
export const RAIL = 322;

/** The size of the cube. */
export const JOB = 44;

const GAP = 180;

/** A row of bells. Wide rows have a monk at the start. */
export class Row {
  readonly bells: number;
  readonly width: number;
  readonly start: number;
  readonly #left: number;

  constructor(available: number) {
    const wide = available > 640;
    this.bells = 3;

    if (wide) {
      this.bells = available > 1080 ? 6 : 4;
    }

    this.#left = wide ? 262 : 0;
    this.start = wide ? 240 : 26;
    this.width = this.#left + this.bells * GAP;
  }

  x(index: number): number {
    return this.#left + GAP / 2 + index * GAP;
  }

  markup(): string {
    const bells = Array.from({ length: this.bells }, (_, index) => {
      const x = this.x(index);

      return `${bell(x, 40)}<text class="date" x="${x}" y="374"></text><text class="mark" x="${x}" y="400"></text>`;
    });

    return (
      `<rect class="beam" x="4" y="6" width="${this.width - 8}" height="34"/><rect class="rail" x="4" y="${RAIL}" width="${this.width - 8}" height="20"/>` +
      `${bells.join("")}${this.#left > 0 ? monk("c", 104, RAIL, 0.1) : ""}`
    );
  }
}
