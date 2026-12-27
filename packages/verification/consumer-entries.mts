import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as core from "@monque/core";
import * as coreOpentelemetry from "@monque/core/opentelemetry";
import * as dashboard from "@monque/dashboard";
import * as dashboardEffect from "@monque/dashboard-effect";
import * as dashboardExpress from "@monque/dashboard-express";
import * as effect from "@monque/effect";
import * as management from "@monque/management";
import * as managementEffect from "@monque/management-effect";
import * as managementExpress from "@monque/management-express";
import * as managementContract from "@monque/management/contract";
import * as tsed from "@monque/tsed";

const entries = {
  "@monque/core": core,
  "@monque/core/opentelemetry": coreOpentelemetry,
  "@monque/dashboard": dashboard,
  "@monque/dashboard-effect": dashboardEffect,
  "@monque/dashboard-express": dashboardExpress,
  "@monque/effect": effect,
  "@monque/management": management,
  "@monque/management/contract": managementContract,
  "@monque/management-effect": managementEffect,
  "@monque/management-express": managementExpress,
  "@monque/tsed": tsed,
};

const require: (path: string) => object = createRequire(import.meta.url);

for (const [entry, imported] of Object.entries(entries)) {
  assert.equal(require(entry), imported, `${entry} has two copies`);

  // Jest and some bundlers load the CommonJS build.
  const commonJs = require(fileURLToPath(import.meta.resolve(entry)).replace(/\.mjs$/u, ".cjs"));
  assert.notEqual(commonJs, imported);
  assert.deepEqual(Object.keys(commonJs).toSorted(), Object.keys(imported).toSorted(), entry);
}
