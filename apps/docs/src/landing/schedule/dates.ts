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
  /** The date that the job waits for or ran for last. */
  #current: Passed | null = null;

  constructor(cron: string, from: Date) {
    this.#cron = cron;
    this.#last = from;
  }

  /** The number of the sheet where the job is, or -1 if no sheet shows its date. */
  get place(): number {
    return this.#current ? this.passed.indexOf(this.#current) : -1;
  }

  next(count: number): Date[] {
    return nextDates(this.#cron, this.#last, count);
  }

  pass(runs: boolean): Date {
    const [date] = this.next(1);
    const passed: Passed = { date, state: runs ? "ran" : "missed" };
    this.#last = date;
    this.passed.push(passed);

    if (runs || this.missed === 0) {
      this.#current = passed;
    }

    this.missed = runs ? 0 : this.missed + 1;

    return date;
  }

  /** The application runs again, so the job runs once, for the first date that it missed. */
  catchUp(): Date | null {
    const { missed } = this;
    const current = this.#current;
    this.missed = 0;

    if (missed === 0 || !current) {
      return null;
    }

    current.state = "ran late";

    return current.date;
  }

  /** Keeps the newest dates if there are fewer sheets than before. */
  keep(sheets: number): void {
    this.passed = this.passed.slice(-sheets);
  }

  /** All sheets show new dates. The first missed date stays, because the job runs late for it. */
  turn(): void {
    this.passed = this.missed > 0 && this.#current ? [this.#current] : [];
  }
}
