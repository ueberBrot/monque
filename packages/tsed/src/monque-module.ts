import { Monque, WorkerRegistrationError } from "@monque/core";
import type { DefinedWorkerOptions } from "@monque/core";
import { Configuration, Inject, InjectorService, LOGGER, Module, ProviderScope } from "@tsed/di";
import type { OnDestroy, OnInit, Provider } from "@tsed/di";

import type { MonqueTsedConfig } from "@/config";
import { ProviderTypes } from "@/constants";
import { MonqueService } from "@/services";
import { assertSameDriver, collectJobMetadata, resolveDatabase } from "@/utils";

import { createControllerHandler } from "./controller-handler.js";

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
      await assertSameDriver(this.monque);

      if (config.disableJobProcessing === true) {
        this.logger.info("Monque: Job processing is disabled for this instance");
      } else {
        await this.registerJobs(this.monque);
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

  /** Ts.ED runs all `$onInit` hooks at the same time. Jobs need providers that finished theirs. */
  $afterInit(): void {
    if (this.monque && this.monqueConfig.disableJobProcessing !== true) {
      this.monque.start();
      this.logger.info("Monque: Started successfully");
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
  protected async registerJobs(monque: Monque): Promise<void> {
    const { injector, logger } = this;

    const jobControllers: Provider<unknown>[] = injector.providers.getMany(
      ProviderTypes.JOB_CONTROLLER,
    );

    const registeredJobs = new Set<string>();

    logger.info(`Monque: Found ${jobControllers.length} job controllers`);

    for (const provider of jobControllers) {
      const requestScoped = provider.scope === ProviderScope.REQUEST;
      const controller: unknown = requestScoped ? undefined : injector.get(provider.token);

      if (!requestScoped && (controller === null || controller === undefined)) {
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

        const handler = createControllerHandler({
          injector,
          logger,
          fullName,
          method,
          provider,
          controller,
        });

        if ("pattern" in metadata) {
          const { pattern, opts } = metadata;
          logger.debug(`Monque: Registering cron job "${fullName}" (${pattern})`);

          monque.register(fullName, handler, opts);
          // oxlint-disable-next-line eslint/no-await-in-loop -- A rejected schedule must stop startup before later jobs are saved.
          await monque.schedule(pattern, fullName, {}, opts);
        } else {
          const { definition, opts } = metadata;
          logger.debug(`Monque: Registering job "${fullName}"`);

          if (definition) {
            // SAFETY: `@Job` allows no schema in the options of a definition.
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The metadata does not have this rule in its type.
            monque.register(definition, handler, opts as DefinedWorkerOptions);
          } else {
            monque.register(fullName, handler, opts);
          }
        }
      }
    }

    logger.info(`Monque: Registered ${registeredJobs.size} jobs`);
  }
}
