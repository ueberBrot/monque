import type { Monque, Job as MonqueJob } from "@monque/core";
import { fromPartial } from "@total-typescript/shoehorn";
import { ProviderScope } from "@tsed/di";
import type { Configuration, InjectorService, LOGGER } from "@tsed/di";
import { ObjectId } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";

import { Cron, Job, JobController } from "@/decorators";
import { MonqueModule } from "@/monque-module";
import { MonqueService } from "@/services";

class TestableMonqueModule extends MonqueModule {
  async registerWith(monque: Monque): Promise<void> {
    await this.registerJobs(monque);
  }
}

const createModule = (injector: InjectorService) =>
  new TestableMonqueModule(
    injector,
    new MonqueService(),
    fromPartial<LOGGER>({ info: () => {}, debug: () => {}, error: () => {} }),
    fromPartial<Configuration>({ get: () => ({}) }),
  );

describe(MonqueModule, () => {
  it("rejects a @Cron job with the session option of 1.x before it registers the job", async () => {
    const options = { name: "daily", session: undefined };

    @JobController("report")
    class ReportJobs {
      @Cron("0 9 * * *", options)
      create(): void {}
    }

    const module = createModule(
      fromPartial<InjectorService>({
        get: () => new ReportJobs(),
        providers: { getMany: () => [{ token: ReportJobs, useClass: ReportJobs }] },
      }),
    );

    const register = vi.fn<Monque["register"]>();

    await expect(module.registerWith(fromPartial<Monque>({ register }))).rejects.toThrow(
      'The @Cron job "report.daily" has the option session of 1.x.',
    );
    expect(register).not.toHaveBeenCalled();
  });

  it("does not call the method when the signal aborts while the controller resolves", async () => {
    const run = vi.fn<() => void>();

    @JobController("slow")
    class SlowJobs {
      @Job("run")
      work(): void {
        run();
      }
    }

    const shutdown = new AbortController();

    const injector = fromPartial<InjectorService>({
      get: () => {},
      providers: {
        getMany: () => [{ token: SlowJobs, useClass: SlowJobs, scope: ProviderScope.REQUEST }],
      },
      invoke: async () => {
        shutdown.abort();

        return await Promise.resolve(new SlowJobs());
      },
    });

    const module = createModule(injector);
    const register = vi.fn<Monque["register"]>();
    await module.registerWith(fromPartial<Monque>({ register }));
    const handler = register.mock.calls[0]?.[1];

    await expect(
      handler?.(fromPartial<MonqueJob>({ _id: new ObjectId() }), shutdown),
    ).rejects.toThrow("aborted");
    expect(run).not.toHaveBeenCalled();
  });
});
