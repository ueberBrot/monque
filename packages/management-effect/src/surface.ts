/* The hooks and the facade of an application can fail with any error. */
// @effect-diagnostics anyUnknownInErrorContext:off
import { AsyncLocalStorage } from "node:async_hooks";
import { createManagementHandler } from "@monque/management";
import type { ManagementHandlerOptions, ManagementMonque } from "@monque/management";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import type * as Scope from "effect/Scope";

import { ManagementTransportError } from "./errors.js";
import type { ManagementEffectOptions, ManagementEffects } from "./options.js";

type HandleRequest<R> = (
  request: Request,
) => Effect.Effect<Response | undefined, ManagementTransportError, R | Scope.Scope>;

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
    listJobs: adapt(() => monque.listJobs),
    listJobSummaries: adapt(() => monque.listJobSummaries),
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
const toPromiseOptions = <R>(
  options: ManagementEffectOptions<R>,
  run: RunEffect<R>,
): ManagementHandlerOptions => {
  const { allowedHosts, basePath, maxBodySize, openApi, trustedOrigins } = options;

  return {
    ...(allowedHosts !== undefined && { allowedHosts }),
    ...(basePath !== undefined && { basePath }),
    ...(maxBodySize !== undefined && { maxBodySize }),
    ...(openApi !== undefined && { openApi }),
    ...(trustedOrigins !== undefined && { trustedOrigins }),
    get monque() {
      return readOption(() => toPromiseScheduler(options.monque, run));
    },
    get readOnly() {
      return readOption(() => options.readOnly ?? false);
    },
    get parallelCapabilityChecks() {
      return readOption(() => options.parallelCapabilityChecks ?? false);
    },
    onError: async (error) => {
      await run(() => Effect.logError("The Management API failed", error));
    },
    authorize: async ({ context: _context, ...input }) =>
      await run(() =>
        options.authorize === undefined ? Effect.succeed(true) : options.authorize(input),
      ),
    serializeText: async ({ context: _context, ...input }) =>
      await run(() =>
        options.serializeText === undefined
          ? Effect.succeed(input.text)
          : options.serializeText(input),
      ),
    serializePayload: async ({ context: _context, ...input }) =>
      await run(() => {
        const { name } = input.job;
        const byName = options.serializePayloadByJobName ?? {};
        const named = Object.hasOwn(byName, name) ? byName[name]?.bind(byName) : undefined;
        const serializer = named ?? options.serializePayload?.bind(options);

        return serializer ? serializer(input) : Effect.succeed(input.payload);
      }),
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

/** One Management handler for all requests. Its Effects run in the context of each request. */
export const createEffectSurface = <R>(options: ManagementEffectOptions<R>): HandleRequest<R> => {
  // Ignored, it would put the API at the root, where a rule of the host for the old path misses it.
  if ("prefix" in options) {
    throw new TypeError("The prefix option is gone. Use basePath instead");
  }

  if ("context" in options) {
    throw new TypeError(
      "The context option is gone. The hooks can use the services of the request",
    );
  }

  // `createManagementHandler()` checks the other options, but it does not see the value of these.
  for (const name of [
    "authorize",
    "readOnly",
    "serializePayload",
    "serializePayloadByJobName",
    "serializeText",
  ] as const) {
    const option: unknown = options[name];

    if (option === null) {
      throw new TypeError(`${name} must not be null`);
    }
  }

  const requests = new AsyncLocalStorage<RunEffect<R>>();

  const handle = createManagementHandler(
    toPromiseOptions(options, async (start) => {
      const run = requests.getStore();

      if (!run) {
        throw new Error("An Effect of the Management API ran outside of a request");
      }

      return await run(() => hideDefects(Effect.suspend(start)));
    }),
  );

  const answer = async (request: Request, run: RunEffect<R>) =>
    await requests.run(run, async () => await handle(request));

  // Ends after every hook that it started, also when the request fails or is interrupted.
  return Effect.fnUntraced(function* handleRequest(request: Request) {
    const context = yield* Effect.context<R | Scope.Scope>();

    return yield* Effect.scoped(
      Effect.flatMap(makeRequestRunner(context), (makeRun) =>
        awaitTransport(async (interruption) => {
          const signal = AbortSignal.any([request.signal, interruption]);

          return await answer(new Request(request, { signal }), makeRun(signal));
        }),
      ),
    );
  });
};
