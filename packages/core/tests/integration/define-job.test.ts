import { fromAny } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import type { MonqueEventMap } from "@/events";
import {
  defineJob,
  InvalidJobIdentifierError,
  InvalidJobQueryError,
  isJobOf,
  PayloadValidationError,
  WorkerRegistrationError,
} from "@/index";
import type { Job, JobOf } from "@/index";
import { JobStatus } from "@/jobs";
import { useSchedulers, waitFor } from "@test-utils/test-utils";

const handleEmail = () => {};

const cleanUp = defineJob("clean-up");

describe(defineJob, () => {
  const suite = useSchedulers("define-job");

  const resize = defineJob("resize", {
    schema: z.object({
      width: z.string().transform(async (width) => await Promise.resolve(Number(width))),
    }),
  });

  const sendEmail = defineJob<{ to: string }>("send-email");

  it("runs each job with the output of the schema, however it was added", async () => {
    const { monque, collection } = await suite.create();
    const widths: number[] = [];
    const receivers: string[] = [];
    monque.register(resize, ({ data }) => {
      widths.push(data.width);
    });
    monque.register(sendEmail, ({ data }: JobOf<typeof sendEmail>) => {
      receivers.push(data.to);
    });
    await monque.enqueue(resize, { width: "1" });
    await monque.enqueue(resize, { width: "2" });
    await monque.enqueueMany([
      { job: resize, data: { width: "3" } },
      { job: sendEmail, data: { to: "a" } },
      { job: sendEmail.name, data: { to: "b" } },
    ]);

    const recurring = await monque.schedule(
      resize,
      { width: "4" },
      { cron: "@yearly", uniqueKey: "4" },
    );

    await monque.rescheduleJob(recurring._id.toHexString(), new Date());
    await monque.start();
    await waitFor(() => widths.length === 4 && receivers.length === 2);

    expect(widths.toSorted((left, right) => left - right)).toStrictEqual([1, 2, 3, 4]);
    expect(receivers.toSorted()).toStrictEqual(["a", "b"]);
    const stored = await collection.find({ name: resize.name }).sort({ "data.width": 1 }).toArray();
    expect(stored.map(({ data }) => data)).toStrictEqual(
      ["1", "2", "3", "4"].map((width) => ({ width })),
    );
  });

  it("fails a stored payload that does not match the schema without a run or a retry", async () => {
    const { monque, collection } = await suite.create();
    const errors: Error[] = [];
    monque.on("job:fail", ({ error }) => {
      errors.push(error);
    });
    let runs = 0;
    monque.register(resize, () => {
      runs += 1;
    });
    await monque.enqueue(resize.name, { width: 5 });
    await monque.start();
    await waitFor(() => errors.length === 1);

    expect(errors[0]).toBeInstanceOf(PayloadValidationError);
    expect(errors[0]).toMatchObject({ issues: [{ path: ["width"] }] });
    expect(runs).toBe(0);
    await expect(collection.findOne()).resolves.toMatchObject({
      status: JobStatus.FAILED,
      failCount: 1,
    });
  });

  it("retries a job whose schema throws", async () => {
    const { monque } = await suite.create();
    const failed = Promise.withResolvers<MonqueEventMap["job:fail"]>();
    monque.once("job:fail", failed.resolve);
    const error = new Error("The lookup of the schema failed");

    const schema = z.string().refine(() => {
      throw error;
    });

    monque.register(defineJob("work", { schema }), () => {});
    await monque.enqueue("work", "data");
    await monque.start();

    await expect(failed.promise).resolves.toMatchObject({ error, willRetry: true });
  });

  it("checks and keeps the name", () => {
    const options = { name: "other", schema: z.string() };
    expect(defineJob("work", options).name).toBe("work");
    expect(() => defineJob(" ")).toThrow(InvalidJobIdentifierError);
  });

  it("reports wrong payloads as type errors", async () => {
    const { monque } = await suite.create();
    const addresses = ["a", "b"];

    const either = fromAny<string | typeof sendEmail, string>("send-email");

    const batch = [
      { job: resize, data: { width: "1" } },
      { job: sendEmail, data: { to: "a" } },
    ];

    const swapped = [
      { job: resize, data: { to: "a" } },
      { job: sendEmail, data: { width: "1" } },
    ];

    const mixed = [
      { job: "other", data: 1 },
      { job: sendEmail, data: { to: 1 } },
    ];

    const calls = [
      // @ts-expect-error -- `to` is missing.
      async () => await monque.enqueue(sendEmail, {}),
      // @ts-expect-error -- There is no `cc`.
      async () => await monque.enqueue(sendEmail, { to: "a", cc: "b" }),
      // @ts-expect-error -- The schema expects a string.
      async () => await monque.schedule(resize, { width: 1 }, { cron: "@daily", uniqueKey: "1" }),
      // @ts-expect-error -- The job has no payload.
      async () => await monque.enqueue(defineJob("clean-up"), { to: "a" }),
      async () => {
        const { jobs } = await monque.listJobs({ filter: { name: either } });

        // @ts-expect-error -- A name does not tell the payload.
        return jobs.map(({ data }) => String(data.to));
      },
      // @ts-expect-error -- A function has a name too, but is no definition.
      async () => await monque.enqueue(handleEmail, { to: "a" }),
      async () =>
        await monque.enqueueMany([
          { job: resize, data: { width: "1" } },
          // @ts-expect-error -- `to` is a string.
          { job: sendEmail, data: { to: 1 } },
        ]),
      async () => await monque.enqueueMany(batch),
      // @ts-expect-error -- Each job has the payload of the other one.
      async () => await monque.enqueueMany(swapped),
      // @ts-expect-error -- The other job has a name, but `to` is still a string.
      async () => await monque.enqueueMany(mixed),
      async () =>
        await monque.enqueueMany(addresses.map((to) => ({ job: sendEmail, data: { to } }))),
    ];

    expect(calls).toHaveLength(11);
    monque.register(sendEmail, ({ data }) => {
      // @ts-expect-error -- There is no `cc`.
      expect(data.cc).toBeUndefined();
    });
  });

  it("stands for its name wherever a method takes one", async () => {
    const { monque } = await suite.create();
    monque.register(sendEmail, () => {});
    monque.pause(sendEmail);
    expect([monque.isPaused("send-email"), monque.isPaused("clean-up")]).toStrictEqual([
      true,
      false,
    ]);

    await monque.enqueue(sendEmail, { to: "a" });
    await monque.enqueue(cleanUp, null);
    await monque.enqueue(sendEmail, { to: "b" });
    const query = { filter: { name: sendEmail }, limit: 1 };
    let page = await monque.listJobs(query);
    const receivers = page.jobs.map(({ data }) => data.to);

    while (page.hasNextPage) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Each page needs the cursor of the page before it.
      page = await monque.listJobs({ ...query, cursor: page.cursor });
      receivers.push(...page.jobs.map(({ data }) => data.to));
    }

    expect(receivers).toStrictEqual(["a", "b"]);
    await expect(monque.getQueueStats({ name: sendEmail })).resolves.toMatchObject({ total: 2 });
    await expect(monque.cancelJobs({ name: sendEmail })).resolves.toMatchObject({ count: 2 });
  });

  it("knows the payload of one definition of several", async () => {
    const { monque } = await suite.create();
    const count = defineJob<number>("count");
    const either = fromAny<typeof count | typeof sendEmail, typeof count>(count);
    await monque.enqueue(count, 1);
    const { jobs } = await monque.listJobs({ filter: { name: either } });
    const [job] = jobs;

    if (!job || !isJobOf(job, either)) {
      throw new Error("The job is missing");
    }

    const payload: number | { to: string } = job.data;
    expect(payload).toBe(1);

    const known = fromAny<Job<number> | JobOf<typeof sendEmail>, unknown>(job);

    // @ts-expect-error -- Another definition can have the payload of `sendEmail`.
    const counts: number[] = isJobOf(known, sendEmail) ? [] : [known.data];
    expect(counts).toStrictEqual([1]);
  });

  it.each([{ name: "send-email" }, { kind: "job" }, { kind: "job", name: "" }])(
    "rejects %j, which is neither a name nor a definition",
    async (value) => {
      const { monque } = await suite.create();
      const reference = fromAny<string, unknown>(value);

      expect(() => {
        monque.pause(reference);
      }).toThrow(InvalidJobIdentifierError);
      expect(monque.isPaused()).toBe(false);
      await expect(monque.enqueue(reference, {})).rejects.toBeInstanceOf(InvalidJobIdentifierError);
      await expect(monque.listJobs({ filter: { name: reference } })).rejects.toBeInstanceOf(
        InvalidJobQueryError,
      );
    },
  );

  it("refuses the schema option of 1.x, which would no longer check a payload", async () => {
    const { monque } = await suite.create();
    const options = { concurrency: 2, schema: z.string() };

    expect(() => {
      // @ts-expect-error -- A schema belongs in the definition.
      monque.register("work", () => {}, options);
    }).toThrow(WorkerRegistrationError);
  });
});
