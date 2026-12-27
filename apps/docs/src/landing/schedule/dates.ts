import { nextDates } from "./cron";

interface Passed {
  readonly date: Date;
  state: "missed" | "ran late" | "ran";
}

/** The dates of one schedule, and what happened at each of them. A sheet of the calendar shows one date. */
export class Dates {
  /** The dates that passed. They are on the first sheets. */
  passed: Passed[] = [];
  /** How many dates passed since the application stopped. */
  missed = 0;
  readonly #cron: string;
  #last: Date;

  constructor(cron: string, from: Date) {
    this.#cron = cron;
    this.#last = from;
  }

  next(count: number): Date[] {
    return nextDates(this.#cron, this.#last, count);
  }

  pass(runs: boolean): Date {
    const [date] = this.next(1);
    this.#last = date;
    this.passed.push({ date, state: runs ? "ran" : "missed" });
    this.missed = runs ? 0 : this.missed + 1;

    return date;
  }

  /** The application runs again, so the job runs once for all missed dates. */
  catchUp(): number {
    const { missed } = this;
    const last = this.passed.at(-1);

    if (missed > 0 && last) {
      last.state = "ran late";
    }

    this.missed = 0;

    return missed;
  }

  /** Keeps the newest dates if there are fewer sheets than before. */
  keep(sheets: number): void {
    this.passed = this.passed.slice(-sheets);
  }

  /** All sheets show new dates. */
  turn(): void {
    this.passed = [];
  }
}
