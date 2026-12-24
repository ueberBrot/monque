import { fromPartial } from "@total-typescript/shoehorn";
import type { Configuration, InjectorService, LOGGER } from "@tsed/di";
import { Db } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";

import type { MonqueTsedConfig } from "@/index";
import { MonqueModule, MonqueService } from "@/index";

interface Startup {
  readonly config: MonqueTsedConfig;
  /** Value that the container returns for `dbToken`. */
  readonly resolved?: unknown;
}

const initialize = async ({ config, resolved }: Startup): Promise<void> => {
  const module = new MonqueModule(
    fromPartial<InjectorService>({
      get: vi.fn<InjectorService["get"]>().mockReturnValue(resolved),
    }),
    new MonqueService(),
    fromPartial<LOGGER>({ error: vi.fn<LOGGER["error"]>() }),
    fromPartial<Configuration>({ get: vi.fn<Configuration["get"]>().mockReturnValue(config) }),
  );

  await module.$onInit();
};

class JobsDatabase extends Db {}

describe("database configuration", () => {
  it.each([
    ["class", JobsDatabase, "JobsDatabase"],
    ["symbol", Symbol("DATABASE"), "DATABASE"],
  ])("reports the name of a %s token", async (_kind, dbToken, name) => {
    await expect(initialize({ config: { dbToken } })).rejects.toThrow(
      `Could not resolve database from token: ${name}. `,
    );
  });
});
