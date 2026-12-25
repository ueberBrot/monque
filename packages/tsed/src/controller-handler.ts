import { MonqueError } from "@monque/core";
import type { JobHandler } from "@monque/core";
import { DIContext, getAsyncStore, runInContext } from "@tsed/di";
import type { InjectorService, LOGGER, Provider } from "@tsed/di";

interface ControllerMethod {
  readonly injector: InjectorService;
  readonly logger: LOGGER;
  readonly fullName: string;
  readonly method: string | symbol;
  readonly provider: Pick<Provider, "token">;
  /** Shared instance of the controller. Without it, each job gets its own instance. */
  readonly controller: unknown;
}

/** Run a controller method as a worker. Each job has its own `DIContext`. */
export const createControllerHandler =
  ({ injector, logger, fullName, method, provider, controller }: ControllerMethod): JobHandler =>
  async (job, context) => {
    const $ctx = new DIContext({ injector, id: job._id.toString() });

    $ctx.set("MONQUE_JOB", job);
    $ctx.container.set(DIContext, $ctx);

    /** The job already ended, so an error in a `$onDestroy` hook must not change its result. */
    const destroyContext = async (): Promise<void> => {
      try {
        await $ctx.destroy();
      } catch (error) {
        logger.error({
          event: "MONQUE_JOB_CLEANUP_ERROR",
          jobName: fullName,
          jobId: job._id,
          message: `Error cleaning up after job ${fullName}`,
          error,
        });
      }
    };

    const runJob = async (): Promise<void> => {
      try {
        const instance: unknown =
          controller ??
          // oxlint-disable-next-line typescript/no-unsafe-argument -- Ts.ED types `Provider.token` as any.
          (await injector.invoke<unknown>(provider.token, { locals: $ctx.container }));

        // Creating a request-scoped controller can outlast the shutdown timeout.
        context.signal.throwIfAborted();

        /* oxlint-disable anti-slop/no-runtime-typeof, anti-slop/no-reflect-get -- The container returns an unknown instance, and the decorator stored the name of its method. */
        const jobMethod: unknown =
          typeof instance === "object" && instance !== null
            ? Reflect.get(instance, method)
            : undefined;

        if (typeof jobMethod !== "function") {
          throw new MonqueError(
            `Monque: Handler "${String(method)}" for job "${fullName}" is not callable`,
          );
        }
        /* oxlint-enable anti-slop/no-runtime-typeof, anti-slop/no-reflect-get */

        await jobMethod.call(instance, job, context);
      } catch (error) {
        logger.error({
          event: "MONQUE_JOB_ERROR",
          jobName: fullName,
          jobId: job._id,
          message: `Error processing job ${fullName}`,
          error,
        });
        throw error;
      } finally {
        await destroyContext();
      }
    };

    // A request that adds a job can also start it, and `runInContext` keeps a context that is already active.
    await getAsyncStore().exit(async () => {
      await runInContext($ctx, runJob);
    });
  };
