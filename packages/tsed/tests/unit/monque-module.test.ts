import { InvalidCronError, MonqueError, WorkerRegistrationError } from "@monque/core";
import type { JobHandlerContext, Monque, PersistedJob } from "@monque/core";
import { fromPartial } from "@total-typescript/shoehorn";
import { DIContext, ProviderScope } from "@tsed/di";
import type { LOGGER } from "@tsed/di";
import { ObjectId } from "mongodb";
import type { Mock } from "vite-plus/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { Cron, JobController, Job as MonqueJob, MonqueModule } from "@/index";

@JobController("ns")
class ControllerA {
  @MonqueJob("job")
  handle(): void {}
}

@JobController("ns")
class ConflictingController {
  @MonqueJob("job")
  handle(): void {}
}

@JobController("ns")
class ControllerC {
  @MonqueJob("other-job")
  handle(): void {}
}

class TestableMonqueModule extends MonqueModule {
  public async callRegisterJobs(): Promise<void> {
    await this.registerJobs();
  }

  public setMonque(monque: MockMonque): void {
    this.monque = fromPartial<Monque>(monque);
  }

  public setInjector(injector: MockInjector): void {
    this.injector = fromPartial<MonqueModule["injector"]>(injector);
  }

  public setLogger(logger: MockLogger): void {
    this.logger = fromPartial<MonqueModule["logger"]>(logger);
  }
}

interface MockLogger {
  info: Mock<LOGGER["info"]>;
  warn: Mock<LOGGER["warn"]>;
  debug: Mock<LOGGER["debug"]>;
  error: Mock<LOGGER["error"]>;
}

interface MockMonque {
  dispose: Mock<Monque["dispose"]>;
  register: Mock<Monque["register"]>;
  schedule: Mock<Monque["schedule"]>;
}

interface MockInjector {
  providers: { getMany: Mock<(type: string) => object[]> };
  get: Mock<(token: symbol | string) => object | undefined>;
}

const createMockLogger = function createMockLogger(): MockLogger {
  return {
    info: vi.fn<LOGGER["info"]>(),
    warn: vi.fn<LOGGER["warn"]>(),
    debug: vi.fn<LOGGER["debug"]>(),
    error: vi.fn<LOGGER["error"]>(),
  };
};

const createMockMonque = function createMockMonque(): MockMonque {
  return {
    dispose: vi.fn<Monque["dispose"]>().mockResolvedValue(undefined),
    register: vi.fn<Monque["register"]>(),
    schedule: vi.fn<Monque["schedule"]>().mockResolvedValue(fromPartial({})),
  };
};

const createMockInjector = function createMockInjector(
  providers: {
    token: symbol | string;
    name: string;
    useClass: new (...args: unknown[]) => object;
    scope?: (typeof ProviderScope)[keyof typeof ProviderScope];
  }[],
  getInstance: (token: symbol | string) => object | undefined,
): MockInjector {
  return {
    providers: { getMany: vi.fn<(type: string) => object[]>().mockReturnValue(providers) },
    get: vi.fn<(token: symbol | string) => object | undefined>().mockImplementation(getInstance),
  };
};

const handlerContext: JobHandlerContext = { signal: new AbortController().signal };

interface HandlerController {
  handle: unknown;
}

const registerHandler = async (
  module: TestableMonqueModule,
  mockMonque: MockMonque,
  instance: HandlerController,
) => {
  const token = Symbol("CtrlA");
  module.setInjector(
    createMockInjector(
      [{ token, name: "CtrlA", useClass: ControllerA, scope: ProviderScope.SINGLETON }],
      () => instance,
    ),
  );
  await module.callRegisterJobs();
  const handler = mockMonque.register.mock.calls[0]?.[1];

  if (!handler) {
    throw new Error("Expected a registered handler");
  }

  return handler;
};

const registerController = async (
  module: TestableMonqueModule,
  controller: new () => object,
): Promise<void> => {
  const token = Symbol("Ctrl");
  module.setInjector(
    createMockInjector(
      [{ token, name: "Ctrl", useClass: controller, scope: ProviderScope.SINGLETON }],
      () => new controller(),
    ),
  );
  await module.callRegisterJobs();
};

describe(MonqueModule, () => {
  let module: TestableMonqueModule;
  let mockLogger: MockLogger;
  let mockMonque: MockMonque;

  beforeEach(() => {
    module = fromPartial<TestableMonqueModule>({});
    Object.setPrototypeOf(module, TestableMonqueModule.prototype);
    mockLogger = createMockLogger();
    mockMonque = createMockMonque();

    module.setLogger(mockLogger);
    module.setMonque(mockMonque);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("awaits terminal cleanup on application teardown", async () => {
    const release = Promise.withResolvers<undefined>();
    mockMonque.dispose.mockReturnValueOnce(release.promise);
    let destroyed = false;

    const destroying = module.$onDestroy().finally(() => {
      destroyed = true;
    });

    await Promise.resolve();
    expect(mockMonque.dispose).toHaveBeenCalledOnce();
    expect(destroyed).toBe(false);
    release.resolve(undefined);
    await destroying;
  });

  describe("handler execution", () => {
    it.each([undefined, "no longer a function"])(
      "fails execution and cleans up the context when a handler becomes %j",
      async (replacement) => {
        const instance = { handle: vi.fn<(job: PersistedJob) => void>() };
        const handler = await registerHandler(module, mockMonque, instance);
        Object.defineProperty(instance, "handle", { value: replacement });
        const destroy = vi.spyOn(DIContext.prototype, "destroy");

        await expect(
          handler(fromPartial<PersistedJob>({ _id: new ObjectId() }), handlerContext),
        ).rejects.toThrow(
          new MonqueError('Monque: Handler "handle" for job "ns.job" is not callable'),
        );
        expect(destroy).toHaveBeenCalledOnce();
      },
    );

    it("awaits a callable handler with its controller receiver and cleans up the context", async () => {
      const received: PersistedJob[] = [];

      const instance = {
        jobs: received,

        async handle(job: PersistedJob): Promise<void> {
          await Promise.resolve();

          this.jobs.push(job);
        },
      };

      const handler = await registerHandler(module, mockMonque, instance);
      const destroy = vi.spyOn(DIContext.prototype, "destroy");
      const job = fromPartial<PersistedJob>({ _id: new ObjectId(), data: { message: "hello" } });

      await expect(handler(job, handlerContext)).resolves.toBeUndefined();
      expect(received).toStrictEqual([job]);
      expect(destroy).toHaveBeenCalledOnce();
      expect(mockLogger.error).not.toHaveBeenCalled();
    });
  });

  it("warns about a controller without an instance and skips it", async () => {
    module.setInjector(
      createMockInjector(
        [
          {
            token: Symbol("ControllerA"),
            name: "ControllerA",
            useClass: ControllerA,
            scope: ProviderScope.SINGLETON,
          },
        ],
        () => {},
      ),
    );

    await module.callRegisterJobs();

    expect(mockLogger.warn).toHaveBeenCalledExactlyOnceWith(
      "Monque: Could not resolve instance for controller ControllerA. Skipping.",
    );
    expect(mockMonque.register).not.toHaveBeenCalled();
  });

  it("stops at the first job name that is already registered", async () => {
    module.setInjector(
      createMockInjector(
        [ControllerA, ConflictingController, ControllerC].map((useClass) => ({
          useClass,
          token: Symbol(useClass.name),
          name: useClass.name,
          scope: ProviderScope.SINGLETON,
        })),
        () => new ControllerA(),
      ),
    );

    await expect(module.callRegisterJobs()).rejects.toThrow(
      new WorkerRegistrationError(
        'Monque: Duplicate job registration detected. Job "ns.job" is already registered.',
        "ns.job",
      ),
    );
    expect(mockMonque.register.mock.calls).toStrictEqual([["ns.job", expect.any(Function), {}]]);
  });

  describe("decorated methods", () => {
    it("registers the jobs and cron jobs of a namespaced controller", async () => {
      const refresh = { name: "refresh", timezone: "UTC", concurrency: 1 };

      @JobController("reports")
      class ReportJobs {
        @MonqueJob("send", { concurrency: 2 })
        send(): void {}

        @Cron("*/5 * * * *", refresh)
        refresh(): void {}
      }

      await registerController(module, ReportJobs);

      expect(mockMonque.register.mock.calls).toStrictEqual([
        ["reports.send", expect.any(Function), { concurrency: 2 }],
        ["reports.refresh", expect.any(Function), refresh],
      ]);
      expect(mockMonque.schedule).toHaveBeenCalledExactlyOnceWith(
        "*/5 * * * *",
        "reports.refresh",
        {},
        refresh,
      );
    });

    it("uses the plain job name without a namespace", async () => {
      @JobController()
      class PlainJobs {
        @MonqueJob("send")
        send(): void {}
      }

      await registerController(module, PlainJobs);

      expect(mockMonque.register).toHaveBeenCalledExactlyOnceWith("send", expect.any(Function), {});
    });

    it("registers nothing for a class without decorated methods", async () => {
      class PlainClass {}

      await registerController(module, PlainClass);

      expect(mockMonque.register).not.toHaveBeenCalled();
    });

    it("forwards an empty @Cron pattern and preserves the scheduling rejection", async () => {
      @JobController("ns")
      class BlankCronJobs {
        @Cron("", { name: "blank-cron" })
        handle(): void {}
      }

      const failure = new InvalidCronError("", "Cron expression must not be empty");
      mockMonque.schedule.mockRejectedValueOnce(failure);

      await expect(registerController(module, BlankCronJobs)).rejects.toBe(failure);
      expect(mockMonque.register).toHaveBeenCalledExactlyOnceWith(
        "ns.blank-cron",
        expect.any(Function),
        { name: "blank-cron" },
      );
    });
  });
});
