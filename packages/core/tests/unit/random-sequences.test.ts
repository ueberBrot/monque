import { EventEmitter } from "node:events";
import { setImmediate as yieldImmediate } from "node:timers/promises";
import { fromPartial } from "@total-typescript/shoehorn";
import { ObjectId } from "mongodb";
import type {
  ChangeStream,
  ClientSession,
  Collection,
  Db,
  Document,
  Filter,
  FindOptions,
} from "mongodb";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { JobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import { Monque } from "@/scheduler/monque.js";
import { ChangeStreamHandler } from "@/scheduler/services/change-stream-handler.js";
import { JobOwnership } from "@/scheduler/services/job-ownership.js";
import { JobProcessor } from "@/scheduler/services/job-processor.js";
import { PendingNotificationRouter } from "@/scheduler/services/pending-notification-router.js";
import { SchedulerStateError } from "@/shared";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { readClaimIds } from "@tests/setup/claims.js";
import { createManualClock } from "@tests/setup/clock.js";
import { act, checkSequences, SEQUENCES_TIMEOUT } from "@tests/setup/random-sequences.js";

const TICK = 1000;

const prepareWakeup = async () => {
  const { clock, advance } = createManualClock(Date.UTC(2030, 0, 1));
  let running = false;
  let jobs: { name: string; nextRunAt: number }[] = [];
  let enqueued = 0;

  const router = new PendingNotificationRouter({
    clock,
    isRunning: () => running,
    // Longer than a sequence, so that a poll for all names cannot hide a lost wakeup.
    options: { pollInterval: 60_000, safetyPollInterval: 60_000 },
    dispatch: async (names) => {
      const now = clock.now();
      jobs = jobs.filter(
        ({ name, nextRunAt }) => nextRunAt > now || (names !== undefined && !names.has(name)),
      );

      // Only a poll for all names reads the future jobs again.
      if (names === undefined) {
        for (const { name, nextRunAt } of jobs) {
          router.notifyPendingJob(name, new Date(nextRunAt));
        }
      }

      await Promise.resolve();
    },
  });

  const enqueue = (delay: number) => {
    const nextRunAt = clock.now() + delay;
    const name = `work-${enqueued % 3}`;
    enqueued += 1;
    jobs.push({ name, nextRunAt });
    // A change event without a readable name wakes every worker.
    router.notifyPendingJob(name === "work-0" ? undefined : name, new Date(nextRunAt));
  };

  const isAnyDue = (after: number, until: number) =>
    jobs.some(({ nextRunAt }) => {
      const delay = nextRunAt - clock.now();

      return delay > after && delay <= until;
    });

  return await Promise.resolve({
    observe: async () =>
      await Promise.resolve({
        running,
        due: isAnyDue(-Infinity, 0),
        in_one: isAnyDue(0, TICK),
        in_two: isAnyDue(TICK, 2 * TICK),
        in_three: isAnyDue(2 * TICK, 3 * TICK),
        overdue: isAnyDue(-Infinity, -TICK),
      }),
    perform: {
      start: act("start", () => {
        running = true;
        router.start();
      }),
      stop: act("stop", () => {
        running = false;
        router.close();
      }),
      enqueueDue: act("enqueue_due", () => {
        enqueue(0);
      }),
      enqueueInOne: act("enqueue_in_one", () => {
        enqueue(0.5 * TICK);
      }),
      enqueueInTwo: act("enqueue_in_two", () => {
        enqueue(1.5 * TICK);
      }),
      enqueueInThree: act("enqueue_in_three", () => {
        enqueue(2.5 * TICK);
      }),
      tick: act("tick", () => {
        advance(TICK);
      }),
    },
    cleanup: async () => {
      await router.dispose();
    },
  });
};

const prepareChangeStream = async () => {
  const { clock, advance, pendingTimers } = createManualClock(0);
  const openStreams = new Set<EventEmitter>();
  let running = false;
  let supported = true;
  let active = false;
  let fallback = false;

  const watch = () => {
    if (!supported) {
      throw new Error("Change streams are not supported");
    }

    // oxlint-disable-next-line unicorn/prefer-event-target -- MongoDB cursors use Node EventEmitter delivery and error-listener semantics.
    const stream = new EventEmitter();
    openStreams.add(stream);

    return fromPartial<ChangeStream>(
      Object.assign(stream, {
        close: async () => {
          openStreams.delete(stream);
          await Promise.resolve();
        },
      }),
    );
  };

  const handler = new ChangeStreamHandler(
    {
      clock,
      collection: fromPartial<Collection>({ watch }),
      isRunning: () => running,
      emit: (event) => {
        fallback ||= event === "changestream:fallback";

        return true;
      },
    },
    {
      notifyObservedJob: () => {},
      setChangeStreamActive: (value) => {
        active = value;
      },
    },
  );

  const start = () => {
    running = true;
    fallback = false;
    handler.setup();
  };

  /** Let the driver report something. Returns false if there is no stream. */
  const report = (event: string, value?: Error) => {
    const [stream] = openStreams;
    stream?.emit(event, value);

    return stream !== undefined;
  };

  /** Let the wait for the next stream end. Returns false if nothing waits for one. */
  const reconnect = (serverSupportsStreams: boolean) => {
    const waiting = pendingTimers() > 0;
    supported = serverSupportsStreams;
    advance(4000);
    supported = true;

    return waiting;
  };

  return await Promise.resolve({
    observe: async () => {
      expect(openStreams.size).toBe(active ? 1 : 0);

      return await Promise.resolve({
        running,
        fallback,
        connected: active,
        waiting: pendingTimers() > 0,
      });
    },
    perform: {
      start: act("start", start),
      startUnsupported: act("start_unsupported", () => {
        supported = false;
        start();
        supported = true;
      }),
      answer: async () => await Promise.resolve(report("resumeTokenChanged") ? "answer" : null),
      /** Use up one more attempt. */
      proceed: async () => {
        if (!running) {
          start();

          return await Promise.resolve("start");
        }

        if (report("error", new Error("Disconnected"))) {
          return "disconnect";
        }

        return reconnect(true) ? "reconnect" : null;
      },
      reconnectUnsupported: async () =>
        await Promise.resolve(reconnect(false) ? "reconnect_unsupported" : null),
      stop: async () => {
        running = false;
        fallback = false;
        await handler.close();

        return "stop";
      },
    },
    cleanup: async () => {
      await handler.dispose();
    },
  });
};

const jobFilter = z.object({
  status: z.enum(JobStatus),
  claimId: z.object({ $in: z.array(z.string()) }).optional(),
  _id: z.object({ $in: z.array(z.instanceof(ObjectId)) }).optional(),
});

const updateJobs = (jobs: readonly Job[], update: Document) => {
  const claimIds = readClaimIds(update);

  for (const [index, job] of jobs.entries()) {
    Object.assign(job, {
      status: claimIds.length > 0 ? JobStatus.PROCESSING : JobStatus.PENDING,
      claimId: claimIds[index],
    });
  }
};

interface SlowCommand {
  readonly run: () => () => void;
  /** Set once the command ran. */
  respond?: () => void;
}

/** Jobs in memory, and claims whose commands wait for the test. */
const createSlowCollection = (onClaimMany: () => void) => {
  let jobs: Job[] = [];
  const commands: SlowCommand[] = [];

  /** Run the command in one step of the test, and deliver its response in the next one. */
  const later = async <T>(command: () => T): Promise<T> => {
    const { promise, resolve } = Promise.withResolvers<T>();

    commands.push({
      run: () => {
        const result = command();

        return () => {
          resolve(result);
        };
      },
    });

    return await promise;
  };

  const find = (filter: Document, limit = Infinity) => {
    const { status, claimId, _id: ids } = jobFilter.parse(filter);

    return jobs
      .filter((job) => job.status === status)
      .filter((job) => claimId?.$in.includes(job.claimId ?? "") ?? true)
      .filter(({ _id }) => ids?.$in.includes(_id) ?? true)
      .slice(0, limit);
  };

  const read = (filter: Document, limit?: number) =>
    find(filter, limit).map((job) => ({ ...job, size: 100 }));

  const collection = fromPartial<Collection>({
    options: async () => await Promise.resolve({}),
    findOne: async () => await Promise.resolve(find({ status: JobStatus.PENDING })[0] ?? null),
    find: (filter: Filter<Document>, { limit }: FindOptions = {}) => ({
      toArray: async () => await later(() => read(filter, limit)),
    }),
    updateMany: async (filter: Filter<Document>, update: Document) =>
      await later(() => {
        const selected = find(filter);
        updateJobs(selected, update);

        if (readClaimIds(update).length > 1) {
          onClaimMany();
        }

        return { modifiedCount: selected.length, matchedCount: selected.length };
      }),
    findOneAndUpdate: async (filter: Filter<Document>, update: Document) => {
      if (filter["status"] === JobStatus.PROCESSING) {
        jobs = jobs.filter(({ _id }) => _id !== filter._id);

        return await Promise.resolve(null);
      }

      return await later(() => {
        const [job] = find(filter, 1);
        updateJobs(job ? [job] : [], update);

        return job ? { ...job } : null;
      });
    },
  });

  return {
    collection,
    add: (job: Job) => {
      jobs.push(job);
    },
    waiting: () => find({ status: JobStatus.PENDING }).length,
    isBusy: () => commands.length > 0,
    /** Run the oldest command that waits. */
    run: () => {
      const command = commands.find(({ respond }) => !respond);

      if (command) {
        command.respond = command.run();
      }

      return command ? "command" : null;
    },
    /** Deliver a response. The responses of two commands can arrive in any order. */
    respond: (position: 0 | -1) => {
      const command = commands.filter(({ respond }) => respond).at(position);

      if (command) {
        commands.splice(commands.indexOf(command), 1);
        command.respond?.();
      }

      return command ? "response" : null;
    },
  };
};

const prepareClaiming = async (single: number, onClaimMany: () => void) => {
  const {
    collection,
    add,
    waiting,
    isBusy,
    run: runCommand,
    respond,
  } = createSlowCollection(onClaimMany);

  const running = new Set<() => void>();
  const received: string[] = [];
  const run = new AbortController();

  const poll = () => {
    void processor.poll(new Set(["work"]), run.signal);
  };

  const ctx = createMockContext({ collection, notifyPendingJob: poll, notifyObservedJob: poll });

  const processor = new JobProcessor(
    { ...ctx, ownership: new JobOwnership(ctx) },
    { single, open: 20, many: 100 },
  );

  ctx.admission.register(
    "work",
    async ({ _id }) => {
      received.push(String(_id));
      const { promise, resolve } = Promise.withResolvers<undefined>();
      running.add(() => {
        resolve(undefined);
      });
      await promise;
    },
    { concurrency: 4 },
  );

  return await Promise.resolve({
    received,
    observe: async () => {
      // Everything except the open commands ends before this.
      await yieldImmediate();

      return { waiting: waiting(), running: running.size, open: isBusy() };
    },
    perform: {
      enqueue: async () => {
        if (waiting() >= 5) {
          return await Promise.resolve(null);
        }

        add(JobFactoryHelpers.pending({ name: "work" }));
        poll();

        return "enqueue";
      },
      runCommand: async () => await Promise.resolve(runCommand()),
      respondFirst: async () => await Promise.resolve(respond(0)),
      respondLast: async () => await Promise.resolve(respond(-1)),
      finish: async () => {
        const [finish] = running;

        if (!finish) {
          return await Promise.resolve(null);
        }

        running.delete(finish);
        finish();

        return "finish";
      },
      pause: act("pause", () => {
        ctx.admission.pause("work");
      }),
      resume: act("resume", () => {
        ctx.admission.resume("work");
        poll();
      }),
    },
    cleanup: async () => {
      run.abort();
      await Promise.resolve();
    },
  });
};

/** The next claim of a name is for many jobs only after two claims that found a job. */
const afterTwoClaims = (jobs: number) => [
  "pause" as const,
  ...Array.from({ length: jobs }, () => "enqueue" as const),
  "resume" as const,
  "runCommand" as const,
  "respondFirst" as const,
  "runCommand" as const,
  "respondFirst" as const,
];

const prepareInitialization = async () => {
  const { collection, mockCollection } = createMockContext();
  let lastCommand: PromiseWithResolvers<null> | null = null;
  let disposeDuringStart = false;
  let ready = false;
  let disposed = false;
  let openDisposals = 0;
  let openStops = 0;
  let openCalls = 0;

  mockCollection.insertOne.mockResolvedValue({ acknowledged: true, insertedId: new ObjectId() });

  // The initialization ends with a search for jobs of another scheduler with the same ID.
  mockCollection.findOne.mockImplementation(async (filter) => {
    if (!("claimedBy" in filter)) {
      return null;
    }

    lastCommand = Promise.withResolvers();

    return await lastCommand.promise;
  });

  /** Take a step that initializes the scheduler if nothing did it before. */
  const attempt = async (step: string, operation: () => Promise<void>) => {
    openCalls += 1;

    const call = Promise.allSettled([operation()]).finally(() => {
      openCalls -= 1;
    });

    const [result] = await Promise.race([call, yieldImmediate([{ status: "pending" } as const])]);

    if (result.status !== "rejected") {
      return step;
    }

    return result.reason instanceof SchedulerStateError ? "rejected_initialize" : "unexpected";
  };

  const track = async (disposal: Promise<void>) => {
    openDisposals += 1;
    await Promise.allSettled([disposal]);
    openDisposals -= 1;
  };

  const dispose = () => {
    disposed = true;
    void track(monque.dispose());
  };

  const monque = new Monque(fromPartial<Db>({ collection: () => collection }), {
    skipIndexCreation: true,
    instrumentation: {
      start: () => {
        if (disposeDuringStart) {
          disposeDuringStart = false;
          dispose();
        }

        return {
          run: (body) => {
            body();
          },
          end: () => {},
        };
      },
    },
  });

  const initialize = async (step: string) =>
    await attempt(step, async () => {
      await monque.initialize();
    });

  const endCommand = async (step: string, end: (open: NonNullable<typeof lastCommand>) => void) => {
    if (!lastCommand) {
      return null;
    }

    end(lastCommand);
    lastCommand = null;
    await yieldImmediate();

    return step;
  };

  return await Promise.resolve({
    observe: async () => {
      // Only this operation does not initialize the scheduler.
      const session = fromPartial<ClientSession>({ inTransaction: () => true });
      const [probe] = await Promise.allSettled([monque.enqueue("work", null, { session })]);
      ready = probe.status === "fulfilled";

      return {
        ready,
        disposed,
        running: monque.isRunning(),
        stopping: openStops > 0,
        // Every call must settle when the initialization ends.
        open: lastCommand !== null || openCalls > 0,
        closed: disposed && openDisposals === 0,
      };
    },
    perform: {
      initialize: async () => await initialize("initialize"),
      read: async () =>
        await attempt("initialize", async () => {
          await monque.getJob(new ObjectId());
        }),
      start: async () =>
        await attempt("start", async () => {
          await monque.start();
        }),
      stop: async () => {
        openStops += 1;
        void monque.stop().finally(() => {
          openStops -= 1;
        });
        await yieldImmediate();

        return "stop";
      },
      initializeAndDispose: async () => {
        if (disposed || ready || lastCommand) {
          return null;
        }

        disposeDuringStart = true;

        return await initialize("initialize_and_dispose");
      },
      finish: async () =>
        await endCommand("finish", ({ resolve }) => {
          resolve(null);
        }),
      fail: async () =>
        await endCommand("fail", ({ reject }) => {
          reject(new Error("offline"));
        }),
      dispose: async () => {
        dispose();
        await yieldImmediate();

        return "dispose";
      },
    },
    cleanup: async () => {
      lastCommand?.resolve(null);
      await monque.dispose();
    },
  });
};

describe("random call sequences", () => {
  it.each([
    { claims: "for single jobs", single: 10, first: [] },
    { claims: "for more slots than jobs", single: 1, first: afterTwoClaims(3) },
    { claims: "for fewer slots than jobs", single: 1, first: afterTwoClaims(5) },
  ])(
    "claims a job for every free slot, whatever happens during its claims $claims",
    async ({ single, first }) => {
      let claimsForMany = 0;
      await expect(
        checkSequences(
          "claiming",
          {
            first,
            actions: [
              "enqueue",
              "enqueue",
              "enqueue",
              ...Array.from({ length: 4 }, () => "runCommand" as const),
              ...Array.from({ length: 3 }, () => "respondFirst" as const),
              "respondLast",
              "finish",
              "finish",
              "pause",
              "resume",
            ],
            runs: 300,
          },
          async () =>
            await prepareClaiming(single, () => {
              claimsForMany += 1;
            }),
        ),
      ).resolves.toBeUndefined();
      expect(claimsForMany > 0).toBe(single === 1);
    },
    SEQUENCES_TIMEOUT,
  );

  it(
    "wakes for every job when it becomes due",
    async () => {
      await expect(
        checkSequences(
          "wakeup",
          {
            actions: [
              "start",
              "start",
              "stop",
              "enqueueDue",
              "enqueueInOne",
              "enqueueInTwo",
              "enqueueInThree",
              "tick",
              "tick",
              "tick",
            ],
            runs: 40,
          },
          prepareWakeup,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );

  it(
    "keeps one change stream, waits for the next one or falls back to polling",
    async () => {
      await expect(
        checkSequences(
          "change_stream",
          {
            // Repeated names make sequences that use up all attempts more likely.
            actions: [
              "start",
              "startUnsupported",
              "answer",
              "answer",
              "answer",
              ...Array.from({ length: 12 }, () => "proceed" as const),
              "reconnectUnsupported",
              "stop",
            ],
            runs: 40,
          },
          prepareChangeStream,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );

  it(
    "starts and disposes a scheduler only after its initialization ended",
    async () => {
      await expect(
        checkSequences(
          "initialization",
          {
            actions: [
              "initialize",
              "read",
              "start",
              "start",
              "stop",
              "initializeAndDispose",
              "finish",
              "fail",
              "dispose",
            ],
            runs: 80,
          },
          prepareInitialization,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );
});
