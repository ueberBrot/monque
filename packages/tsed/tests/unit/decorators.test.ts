import { defineJob } from "@monque/core";
import type { JobOf } from "@monque/core";
import { Store } from "@tsed/core";
import { Provider, ProviderScope } from "@tsed/di";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { MONQUE, ProviderTypes } from "@/constants";
import { Cron, Job, JobController } from "@/decorators";
import { collectJobMetadata } from "@/utils";

describe("job decorators", () => {
  it("register a singleton job controller without jobs", () => {
    @JobController()
    class EmptyJobs {}

    expect(Provider.Registry.get(EmptyJobs)).toMatchObject({
      type: ProviderTypes.JOB_CONTROLLER,
      scope: ProviderScope.SINGLETON,
    });
    expect(Store.from(EmptyJobs).get(MONQUE)).toStrictEqual({
      jobs: [],
      cronJobs: [],
    });
  });

  it("store the namespace and the options of every method", () => {
    @JobController("mail")
    class MailJobs {
      @Job("send", { concurrency: 5, replace: false })
      send() {}

      @Job("clean")
      clean() {}

      @Cron("@daily")
      report() {}

      @Cron("0 0 * * *", { name: "digest", timezone: "UTC" })
      sendDigest() {}
    }

    expect(Store.from(MailJobs).get(MONQUE)).toStrictEqual({
      namespace: "mail",
      jobs: [
        { name: "send", method: "send", opts: { concurrency: 5, replace: false } },
        { name: "clean", method: "clean", opts: {} },
      ],
      cronJobs: [
        { pattern: "@daily", name: "report", method: "report", opts: {} },
        {
          pattern: "0 0 * * *",
          name: "digest",
          method: "sendDigest",
          opts: { name: "digest", timezone: "UTC" },
        },
      ],
    });
  });

  it("reject a recurring job with the session option of 1.x", () => {
    const options = { name: "daily", session: undefined };

    expect(() => {
      @JobController("report")
      class ReportJobs {
        @Cron("0 9 * * *", options)
        create(): void {}
      }

      return ReportJobs;
    }).toThrow('The @Cron job of the method "create" has the option session of 1.x.');
  });

  it("take the full name, the schema and the payload type from a definition", () => {
    const schema = z.object({ width: z.string().transform(Number) });
    const resize = defineJob("image.resize", { schema });

    class Settings {
      readonly #concurrency = 2;
      get concurrency() {
        return this.#concurrency;
      }
    }

    const settings = new Settings();

    @JobController("mail")
    class ImageJobs {
      @Job(resize, settings)
      resize(_job: JobOf<typeof resize>) {}

      // @ts-expect-error -- The schema returns a number.
      @Job(resize)
      wrong(_job: { data: { width: string } }) {}

      // @ts-expect-error -- The definition owns the schema.
      @Job(defineJob<string>("text"), { schema: z.string() })
      text(_job: { data: string }) {}

      @Cron("@daily", { name: defineJob("clean-up") })
      cleanUp(_job: { data: null }) {}

      // @ts-expect-error -- The job has no payload.
      @Cron("@daily", { name: defineJob("report") })
      report(_job: { data: { id: number } }) {}
    }

    expect(collectJobMetadata(ImageJobs)[0]).toStrictEqual({
      name: "image.resize",
      fullName: "image.resize",
      definition: resize,
      method: "resize",
      opts: settings,
    });
  });
});
