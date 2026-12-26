import type { PackUserConfig } from "vite-plus/pack";

export const dependencyBuilds: { task: string; from: ("dependencies" | "devDependencies")[] }[] = [
  { task: "build", from: ["dependencies", "devDependencies"] },
];

const typeCheck = ["type-check"];

export const packageTasks = (unitTest = "vp test run") => ({
  build: {
    command: "vp pack",
    dependsOn: dependencyBuilds,
    cache: { env: ["NODE_ENV"], output: ["dist/**"] },
  },
  clean: { command: "rimraf dist", cache: false },
  "type-check": {
    command: "effect-tsgo vp lint",
    dependsOn: dependencyBuilds,
    cache: { output: [] },
  },
  test: { command: "vp test run", dependsOn: typeCheck, cache: false },
  "test:unit:incremental": {
    command: `${unitTest} --since-last-run`,
    dependsOn: typeCheck,
    cache: false,
  },
  "test:unit": {
    command: unitTest,
    dependsOn: typeCheck,
    cache: { env: ["PROPERTY_SEED", "CI", "TZ"], output: [] },
  },
});

export const effectLint = {
  command: "effect-tsgo tsrs --noEmit --project tsconfig.json",
  dependsOn: ["build"],
  cache: false,
};

export const integrationTest = {
  command: "vp test run tests/integration",
  dependsOn: typeCheck,
  cache: false,
};

export const packagePack = {
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: { generator: "tsrs" },
  sourcemap: true,
  target: "node22",
  publint: true,
  attw: {
    // Validate both ESM and CommonJS consumers.
    profile: "strict",
    level: "error",
  },
} satisfies PackUserConfig;
