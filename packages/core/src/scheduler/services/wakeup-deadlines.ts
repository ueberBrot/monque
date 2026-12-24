const MAX_DEADLINES = 1024;
const MAX_NAMES = 1024;

interface WakeupDeadline {
  readonly time: number;
  /** Null if this deadline needs a poll for all names. */
  names: Set<string> | null;
}

/**
 * When future jobs become due, and under which names. The size is limited: beyond it, a deadline
 * loses its names or the latest deadline is dropped, and a full poll finds those jobs.
 */
export class WakeupDeadlines {
  private readonly deadlines: WakeupDeadline[] = [];
  private nameCount = 0;
  get next(): number | undefined {
    return this.deadlines[0]?.time;
  }
  add(time: number, name: string | undefined): void {
    const deadline = this.deadlineAt(time);

    if (!deadline?.names || (name !== undefined && deadline.names.has(name))) {
      return;
    }

    if (name === undefined || name === "" || this.nameCount === MAX_NAMES) {
      this.nameCount -= deadline.names.size;
      deadline.names = null;
    } else {
      deadline.names.add(name);
      this.nameCount += 1;
    }
  }
  /** Remove the due deadlines. Returns their names, or undefined if one needs a full poll. */
  takeDue(now: number): ReadonlySet<string> | undefined {
    const firstLater = this.deadlines.findIndex(({ time }) => time > now);

    const due = this.deadlines.splice(0, firstLater === -1 ? this.deadlines.length : firstLater);

    const names = due.flatMap((deadline) => [...(deadline.names ?? [])]);
    this.nameCount -= names.length;

    return due.every((deadline) => deadline.names) ? new Set(names) : undefined;
  }
  /** Find or insert a deadline. Returns undefined if it is later than all the kept ones. */
  private deadlineAt(time: number): WakeupDeadline | undefined {
    const later = this.deadlines.findIndex((deadline) => deadline.time >= time);
    const index = later === -1 ? this.deadlines.length : later;
    const existing = this.deadlines[index];

    if (existing?.time === time) {
      return existing;
    }

    if (index === MAX_DEADLINES) {
      return undefined;
    }

    const deadline: WakeupDeadline = { time, names: new Set() };
    this.deadlines.splice(index, 0, deadline);

    if (this.deadlines.length > MAX_DEADLINES) {
      this.nameCount -= this.deadlines.pop()?.names?.size ?? 0;
    }

    return deadline;
  }
}
