import { Store } from "@tsed/core";
import { Provider, ProviderScope } from "@tsed/di";
import { describe, expect, it } from "vite-plus/test";

import { MONQUE, ProviderTypes } from "@/constants";
import { Cron, Job, JobController } from "@/decorators";

describe("job decorators", () => {
  it("register a singleton job controller without jobs", () => {
    @JobController()
    class EmptyJobs {}

    expect(Provider.Registry.get(EmptyJobs)).toMatchObject({
      type: ProviderTypes.JOB_CONTROLLER,
      scope: ProviderScope.SINGLETON,
    });
    expect(Store.from(EmptyJobs).get(MONQUE)).toStrictEqual({
      type: "controller",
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
      type: "controller",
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
});
