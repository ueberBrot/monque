import type { Processes } from "./processes";

export const countOf = (jobs: number): string => `${jobs} ${jobs === 1 ? "job" : "jobs"}`;

export const clock = (minutes: number): string =>
  `${Math.floor(minutes)}:${String(Math.floor((minutes % 1) * 60)).padStart(2, "0")}`;

/** The sentence below the buttons. `note` is the text for the time when nothing happens. */
export const newsOf = (processes: Processes, note: string): string => {
  const { alive, latest, lost, settled, taken, waiting } = processes;

  if (alive.length === 0) {
    return "No process runs. The jobs wait in MongoDB until you start one.";
  }

  const next = lost.findLast(({ owner }) => owner === latest) ?? lost.at(0);

  if (next) {
    const { lease, owner } = next;
    const time = clock(lease ?? 0);

    if (owner?.up === true) {
      return `Process ${owner.letter} runs again with a new ID. Its old lease ends in ${time}.`;
    }

    const count = lost.filter((job) => job.lease === lease).length;

    return `Process ${owner?.letter} crashed. Its lease ends in ${time}. Then other processes can take its ${countOf(count)}.`;
  }

  const takes = [...taken].map(([{ letter }, count], index) =>
    index === 0 ? `Process ${letter} took ${countOf(count)}` : `${letter} took ${count}`,
  );

  const parts = takes.length === 0 ? [] : [`${takes.join(", ")}.`];

  if (waiting.length > 0) {
    const verb = waiting.length === 1 ? "waits" : "wait";
    parts.push(
      `${countOf(waiting.length)} ${verb} ${settled ? "for a free place" : "in MongoDB"}.`,
    );
  }

  return parts.length === 0 ? note : ["The lease ended.", ...parts].join(" ");
};
