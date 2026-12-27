export const SHEET = { width: 136, height: 186 };

interface Day {
  weekday: string;
  day: string;
  time: string;
}

const HOOK = 30;

/** A sheet of a calendar that hangs from the point `x`, `y`. The script of the page writes the date if it is missing. */
export const sheet = (x: number, y: number, date?: Day): string => {
  const { width, height } = SHEET;
  const left = x - width / 2;
  const top = y + HOOK;

  return (
    `<g class="sheet"><path class="hook" d="M${x - 36} ${y}V${top}M${x + 36} ${y}V${top}"/>` +
    `<rect class="paper" x="${left}" y="${top}" width="${width}" height="${height}" rx="8"/>` +
    `<path class="head" d="M${left} ${top + 46}V${top + 8}a8 8 0 0 1 8 -8H${left + width - 8}a8 8 0 0 1 8 8V${top + 46}Z"/>` +
    `<text class="weekday" x="${x}" y="${top + 31}">${date?.weekday ?? ""}</text>` +
    `<text class="day" x="${x}" y="${top + 118}">${date?.day ?? ""}</text>` +
    `<text class="time" x="${x}" y="${top + 164}">${date?.time ?? ""}</text>` +
    `<path class="check" pathLength="1" d="M${x + 38} ${top + 180}l18 18l34 -42"/></g>`
  );
};
