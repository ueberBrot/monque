/** The delays after a failed attempt, in seconds. A job runs up to ten times. */
export const DELAYS = [2, 4, 8, 16, 32, 64, 128, 256, 512];

const STOREY = 94;
const PLINTH = 34;

const storey = (level: number) => ({
  half: (340 - level * 17) / 2,
  floor: -PLINTH - level * STOREY,
});

/** The middle of the window where a job waits for its next attempt. */
export const windowOf = (level: number) => {
  const { half, floor } = storey(level);

  return { x: 47 - half, y: floor - 33 };
};

const roof = (level: number, levels: number) => {
  const { half, floor } = storey(level);
  const last = level === levels - 1;
  const y = floor - STOREY + 24;
  const eave = half + 46;
  const top = last ? 34 : storey(level + 1).half + 6;
  const height = last ? 62 : 24;

  return (
    `<path class="roof" d="M${-top} ${y - height}H${top}Q${top + 14} ${y - 2} ${eave} ${y - 12}L${eave - 8} ${y + 14}Q0 ${y + 4} ${8 - eave} ${y + 14}L${-eave} ${y - 12}Q${-top - 14} ${y - 2} ${-top} ${y - height}Z"/>` +
    `<path class="roof-edge" d="M${8 - eave} ${y + 14}Q0 ${y + 4} ${eave - 8} ${y + 14}L${eave - 16} ${y + 24}Q0 ${y + 13} ${16 - eave} ${y + 24}Z"/>`
  );
};

/** A tower with a floor for each delay. It stands on the point 0, 0. */
export const tower = (delays: readonly number[]): string => {
  const levels = delays.map((delay, level) => {
    const { half, floor } = storey(level);
    const wall = floor - STOREY + 24;

    return (
      `<g class="floor"><rect class="wall" x="${-half}" y="${wall}" width="${2 * half}" height="${floor - wall}"/>` +
      `<rect class="window" x="${20 - half}" y="${floor - 60}" width="54" height="54"/>` +
      `<text x="${half - 18}" y="${floor - 13}" text-anchor="end">${delay} s</text></g>`
    );
  });

  // Each roof covers the wall above it, so the highest one comes first.
  const roofs = delays.map((_, level) => roof(level, delays.length)).toReversed();
  const peak = -PLINTH - delays.length * STOREY + 24 - 62;

  return (
    `<g class="tower"><rect class="roof" x="-215" y="${-PLINTH}" width="430" height="${PLINTH}"/>${levels.join("")}${roofs.join("")}` +
    `<path class="roof-edge" d="M-9 ${peak}V${peak - 84}H9V${peak}Z"/><circle class="roof-edge" cx="0" cy="${peak - 92}" r="17"/></g>`
  );
};

/** A bell that hangs from the point `x`, `y`. */
export const bell = (x: number, y: number): string =>
  `<path class="rope" d="M${x} ${y}V${y + 52}"/>` +
  `<g class="bell" style="transform-origin:${x}px ${y + 4}px"><path d="M${x - 30} ${y + 52}H${x + 30}C${x + 42} ${y + 52} ${x + 44} ${y + 110} ${x + 56} ${y + 144}H${x - 56}C${x - 44} ${y + 110} ${x - 42} ${y + 52} ${x - 30} ${y + 52}Z"/>` +
  `<path class="rim" d="M${x - 60} ${y + 144}H${x + 60}V${y + 162}H${x - 60}Z"/></g>`;
