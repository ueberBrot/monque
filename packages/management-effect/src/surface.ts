/* The hooks and the facade of an application can fail with any error. */
// @effect-diagnostics anyUnknownInErrorContext:off
import { AsyncLocalStorage } from "node:async_hooks";
import { createManagementSurface } from "@monque/management";
import type {
  ManagementAuthorizationInput,
  ManagementMonque,
  ManagementOptions,
  ManagementPayloadSerializationInput,
  ManagementSurface,
  ManagementTextSerializationInput,
} from "@monque/management";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import type * as Scope from "effect/Scope";

import { ManagementTransportError } from "./errors.js";
import type { ManagementEffectOptions, ManagementEffects } from "./options.js";

type TransportOptions<TContext> = Parameters<
  ManagementSurface<TContext>["rpcHandler"]["handle"]
>[1];

interface EffectSurface<TContext, R> {
  handle: (
    transport: "openApiHandler" | "rpcHandler",
    request: Request,
    handleOptions: TransportOptions<TContext>,
  ) => Effect.Effect<Response | undefined, ManagementTransportError, R | Scope.Scope>;
}

type RunEffect<R> = <A, E>(start: () => Effect.Effect<A, E, R>) => Promise<A>;

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- An application can throw any value.
const toInternalError = (cause: unknown) => new Error("Management handler defect", { cause });

/** A client must not see a defect, even if it looks like an error for clients. */
const hideDefects = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.catchDefect(effect, (cause) => Effect.die(toInternalError(cause)));

/** The same for a getter of the application that throws. */
const readOption = <A>(read: () => A): A => {
  try {
    return read();
  } catch (error) {
    throw toInternalError(error);
  }
};

const toPromiseScheduler = (monque: ManagementEffects, run: RunEffect<never>): ManagementMonque => {
  const adapt =
    <A extends unknown[], B, E>(read: () => (...args: A) => Effect.Effect<B, E>) =>
    async (...args: A): Promise<B> =>
      await run(() => read().apply(monque, args));

  const adaptOptional = <A extends unknown[], B, E>(
    read: () => ((...args: A) => Effect.Effect<B, E>) | undefined,
  ) => {
    const method = readOption(read);

    return method && adapt(() => method);
  };

  return {
    isRunning: async () => await run(() => monque.isRunning),
    getQueueViewSummaries: adapt(() => monque.getQueueViewSummaries),
    getJobsWithCursor: adapt(() => monque.getJobsWithCursor),
    getJobSummariesWithCursor: adapt(() => monque.getJobSummariesWithCursor),
    getJob: adapt(() => monque.getJob),
    getQueueStats: adapt(() => monque.getQueueStats),
    get getProcessingState() {
      return adaptOptional(() => monque.getProcessingState);
    },
    get pause() {
      return adaptOptional(() => monque.pause);
    },
    get resume() {
      return adaptOptional(() => monque.resume);
    },
    get cancelJob() {
      return adaptOptional(() => monque.cancelJob);
    },
    get retryJob() {
      return adaptOptional(() => monque.retryJob);
    },
    get rescheduleJob() {
      return adaptOptional(() => monque.rescheduleJob);
    },
    get setJobPriority() {
      return adaptOptional(() => monque.setJobPriority);
    },
    get deleteJob() {
      return adaptOptional(() => monque.deleteJob);
    },
    get cancelJobs() {
      return adaptOptional(() => monque.cancelJobs);
    },
    get retryJobs() {
      return adaptOptional(() => monque.retryJobs);
    },
    get deleteJobs() {
      return adaptOptional(() => monque.deleteJobs);
    },
  };
};

/** The application can change its options while the handler runs, so every read is a new one. */
const toPromiseOptions = <TContext, R>(
  options: Omit<ManagementEffectOptions<TContext, R>, "context">,
  run: RunEffect<R>,
): ManagementOptions<TContext> => {
  const serializePayload = async (input: ManagementPayloadSerializationInput<TContext>) =>
    await run(() => {
      const { name } = input.job;
      const byName = options.serializePayloadByJobName ?? {};
      const named = Object.hasOwn(byName, name) ? byName[name]?.bind(byName) : undefined;
      const serializer = named ?? options.serializePayload?.bind(options);

      return serializer ? serializer(input) : Effect.succeed(input.payload);
    });

  const { allowedHosts, maxBodySize, trustedOrigins } = options;
  let hasSerializer = false;

  return {
    ...(maxBodySize !== undefined && { maxBodySize }),
    ...(trustedOrigins !== undefined && { trustedOrigins }),
    ...(allowedHosts !== undefined && { allowedHosts }),
    get monque() {
      return readOption(() => toPromiseScheduler(options.monque, run));
    },
    get readOnly() {
      return readOption(() => options.readOnly ?? false);
    },
    get parallelCapabilityChecks() {
      return readOption(() => options.parallelCapabilityChecks ?? false);
    },
    get authorize() {
      const authorize = readOption(() => options.authorize);

      return (
        authorize &&
        (async (input: ManagementAuthorizationInput<TContext>) =>
          await run(() => authorize.call(options, input)))
      );
    },
    get serializeText() {
      const serializeText = readOption(() => options.serializeText);

      return (
        serializeText &&
        (async (input: ManagementTextSerializationInput<TContext>) =>
          await run(() => serializeText.call(options, input)))
      );
    },
    get serializePayload() {
      hasSerializer ||= readOption(
        () =>
          Object.getOwnPropertyNames(options.serializePayloadByJobName ?? {}).length > 0 ||
          options.serializePayload !== undefined,
      );

      return hasSerializer ? serializePayload : undefined;
    },
  };
};

/** Like `Effect.tryPromise`, but an interruption waits until the promise settles. */
const awaitTransport = <A>(start: (signal: AbortSignal) => Promise<A>) =>
  Effect.suspend(() => {
    let pending: Promise<A> | undefined;

    const settled = Effect.promise(async () => await Promise.allSettled([pending]));

    return Effect.tryPromise({
      try: async (signal) => {
        pending = start(signal);

        return await pending;
      },
      catch: (cause) => new ManagementTransportError({ cause }),
    }).pipe(Effect.onInterrupt(() => settled));
  });

/** Runs Effects as promises. The surrounding scope waits for all of them. */
const makeRequestRunner = <R>(context: Context.Context<R>) =>
  Effect.map(
    FiberSet.makeRuntimePromise(),
    (runFiber) =>
      (signal: AbortSignal): RunEffect<R> =>
      async (start) =>
        await runFiber(Effect.provideContext(Effect.suspend(start), context), { signal }),
  );

/** One Management Surface for all requests. Its Effects run in the context of each request. */
export const createEffectSurface = <TContext, R>(
  options: Omit<ManagementEffectOptions<TContext, R>, "context">,
): EffectSurface<TContext, R> => {
  // `createManagementSurface()` checks the other options, but it does not see the value of these.
  for (const name of ["readOnly", "serializePayload", "serializePayloadByJobName"] as const) {
    const option: unknown = options[name];

    if (option === null) {
      throw new TypeError(`${name} must not be null`);
    }
  }

  const requests = new AsyncLocalStorage<RunEffect<R>>();

  const surface = createManagementSurface(
    toPromiseOptions(options, async (start) => {
      const run = requests.getStore();

      if (!run) {
        throw new Error("An Effect of the Management Surface ran outside of a request");
      }

      return await run(() => hideDefects(Effect.suspend(start)));
    }),
  );

  const dispatch = async (
    transport: "openApiHandler" | "rpcHandler",
    request: Request,
    handleOptions: TransportOptions<TContext>,
    run: RunEffect<R>,
  ) => await requests.run(run, async () => await surface[transport].handle(request, handleOptions));

  /** Ends after every hook that it started, also when the request fails or is interrupted. */
  const handle = Effect.fnUntraced(function* handleRequest(
    transport: "openApiHandler" | "rpcHandler",
    request: Request,
    handleOptions: TransportOptions<TContext>,
  ) {
    const context = yield* Effect.context<R | Scope.Scope>();

    const result = yield* Effect.scoped(
      Effect.flatMap(makeRequestRunner(context), (makeRun) =>
        awaitTransport(async (interruption) => {
          const signal = AbortSignal.any([request.signal, interruption]);

          return await dispatch(
            transport,
            new Request(request, { signal }),
            handleOptions,
            makeRun(signal),
          );
        }),
      ),
    );

    return result.matched ? result.response : undefined;
  });

  return { handle };
};
