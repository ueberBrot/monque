export type Vector = readonly [x: number, y: number, z: number];

export type Quaternion = readonly [x: number, y: number, z: number, w: number];

export const ORIGIN: Vector = [0, 0, 0];

export const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

export const mix = (from: number, to: number, share: number): number => from + (to - from) * share;

export const add = (a: Vector, b: Vector, scale = 1): Vector => [
  a[0] + b[0] * scale,
  a[1] + b[1] * scale,
  a[2] + b[2] * scale,
];

export const subtract = (a: Vector, b: Vector): Vector => add(a, b, -1);

export const multiply = (a: Vector, scale: number): Vector => [
  a[0] * scale,
  a[1] * scale,
  a[2] * scale,
];

export const between = (a: Vector, b: Vector, share: number): Vector => [
  mix(a[0], b[0], share),
  mix(a[1], b[1], share),
  mix(a[2], b[2], share),
];

export const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export const length = (a: Vector): number => Math.hypot(...a);

export const normalize = (a: Vector): Vector => multiply(a, 1 / length(a));

export const turn = (axis: Vector, angle: number): Quaternion => {
  const s = Math.sin(angle / 2);

  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};

const unit = ([x, y, z, w]: Quaternion): Quaternion => {
  const n = Math.hypot(x, y, z, w);

  return [x / n, y / n, z / n, w / n];
};

/** The rotation `b`, followed by the rotation `a`. */
export const combine = (a: Quaternion, b: Quaternion): Quaternion => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

export const blend = (a: Quaternion, b: Quaternion, share: number): Quaternion => {
  const sign = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;

  return unit([
    mix(a[0], b[0] * sign, share),
    mix(a[1], b[1] * sign, share),
    mix(a[2], b[2] * sign, share),
    mix(a[3], b[3] * sign, share),
  ]);
};

/** The rotation after `seconds` of the angular velocity `spin`. */
export const rotateBy = (q: Quaternion, spin: Vector, seconds: number): Quaternion => {
  const change = combine([...spin, 0], q);
  const half = seconds / 2;

  return unit([
    q[0] + change[0] * half,
    q[1] + change[1] * half,
    q[2] + change[2] * half,
    q[3] + change[3] * half,
  ]);
};

export const rotate = (q: Quaternion, v: Vector): Vector => {
  const axis: Vector = [q[0], q[1], q[2]];
  const t = multiply(cross(axis, v), 2);

  return add(add(v, t, q[3]), cross(axis, t));
};
