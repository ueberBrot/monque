/** The values of one field of a cron expression, for example `1-5` or `*`/6. */
const valuesOf = (field: string, low: number, high: number): Set<number> => {
  const [range, step = "1"] = field.split("/");
  const [first, last] = range === "*" ? [low, high] : range.split("-").map(Number);
  const values = new Set<number>();

  for (let value = first; value <= (last ?? first); value += Number(step)) {
    values.add(value);
  }

  return values;
};

/** The next dates of an expression that uses only the minute, the hour and the weekday. */
export const nextDates = (cron: string, after: Date, count: number): Date[] => {
  const fields = cron.split(" ");
  const minutes = valuesOf(fields[0], 0, 59);
  const hours = valuesOf(fields[1], 0, 23);
  const weekdays = valuesOf(fields[4], 0, 6);
  const dates: Date[] = [];
  const day = new Date(after.getFullYear(), after.getMonth(), after.getDate());

  while (dates.length < count) {
    if (weekdays.has(day.getDay())) {
      for (const hour of hours) {
        for (const minute of minutes) {
          const date = new Date(day);
          date.setHours(hour, minute);

          if (date > after) {
            dates.push(date);
          }
        }
      }
    }

    day.setDate(day.getDate() + 1);
  }

  return dates.slice(0, count);
};
