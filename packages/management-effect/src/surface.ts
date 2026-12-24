import { AsyncLocalStorage } from "node:async_hooks";
import { createManagementSurface } from "@monque/management";
import type {
  ManagementAuthorizationInput,
  ManagementMonque,
  ManagementOptions,
  ManagementPayloadSerializer,
  ManagementSurface,
} from "@monque/management";
import * as Effect from "effect/Effect";

import type { ManagementEffectOptions, ManagementEffects } from "./options.js";

type RunEffect<R> = <A>(effect: Effect.Effect<A, unknown, R>) => Promise<A>;

/** A client must not see a defect, even if it looks like an error for clients. */
const hideDefects = <A, R>(effect: Effect.Effect<A, unknown, R>): Effect.Effect<A, unknown, R> =>
  Effect.catchDefect(effect, (cause) =>
    Effect.die(new Error("Management handler defect", { cause })),
  );

const toPromiseScheduler = (monque: ManagementEffects, run: RunEffect<never>): ManagementMonque => {
  const adapt =
    <A extends unknown[], B>(method: (...args: A) => Effect.Effect<B, unknown>) =>
    async (...args: A): Promise<B> =>
      await run(Effect.suspend(() => method.apply(monque, args)));

  return {
    isHealthy: async () => await run(monque.isHealthy),
    getQueueViewSummaries: adapt(monque.getQueueViewSummaries),
    getJobsWithCursor: adapt(monque.getJobsWithCursor),
    getJobSummariesWithCursor: adapt(monque.getJobSummariesWithCursor),
    getJob: adapt(monque.getJob),
    getQueueStats: adapt(monque.getQueueStats),
    getProcessingState: monque.getProcessingState && adapt(monque.getProcessingState),
    pause: monque.pause && adapt(monque.pause),
    resume: monque.resume && adapt(monque.resume),
    cancelJob: monque.cancelJob && adapt(monque.cancelJob),
    retryJob: monque.retryJob && adapt(monque.retryJob),
    rescheduleJob: monque.rescheduleJob && adapt(monque.rescheduleJob),
    setJobPriority: monque.setJobPriority && adapt(monque.setJobPriority),
    deleteJob: monque.deleteJob && adapt(monque.deleteJob),
    cancelJobs: monque.cancelJobs && adapt(monque.cancelJobs),
    retryJobs: monque.retryJobs && adapt(monque.retryJobs),
    deleteJobs: monque.deleteJobs && adapt(monque.deleteJobs),
  };
};

/** The application can change its options while the handler runs, so every read is a new one. */
const toPromiseOptions = <TContext, R>(
  options: ManagementEffectOptions<TContext, R>,
  run: RunEffect<R>,
): ManagementOptions<TContext> => {
  const serializeWith =
    (find: () => typeof options.serializePayload): ManagementPayloadSerializer<TContext> =>
    async (input) => {
      const serializer = find() ?? options.serializePayload;

      return serializer ? await run(Effect.suspend(() => serializer(input))) : input.payload;
    };

  return {
    ...options,
    get monque() {
      return toPromiseScheduler(options.monque, run);
    },
    get readOnly() {
      return options.readOnly ?? false;
    },
    get parallelCapabilityChecks() {
      return options.parallelCapabilityChecks ?? false;
    },
    get authorize() {
      const { authorize } = options;

      return (
        authorize &&
        (async (input: ManagementAuthorizationInput<TContext>) =>
          await run(Effect.suspend(() => authorize.call(options, input))))
      );
    },
    get serializePayload() {
      return options.serializePayload && serializeWith(() => options.serializePayload);
    },
    get serializePayloadByJobName() {
      const serializers = options.serializePayloadByJobName ?? {};

      return Object.fromEntries(
        Object.getOwnPropertyNames(serializers).map((name) => [
          name,
          serializeWith(() => serializers[name]),
        ]),
      );
    },
  };
};

/** One Management Surface for all requests. Its Effects run in the context of each request. */
export const createEffectSurface = <TContext, R>(options: ManagementEffectOptions<TContext, R>) => {
  const requests = new AsyncLocalStorage<RunEffect<R>>();

  const surface = createManagementSurface(
    toPromiseOptions(options, async (effect) => {
      const run = requests.getStore();

      if (!run) {
        throw new Error("An Effect of the Management Surface ran outside of a request");
      }

      return await run(hideDefects(effect));
    }),
  );

  return {
    handle: async (
      transport: "openApiHandler" | "rpcHandler",
      request: Request,
      handleOptions: Parameters<ManagementSurface<TContext>["rpcHandler"]["handle"]>[1],
      run: RunEffect<R>,
    ): Promise<Response | undefined> => {
      const result = await requests.run(
        run,
        async () => await surface[transport].handle(request, handleOptions),
      );

      return result.matched ? result.response : undefined;
    },
  };
};
