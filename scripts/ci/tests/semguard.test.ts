import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

const service = "packages/core/src/scheduler/services";
const src = "packages/core/src";
const systemClock = `${src}/scheduler/system-clock.ts`;
const ownership = `${service}/job-ownership.ts`;
const namespace = 'import * as Task from "effect/Effect";';

const routes = "packages/dashboard/src/routes";
const unit = "packages/core/tests/unit";
const management = "packages/management/src";
const schemas = `${management}/schemas`;
const dashboard = "packages/dashboard/src";

const cases = [
  ["packages/dashboard/src/forms", 'import "@monque/management-effect"', "browser-contract"],
  ["packages/dashboard/src/forms", 'import "@monque/effect"', "browser-contract"],
  [
    "packages/dashboard/src/features/jobs",
    'import "@monque/management-express"',
    "browser-contract",
  ],
  ["packages/dashboard/src", 'import "@monque/management"', "browser-contract"],
  ["packages/dashboard/src", 'import "@monque/management/contract"', null],
  [service, 'import "../../opentelemetry.js"', "optional-telemetry"],
  [service, 'import "./opentelemetry.js"', null],
  [src, 'import "@monque/dashboard";', "core-dependencies"],
  [src, 'import "@tsed/di";', "core-dependencies"],
  [src, 'import "express";', "core-dependencies"],
  [src, 'import "mongodb";', null],
  ["packages/dashboard-express/src", 'import "express";', null],
  [src, 'import "@opentelemetry/api";', "optional-telemetry"],
  [service, 'import "@effect/opentelemetry/OtelTracer";', "optional-telemetry"],
  [src, 'import "@/opentelemetry";', "optional-telemetry"],
  [src, 'import "effect/Tracer";', null],
  [routes, 'import "node:fs";', "browser-contract"],
  [routes, 'import "@monque/management";', "browser-contract"],
  [routes, 'import "@monque/core";', "browser-contract"],
  [routes, 'import "mongodb";', "browser-contract"],
  [routes, 'import "@monque/management/contract";', null],
  [routes, 'import "react";', null],
  [src, 'import "@/index";', "core-public-entry"],
  [src, 'import "@/jobs";', null],
  [unit, 'import "@/index";', null],
  [service, 'import "node:timers";', "scheduler-clock"],
  [service, 'import "timers/promises";', "scheduler-clock"],
  [src, 'import { setTimeout } from "node:timers";', "scheduler-clock"],
  [src, "setTimeout(run, 10)", "scheduler-clock"],
  [src, "const start = setInterval;", "scheduler-clock"],
  [src, "performance.now()", "scheduler-clock"],
  [src, "globalThis.setTimeout(run, 10)", "scheduler-clock"],
  [src, "globalThis.structuredClone(data)", null],
  [src, "const { setTimeout: later } = globalThis;", "scheduler-clock"],
  [src, "const root = globalThis as typeof globalThis;", "scheduler-clock"],
  [src, "let root; root = globalThis;", "scheduler-clock"],
  [src, "type Root = typeof globalThis;", null],
  [src, "setImmediate(run)", "scheduler-clock"],
  [src, "process.hrtime.bigint()", "scheduler-clock"],
  [src, "Date.now()", "scheduler-clock"],
  [src, "new Date()", "scheduler-clock"],
  [src, "Math.random()", "scheduler-clock"],
  [src, "new Date(clock.now())", null],
  [src, "clock.setTimer(run, 10)", null],
  [src, "Math.min(1, 2)", null],
  [service, 'import "effect/Clock";', null],
  [unit, 'import "node:timers/promises";', null],
  ["packages/core/src/jobs", 'import "@/scheduler";', "job-types"],
  ["packages/core/src/events", 'import "../scheduler/monque";', "job-types"],
  ["packages/core/src/shared/utils", 'import "../../scheduler/helpers.js";', "job-types"],
  ["packages/core/src/jobs", 'import "@/shared";', null],
  [service, 'import { Monque } from "../monque.js";', "scheduler-services"],
  [service, 'import type { Monque } from "../index.js";', "scheduler-services"],
  [service, 'import type { Monque } from "@/scheduler";', "scheduler-services"],
  [service, 'import type { Monque } from "../../scheduler/monque.js";', "scheduler-services"],
  [service, 'import type { Monque } from "../../index.js";', "scheduler-services"],
  [service, 'import type { MonqueClock } from "../types.js";', null],
  [service, "update({ $set: { leaseExpiresAt: date } })", "claim-fields"],
  [service, 'update({ $unset: ["claimedBy"] })', "claim-fields"],
  [service, 'match({ $lte: ["$lockedAt", date] })', "claim-fields"],
  [service, "if (job.lastHeartbeat) run()", "claim-fields"],
  [service, 'match({ "fullDocument.claimedBy": id })', "claim-fields"],
  [service, "update({ $set: { status } })", null],
  ["packages/core/src/jobs", "const { lockedAt } = job", null],
  [src, 'import "effect/internal/core";', "effect-internals"],
  [src, 'import "effect/dist/Effect.js";', "effect-internals"],
  [unit, 'import "@effect/vitest/src/index";', "effect-internals"],
  [src, 'import "effect/unstable/http/HttpClient";', null],
  [management, 'import "@monque/management-express";', "management-hosts"],
  [management, 'import "@monque/dashboard";', "management-hosts"],
  [management, 'import "@monque/core";', null],
  [schemas, 'import { ObjectId } from "mongodb";', "management-contract"],
  [schemas, 'import type { Job } from "@monque/core";', "management-contract"],
  [schemas, 'export { mapJob } from "../mappers/index.js";', "management-contract"],
  [`${management}/orpc/contract.ts`, 'import "./router.js";', "management-contract"],
  [`${management}/contract.ts`, 'export * from "./surface/index.js";', "management-contract"],
  [schemas, 'import { z } from "zod"; import "./job.js";', null],
  [`${management}/mappers`, 'import "mongodb";', null],
  [`${dashboard}/index.ts`, 'export { App } from "./app.js";', "dashboard-assets"],
  [`${dashboard}/runtime-config.ts`, 'import "@monque/management/contract";', "dashboard-assets"],
  [`${dashboard}/asset-metadata.ts`, 'import "node:path"; import "zod";', null],
  [`${dashboard}/serving.ts`, 'import "./runtime-config.js";', null],
  [unit, 'import "fishery";', "test-generators"],
  [unit, 'import "@faker-js/faker";', "test-generators"],
  [unit, 'import "effect/Arbitrary";', "test-generators"],
  [unit, 'import "effect/Schema";', "test-generators"],
  [unit, 'import "fast-check";', null],
  [service, 'import { runPromise as run } from "effect/Effect"; run(work)', "core-effect-runtime"],
  [service, `${namespace}Task.runPromise(work)`, "core-effect-runtime"],
  [service, `${namespace}Task.runPromiseExit(work)`, "core-effect-runtime"],
  [service, `${namespace}Task.runPromiseWith(context)(work)`, "core-effect-runtime"],
  [service, `${namespace}Task.runPromiseExitWith(context)(work)`, "core-effect-runtime"],
  [service, `${namespace}Task.map(work, fn)`, null],
  [service, 'import * as Task from "./local"; Task.runPromise(work)', null],
  [src, `${namespace}Task.runPromise(work)`, null],
  [src, "const x = value as unknown as User", "double-assertion"],
  ["packages/management/src", "use(data as unknown as Row)", "double-assertion"],
  [src, "const x = value as unknown", null],
  [src, "const x = value as const", null],
  ["packages/core/tests", "const x = value as unknown as Job", null],
  [
    "packages/dashboard-express/src",
    'import type { T } from "@monque/dashboard/src/job"',
    "package-boundaries",
  ],
  ["packages/dashboard-express/src", 'import "@monque/dashboard/dist"', "package-boundaries"],
  [
    "packages/dashboard-express/src",
    'import "@monque/dashboard/tests/setup"',
    "package-boundaries",
  ],
  ["packages/dashboard-express/src", 'import "@monque/management/effect"', null],
  [src, 'import "./internal"', null],
  [src, 'import { Effect } from "effect"', "effect-subpaths"],
  ["examples/host/src", 'import * as E from "effect"', "effect-subpaths"],
  [src, 'import type * as E from "effect/Effect"', null],
  [src, 'import { it } from "@effect/vitest"', "production-imports"],
  [src, 'import "@test-utils/db"', "production-imports"],
  [src, 'import "../tests/setup"', "production-imports"],
  [src, 'import "vite-plus/test"', "production-imports"],
  ["packages/core/tests", 'import "vite-plus/test"', null],
] as const;

/** The rule of a case can apply to one file only. The case then names that file. */
const fileOf = (location: string, index: number) =>
  location.endsWith(".ts") ? location : `${location}/${String(index)}.ts`;

const reportSchema = z.object({
  rules: z.array(z.object({ name: z.string() })),
  violations: z.array(z.object({ file: z.string(), rule: z.string() })),
});

const checkCases = () => {
  const root = mkdtempSync(path.join(tmpdir(), "monque-semguard-"));

  try {
    cpSync(".semguard/rules", path.join(root, ".semguard/rules"), { recursive: true });
    cpSync("semguard.toml", path.join(root, "semguard.toml"));

    mkdirSync(path.join(root, src), { recursive: true });
    writeFileSync(path.join(root, src, "opentelemetry.ts"), 'import "@opentelemetry/api"');
    mkdirSync(path.join(root, src, "scheduler"), { recursive: true });
    writeFileSync(path.join(root, systemClock), "Date.now()");
    mkdirSync(path.join(root, service), { recursive: true });
    writeFileSync(path.join(root, ownership), "update({ $set: { leaseExpiresAt: date } })");

    for (const [index, [location, code]] of cases.entries()) {
      const file = path.join(root, fileOf(location, index));
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, code);
    }

    const result = spawnSync(
      path.resolve("node_modules/.bin/semguard"),
      ["check", "--root", root, "--no-cache", "--no-server", "--format", "json"],
      { encoding: "utf-8" },
    );

    expect(result.status, result.stderr).toBe(1);

    return reportSchema.parse(JSON.parse(result.stdout));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
};

describe("Semguard rules", () => {
  const report = checkCases();
  it("exercises every rule", () => {
    expect(new Set(report.rules.map(({ name }) => name))).toStrictEqual(
      new Set(cases.flatMap((entry) => (entry[2] ? [entry[2]] : []))),
    );
  });
  it.each([systemClock, ownership])("lets %s do what the other modules must not do", (allowed) => {
    expect(report.violations.filter(({ file }) => file === allowed)).toStrictEqual([]);
  });
  it.each(
    cases.map(([location, code, rule], index) => ({
      file: fileOf(location, index),
      code,
      rule,
    })),
  )("$file $code", ({ file, rule }) => {
    expect(
      report.violations.flatMap((item) => (item.file === file ? [item.rule] : [])),
    ).toStrictEqual(rule ? [rule] : []);
  });
});
