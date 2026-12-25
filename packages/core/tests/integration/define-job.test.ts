import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { defineJob, InvalidJobIdentifierError, PayloadValidationError } from "@/index";
import type { JobOf } from "@/index";
import { useSchedulers, waitFor } from "@test-utils/test-utils";

const handleEmail = () => {};

describe(defineJob, () => {
  const suite = useSchedulers("define-job");

  const resize = defineJob("resize", {
    schema: z.object({ width: z.string().transform(Number) }),
  });

  const sendEmail = defineJob<{ to: string }>("send-email");

  it("runs each job with the output of the schema, however it was added", async () => {
    const { monque } = await suite.create({ pollInterval: 50 });
    const widths: number[] = [];
    const receivers: string[] = [];
    monque.register(resize, ({ data }) => {
      widths.push(data.width);
    });

    const receive = ({ data }: JobOf<typeof sendEmail>) => {
      receivers.push(data.to);
    };

    monque.register(sendEmail, receive);
    const { data } = await monque.enqueue(resize, { width: "1" });
    expect(data.width).toHaveLength(1);
    await monque.now(resize, { width: "2" });
    await monque.enqueueMany([
      { job: resize, data: { width: "3" }, priority: 1 },
      { job: sendEmail, data: { to: "a" } },
      { name: sendEmail.name, data: { to: "b" } },
    ]);
    const recurring = await monque.schedule("@yearly", resize, { width: "4" });
    await monque.rescheduleJob(recurring._id.toHexString(), new Date());
    monque.start();
    await waitFor(() => widths.length === 4 && receivers.length === 2);
    expect(widths.toSorted((first, second) => first - second)).toStrictEqual([1, 2, 3, 4]);
    expect(receivers.toSorted()).toStrictEqual(["a", "b"]);
  });

  it("fails a stored payload that does not match the schema", async () => {
    const { monque } = await suite.create();
    const errors: Error[] = [];
    monque.on("job:fail", ({ error }) => {
      errors.push(error);
    });
    monque.register(resize, () => {}, { concurrency: 1 });
    await monque.enqueue(resize.name, { width: 5 });
    monque.start();
    await waitFor(() => errors.length === 1);
    expect(errors[0]).toBeInstanceOf(PayloadValidationError);
  });

  it("checks and keeps the name", () => {
    const options = { name: "other", schema: z.string() };
    expect(defineJob("work", options).name).toBe("work");
    expect(() => defineJob(" ")).toThrow(InvalidJobIdentifierError);
  });

  it("reports wrong payloads as type errors", async () => {
    const { monque } = await suite.create();
    const addresses = ["a", "b"];

    const batch = [
      { job: resize, data: { width: "1" } },
      { job: sendEmail, data: { to: "a" } },
    ];

    const swapped = [
      { job: resize, data: { to: "a" } },
      { job: sendEmail, data: { width: "1" } },
    ];

    const calls = [
      // @ts-expect-error -- `to` is missing.
      async () => await monque.enqueue(sendEmail, {}),
      // @ts-expect-error -- There is no `cc`.
      async () => await monque.now(sendEmail, { to: "a", cc: "b" }),
      // @ts-expect-error -- The schema expects a string.
      async () => await monque.schedule("@daily", resize, { width: 1 }),
      // @ts-expect-error -- A function has a name too, but is no definition.
      async () => await monque.enqueue(handleEmail, { to: "a" }),
      async () =>
        await monque.enqueueMany([
          { job: resize, data: { width: "1" } },
          // @ts-expect-error -- `to` is a string.
          { job: sendEmail, data: { to: 1 } },
          // @ts-expect-error -- A job has a name or a definition.
          { name: "send-email", job: sendEmail, data: { to: "a" } },
        ]),
      async () => await monque.enqueueMany(batch),
      // @ts-expect-error -- Each job has the payload of the other one.
      async () => await monque.enqueueMany(swapped),
      async () =>
        await monque.enqueueMany(addresses.map((to) => ({ job: sendEmail, data: { to } }))),
    ];

    expect(calls).toHaveLength(8);
    monque.register(sendEmail, ({ data }) => {
      // @ts-expect-error -- There is no `cc`.
      expect(data.cc).toBeUndefined();
    });
  });
});
