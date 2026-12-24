/**
 * Unit tests for @Job decorator (T021)
 */
import { Store } from "@tsed/core";
import { describe, expect, it } from "vite-plus/test";

import { MONQUE } from "@/constants";
import { Job, JobController } from "@/decorators";
import type { JobStore } from "@/decorators";

describe("@Job", () => {
  describe("basic decoration", () => {
    it("should add job metadata to the controller store", () => {
      @JobController("email")
      class EmailJob {
        @Job("send")
        sendEmail() {}
      }

      const store = Store.from(EmailJob);
      const monqueStore = store.get<JobStore>(MONQUE);

      expect(monqueStore?.jobs).toHaveLength(1);
      expect(monqueStore?.jobs[0]).toStrictEqual({
        name: "send",
        method: "sendEmail",
        opts: {},
      });
    });

    it("should support multiple jobs on same controller", () => {
      @JobController("notifications")
      class NotificationJob {
        @Job("email")
        sendEmail() {}

        @Job("sms")
        sendSms() {}

        @Job("push")
        sendPush() {}
      }

      const store = Store.from(NotificationJob);
      const monqueStore = store.get<JobStore>(MONQUE);

      expect(monqueStore?.jobs).toHaveLength(3);
      expect(monqueStore?.jobs.map((job) => job.name)).toStrictEqual(["email", "sms", "push"]);
    });
  });

  describe("options handling", () => {
    it("should store concurrency option", () => {
      @JobController("test")
      class TestJob {
        @Job("process", { concurrency: 10 })
        process() {}
      }

      const store = Store.from(TestJob);
      const monqueStore = store.get<JobStore>(MONQUE);
      const jobs = monqueStore?.jobs;

      expect(jobs?.[0]?.opts).toStrictEqual({
        concurrency: 10,
      });
    });

    it("should store replace option", () => {
      @JobController("test")
      class TestJob {
        @Job("unique", { replace: true })
        unique() {}
      }

      const store = Store.from(TestJob);
      const monqueStore = store.get<JobStore>(MONQUE);
      const jobs = monqueStore?.jobs;

      expect(jobs?.[0]?.opts).toStrictEqual({
        replace: true,
      });
    });

    it("should store multiple options together", () => {
      @JobController("test")
      class TestJob {
        @Job("multi", { concurrency: 5, replace: false })
        multi() {}
      }

      const store = Store.from(TestJob);
      const monqueStore = store.get<JobStore>(MONQUE);
      const jobs = monqueStore?.jobs;

      expect(jobs?.[0]?.opts).toStrictEqual({
        concurrency: 5,
        replace: false,
      });
    });
  });

  describe("without JobController", () => {
    it("should initialize MONQUE store if not present", () => {
      // Test that @Job can be applied even if @JobController hasn't been applied yet
      // (decorators are applied bottom-up)
      class PlainClass {
        @Job("test")
        test() {}
      }

      const store = Store.from(PlainClass);
      const monqueStore = store.get<JobStore>(MONQUE);

      // The @Job decorator should create/merge into the store
      expect(monqueStore?.jobs).toHaveLength(1);
    });

    it("should handle missing jobs array in existing store", () => {
      class TestClass {}

      const store = Store.from(TestClass);
      // Seed store with a partial object missing the jobs array.
      store.set(MONQUE, { type: "controller" });

      // Apply decorator manually
      const decorator = Job("test");
      decorator(TestClass.prototype, "method", {});

      const res = store.get<JobStore>(MONQUE);
      expect(res.jobs).toHaveLength(1);
    });
  });
});
