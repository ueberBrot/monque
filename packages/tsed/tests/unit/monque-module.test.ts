import type { Monque, PersistedJob } from "@monque/core";
import { fromPartial } from "@total-typescript/shoehorn";
import { ProviderScope } from "@tsed/di";
import type { Configuration, InjectorService, LOGGER } from "@tsed/di";
import { ObjectId } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";

import { Job, JobController } from "@/decorators";
import { MonqueModule } from "@/monque-module";
import { MonqueService } from "@/services";

class TestableMonqueModule extends MonqueModule {
  async registerWith(monque: Monque): Promise<void> {
    this.monque = monque;
    await this.registerJobs();
  }
}

describe(MonqueModule, () => {
  it("does not call the method when the signal aborts while the controller resolves", async () => {
    const run = vi.fn<() => void>();

    @JobController("slow")
    class SlowJobs {
      readonly run = run;

      @Job("run")
      work(): void {
        this.run();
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

    const module = new TestableMonqueModule(
      injector,
      new MonqueService(),
      fromPartial<LOGGER>({ info: () => {}, debug: () => {}, error: () => {} }),
      fromPartial<Configuration>({ get: () => ({}) }),
    );

    const register = vi.fn<Monque["register"]>();
    await module.registerWith(fromPartial<Monque>({ register }));
    const handler = register.mock.calls[0]?.[1];

    await expect(
      handler?.(fromPartial<PersistedJob>({ _id: new ObjectId() }), shutdown),
    ).rejects.toThrow("aborted");
    expect(run).not.toHaveBeenCalled();
  });
});
