import { cross, dot, mix, normalize, rotate, subtract, turn } from "./vector";
import type { Quaternion, Vector } from "./vector";

/** The camera of the icon: it sees the top and two sides of a cube at the same size. */
export const COS = Math.sqrt(2 / 3);
export const SIN = Math.sqrt(1 / 3);

/** The rotation of the cubes in the icon. */
export const UPRIGHT = turn([0, 1, 0], Math.PI / 4);

const LIGHT = normalize([-0.45, 0.85, 0.35]);

interface Face {
  corners: readonly number[];
  normal: Vector;
  /** A side of a box, which can have the band of a claimed job. */
  side: boolean;
}

export interface Polyhedron {
  corners: readonly Vector[];
  faces: readonly Face[];
}

const polyhedron = (corners: Vector[], faces: number[][], sides: number[] = []): Polyhedron => ({
  corners,
  faces: faces.map((face, index) => {
    const [a, b, c] = face.map((corner) => corners[corner]);

    return {
      corners: face,
      normal: normalize(cross(subtract(b, a), subtract(c, a))),
      side: sides.includes(index),
    };
  }),
});

const box = (width: number, height: number, depth: number): Polyhedron => {
  const [x, y, z] = [width / 2, height / 2, depth / 2];

  return polyhedron(
    [
      [-x, -y, -z],
      [-x, -y, z],
      [-x, y, -z],
      [-x, y, z],
      [x, -y, -z],
      [x, -y, z],
      [x, y, -z],
      [x, y, z],
    ],
    [
      [2, 3, 7, 6],
      [0, 4, 5, 1],
      [6, 7, 5, 4],
      [3, 2, 0, 1],
      [7, 3, 1, 5],
      [2, 6, 4, 0],
    ],
    [2, 3, 4, 5],
  );
};

export const POLYHEDRA = {
  cube: box(1, 1, 1),
  long: box(2.1, 0.8, 0.8),
  pyramid: polyhedron(
    [
      [-0.75, -0.45, -0.75],
      [0.75, -0.45, -0.75],
      [0.75, -0.45, 0.75],
      [-0.75, -0.45, 0.75],
      [0, 0.95, 0],
    ],
    [
      [0, 1, 2, 3],
      [3, 2, 4],
      [2, 1, 4],
      [1, 0, 4],
      [0, 3, 4],
    ],
  ),
};

/** How many faces and sides of a solid the camera can see at most. */
export const VISIBLE = { faces: 4, sides: 2 };

interface Drawing {
  faces: { path: string; tone: "light" | "middle" | "dark" }[];
  bands: string[];
}

const tone = (normal: Vector) => {
  const brightness = dot(normal, LIGHT);

  if (brightness > 0.62) {
    return "light";
  }

  return brightness > 0.05 ? "middle" : "dark";
};

/** The visible faces of a solid as flat SVG paths around its center. */
export const draw = (
  { corners, faces }: Polyhedron,
  rotation: Quaternion,
  size: number,
): Drawing => {
  const flat = ([x, y, z]: Vector) =>
    `${(x * size).toFixed(1)} ${((z * SIN - y * COS) * size).toFixed(1)}`;

  const points = corners.map((corner) => rotate(rotation, corner));
  const drawing: Drawing = { faces: [], bands: [] };

  for (const face of faces) {
    const normal = rotate(rotation, face.normal);

    if (normal[1] * SIN + normal[2] * COS < 0.015) {
      continue;
    }

    const edge = face.corners.map((corner) => points[corner]);
    drawing.faces.push({ path: `M${edge.map(flat).join("L")}Z`, tone: tone(normal) });

    if (face.side) {
      const [a, b, c, d] = edge;

      const at = (from: Vector, to: Vector, share: number) =>
        flat([mix(from[0], to[0], share), mix(from[1], to[1], share), mix(from[2], to[2], share)]);

      drawing.bands.push(
        `M${at(a, d, 0.33)}L${at(b, c, 0.33)}L${at(b, c, 0.67)}L${at(a, d, 0.67)}Z`,
      );
    }
  }

  return drawing;
};

/** A cube that stands still, for pictures that the build draws. */
export const cube = (x: number, y: number, size: number, kind = ""): string => {
  const { faces, bands } = draw(POLYHEDRA.cube, UPRIGHT, size);
  const sides = faces.map(({ path, tone: name }) => `<path class="${name}" d="${path}"/>`);
  const band = bands.map((path) => `<path class="band" d="${path}"/>`);

  return `<g class="solid ${kind}" transform="translate(${x} ${y})">${sides.join("")}${band.join("")}</g>`;
};
