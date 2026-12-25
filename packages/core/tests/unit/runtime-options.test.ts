import { MongoClient } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { Monque } from "@/index";
import type { WorkerOptions } from "@/index";
import { resolveOptions } from "@/scheduler/options.js";
import { objectContainingMatcher } from "@tests/setup/matchers.js";

const MAX_DELAY = 2_147_483_647;
const NOT_A_COUNT = [Number.NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1];
const NOT_A_DURATION = [Number.NaN, Infinity, -1];
const NOT_A_DELAY = [...NOT_A_DURATION, MAX_DELAY + 1];

/** The options with one value, whose name can be a path such as `jobRetention.interval`. */
const optionsWith = (path: string, value: number) => {
  const [name = "", key] = path.split(".");

  return { [name]: key === undefined ? value : { [key]: value } };
};

describe("runtime options", () => {
  const db = new MongoClient("mongodb://localhost:27017").db("options");

  it.each([
    { name: "defaultWorkerConcurrency", valid: [0], invalid: NOT_A_COUNT },
    { name: "instanceConcurrency", valid: [0], invalid: NOT_A_COUNT },
    { name: "maxPayloadSize", valid: [0, 16_711_680], invalid: [...NOT_A_COUNT, 16_711_681] },
    { name: "maxAttempts", valid: [1], invalid: [...NOT_A_COUNT, 0] },
    { name: "baseRetryInterval", valid: [0, 0.5], invalid: NOT_A_DURATION },
    { name: "maxBackoffDelay", valid: [0, 0.5], invalid: NOT_A_DURATION },
    { name: "statsCacheTtl", valid: [0, 0.5], invalid: NOT_A_DURATION },
    { name: "jobRetention.completed", valid: [0, 0.5], invalid: NOT_A_DURATION },
    { name: "jobRetention.failed", valid: [0, 0.5], invalid: NOT_A_DURATION },
    { name: "jobRetention.cancelled", valid: [0, 0.5], invalid: NOT_A_DURATION },
    { name: "jobRetention.interval", valid: [1, MAX_DELAY], invalid: [...NOT_A_DELAY, 0.5] },
    { name: "pollInterval", valid: [1, 1.5, MAX_DELAY], invalid: [...NOT_A_DELAY, 0.5] },
    { name: "safetyPollInterval", valid: [1, 1.5, MAX_DELAY], invalid: [...NOT_A_DELAY, 0.5] },
    { name: "shutdownTimeout", valid: [0, MAX_DELAY], invalid: NOT_A_DELAY },
    // A lease must fit ten heartbeats of a millisecond
    { name: "leaseDuration", valid: [10, MAX_DELAY], invalid: [...NOT_A_DELAY, 9] },
  ])("accepts $name only within its limits", ({ name, valid, invalid }) => {
    for (const value of valid) {
      expect(() => new Monque(db, optionsWith(name, value))).not.toThrow();
    }

    for (const value of invalid) {
      expect(() => new Monque(db, optionsWith(name, value))).toThrow(`${name} must be`);
    }
  });

  it.each([
    { options: {}, heartbeatInterval: 30_000 },
    { options: { leaseDuration: 600_000 }, heartbeatInterval: 30_000 },
    { options: { leaseDuration: 25_999 }, heartbeatInterval: 2599 },
  ])("renews each lease at least ten times with %j", ({ options, heartbeatInterval }) => {
    expect(resolveOptions(options)).toMatchObject({ heartbeatInterval });
  });

  it.each([
    { name: "concurrency", value: 0.5 },
    { name: "maxAttempts", value: 0 },
    { name: "baseRetryInterval", value: -1 },
    { name: "maxBackoffDelay", value: Infinity },
  ])("rejects an invalid $name of a worker, and keeps the workers as they were", (option) => {
    const monque = new Monque(db);

    const register = (options?: WorkerOptions) => () => {
      monque.register("email", async () => {}, options);
    };

    const invalid = { [option.name]: option.value };
    expect(register(invalid)).toThrow(`${option.name} must be`);
    expect(register({ concurrency: 0 })).not.toThrow();
    expect(register({ ...invalid, replace: true })).toThrow(`${option.name} must be`);
    expect(register()).toThrow(
      objectContainingMatcher({ name: "WorkerRegistrationError", jobName: "email" }),
    );
  });
});
