import type { Processes } from "./processes";

export const countOf = (jobs: number): string => `${jobs} ${jobs === 1 ? "job" : "jobs"}`;

export const clock = (minutes: number): string =>
  `${Math.floor(minutes)}:${String(Math.floor((minutes % 1) * 60)).padStart(2, "0")}`;

/** The sentence below the buttons. `note` is the text for the time when nothing happens. */
export const newsOf = (processes: Processes, note: string): string => {
  const { alive, lost, settled, taken, waiting } = processes;

  if (alive.length === 0) {
    return "No process runs. The jobs wait in MongoDB until you start one.";
  }

  if (lost.length > 0) {
    const [{ lease, owner }] = lost;
    const count = lost.filter((job) => job.lease === lease).length;

    return `Process ${owner?.letter} crashed. Its lease ends in ${clock(lease ?? 0)}. Then another process takes its ${countOf(count)}.`;
  }

  const parts = [...taken].map(
    ([{ letter }, count]) => `Process ${letter} took ${countOf(count)}.`,
  );

  if (waiting.length > 0) {
    const verb = waiting.length === 1 ? "waits" : "wait";
    parts.push(
      `${countOf(waiting.length)} ${verb} ${settled ? "for a free place" : "in MongoDB"}.`,
    );
  }

  return parts.length === 0 ? note : ["The lease ended.", ...parts].join(" ");
};
