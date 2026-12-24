/**
 * MonqueModule - Main Integration Module
 *
 * Orchestrates the integration between Monque and Ts.ED.
 * Handles lifecycle hooks, configuration resolution, and job registration.
 */

import { Monque, MonqueError, WorkerRegistrationError } from "@monque/core";
import type { JobHandler } from "@monque/core";
import {
  Configuration,
  DIContext,
  Inject,
  InjectorService,
  LOGGER,
  Module,
  ProviderScope,
  runInContext,
} from "@tsed/di";
import type { OnDestroy, OnInit, Provider } from "@tsed/di";

import type { MonqueTsedConfig } from "@/config";
import { ProviderTypes } from "@/constants";
import { MonqueService } from "@/services";
import { collectJobMetadata, resolveDatabase } from "@/utils";

@Module({
  imports: [MonqueService],
})
export class MonqueModule implements OnInit, OnDestroy {
  protected injector: InjectorService;
  protected monqueService: MonqueService;
  protected logger: LOGGER;
  protected monqueConfig: MonqueTsedConfig;

  protected monque: Monque | null = null;

  constructor(
    @Inject(InjectorService) injector: InjectorService,
    @Inject(MonqueService) monqueService: MonqueService,
    @Inject(LOGGER) logger: LOGGER,
    @Inject(Configuration) configuration: Configuration,
  ) {
    this.injector = injector;
    this.monqueService = monqueService;
    this.logger = logger;
    this.monqueConfig = configuration.get<MonqueTsedConfig | undefined>("monque") ?? {};
  }

  async $onInit(): Promise<void> {
    const config = this.monqueConfig;

    if (config.enabled === false) {
      this.logger.info("Monque integration is disabled");

      return;
    }

    try {
      const db = await resolveDatabase(config, this.injector);

      this.monque = new Monque(db, config);
      this.monqueService._setMonque(this.monque);

      this.logger.info("Monque: Connecting to MongoDB...");
      await this.monque.initialize();

      if (config.disableJobProcessing === true) {
        this.logger.info("Monque: Job processing is disabled for this instance");
      } else {
        await this.registerJobs();
        this.monque.start();
        this.logger.info("Monque: Started successfully");
      }
    } catch (error) {
      this.logger.error({
        event: "MONQUE_INIT_ERROR",
        message: "Failed to initialize Monque",
        error,
      });

      throw error;
    }
  }

  async $onDestroy(): Promise<void> {
    if (this.monque) {
      this.logger.info("Monque: Stopping...");

      await this.monque.dispose();

      this.logger.info("Monque: Stopped");
    }
  }

  /** Register the jobs of every `@JobController` provider. */
  protected async registerJobs(): Promise<void> {
    if (!this.monque) {
      throw new MonqueError("Monque instance not initialized");
    }

    const { injector, logger, monque } = this;

    const jobControllers: Provider<unknown>[] = injector.providers.getMany(
      ProviderTypes.JOB_CONTROLLER,
    );

    const registeredJobs = new Set<string>();

    logger.info(`Monque: Found ${jobControllers.length} job controllers`);

    for (const provider of jobControllers) {
      const requestScoped = provider.scope === ProviderScope.REQUEST;
      const singleton: unknown = injector.get(provider.token);

      if (!requestScoped && (singleton === null || singleton === undefined)) {
        logger.warn(
          `Monque: Could not resolve instance for controller ${provider.name}. Skipping.`,
        );

        continue;
      }

      for (const metadata of collectJobMetadata(provider.useClass)) {
        const { fullName, method } = metadata;

        if (registeredJobs.has(fullName)) {
          throw new WorkerRegistrationError(
            `Monque: Duplicate job registration detected. Job "${fullName}" is already registered.`,
            fullName,
          );
        }

        registeredJobs.add(fullName);

        const handler: JobHandler = async (job, context) => {
          const $ctx = new DIContext({ injector, id: job._id.toString() });

          $ctx.set("MONQUE_JOB", job);
          $ctx.container.set(DIContext, $ctx);

          await runInContext($ctx, async () => {
            try {
              const controller: unknown = requestScoped
                ? // oxlint-disable-next-line typescript/no-unsafe-argument -- TsED types Provider.token as any; forward the same registered DI token unchanged.
                  await injector.invoke<unknown>(provider.token, { locals: $ctx.container })
                : singleton;

              // Resolving a request-scoped controller can outlast the shutdown timeout.
              context.signal.throwIfAborted();

              /* oxlint-disable anti-slop/no-runtime-typeof, anti-slop/no-reflect-get -- The container returns an unknown instance, and the decorator stored the name of its method. */
              const jobMethod: unknown =
                typeof controller === "object" && controller !== null
                  ? Reflect.get(controller, method)
                  : undefined;

              if (typeof jobMethod !== "function") {
                throw new MonqueError(
                  `Monque: Handler "${String(method)}" for job "${fullName}" is not callable`,
                );
              }
              /* oxlint-enable anti-slop/no-runtime-typeof, anti-slop/no-reflect-get */

              await jobMethod.call(controller, job, context);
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
              await $ctx.destroy();
            }
          });
        };

        if ("pattern" in metadata) {
          const { pattern, opts } = metadata;
          logger.debug(`Monque: Registering cron job "${fullName}" (${pattern})`);

          monque.register(fullName, handler, opts);
          // oxlint-disable-next-line eslint/no-await-in-loop -- A rejected schedule must stop startup before later jobs are saved.
          await monque.schedule(pattern, fullName, {}, opts);
        } else {
          logger.debug(`Monque: Registering job "${fullName}"`);
          monque.register(fullName, handler, metadata.opts);
        }
      }
    }

    logger.info(`Monque: Registered ${registeredJobs.size} jobs`);
  }
}
