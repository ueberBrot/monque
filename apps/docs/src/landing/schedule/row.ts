import { monk } from "../../art/monk";
import { sheet } from "../../art/sheet";

export const HEIGHT = 384;
export const RAIL = 322;

/** The size of the cube. */
export const JOB = 44;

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
    this.start = wide ? 240 : 26;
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
      `<rect class="beam" x="4" y="6" width="${this.width - 8}" height="34"/><rect class="rail" x="4" y="${RAIL}" width="${this.width - 8}" height="20"/>` +
      `${sheets.join("")}${this.#left > 0 ? monk("c", 104, RAIL, 0.1) : ""}`
    );
  }
}
