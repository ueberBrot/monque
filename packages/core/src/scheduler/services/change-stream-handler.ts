import type { Collection, ChangeStreamDocument } from "mongodb";

import { JobStatus } from "@/jobs";

import { isNonEmptyName } from "../helpers.js";
import type { MonqueClock } from "../types.js";
import type { PendingNotificationSink } from "./pending-notification-router.js";
import { setTimer } from "./timers.js";
import type { EmitEvent } from "./types.js";

interface StreamDependencies {
  readonly collection: Collection;
  readonly isRunning: () => boolean;
  readonly emit: EmitEvent;
  readonly clock: Pick<MonqueClock, "setTimer">;
}

interface StreamCursor {
  connected: boolean;
  /** Never rejects, and closes only once. */
  readonly close: () => Promise<void>;
}

/** From one `setup()` to the next one or to `close()`, across reconnects. */
interface StreamLifetime {
  attempts: number;
  cursor: StreamCursor | null;
  cancelReconnect?: () => void;
}

const MAX_RECONNECT_ATTEMPTS = 3;

const pipeline = [
  {
    $match: {
      $or: [
        { operationType: "insert" },
        {
          operationType: "update",
          $or: [
            {
              "updateDescription.updatedFields.status": {
                $in: [JobStatus.PENDING, JobStatus.COMPLETED, JobStatus.FAILED],
              },
            },
            { "updateDescription.updatedFields.nextRunAt": { $exists: true } },
            { "updateDescription.updatedFields.priority": { $exists: true } },
          ],
        },
      ],
    },
  },
  {
    $project: {
      _id: 1,
      operationType: 1,
      "fullDocument.name": 1,
      "fullDocument.status": 1,
      "fullDocument.nextRunAt": 1,
      "updateDescription.updatedFields.status": 1,
      "updateDescription.updatedFields.nextRunAt": 1,
    },
  },
];

/** Wakes the scheduler for writes of every process, and reconnects after errors. */
export class ChangeStreamHandler {
  private readonly ctx: StreamDependencies;
  private readonly pendingNotifications: PendingNotificationSink;
  private lifetime: StreamLifetime | null = null;
  private readonly closings = new Set<Promise<void>>();
  private disposed = false;
  constructor(ctx: StreamDependencies, pendingNotifications: PendingNotificationSink) {
    this.ctx = ctx;
    this.pendingNotifications = pendingNotifications;
  }
  /** Open a stream. It replaces the current one. */
  setup(): void {
    if (this.disposed || !this.ctx.isRunning()) {
      return;
    }

    const previous = this.lifetime;
    const lifetime: StreamLifetime = { attempts: 0, cursor: null };
    // Replace it before closing, because listeners of a closing cursor can call this method.
    this.lifetime = lifetime;

    if (previous) {
      void this.release(previous);
    }

    if (this.isCurrent(lifetime)) {
      this.open(lifetime);
    }
  }
  /** Close the stream. A later `setup()` opens another one. */
  async close(): Promise<void> {
    const { lifetime } = this;
    this.lifetime = null;
    this.pendingNotifications.setChangeStreamActive(false);

    if (lifetime) {
      await this.track(this.finish(lifetime));
    }
  }
  /** Close the stream for good, and wait for every cursor that still closes. */
  async dispose(): Promise<void> {
    this.disposed = true;

    try {
      await this.close();
    } finally {
      await Promise.allSettled(this.closings);
    }
  }
  private async finish(lifetime: StreamLifetime): Promise<void> {
    await this.release(lifetime);

    if (lifetime.cursor?.connected === true) {
      this.ctx.emit("changestream:closed", undefined);
    }
  }
  private async release({ cursor, cancelReconnect }: StreamLifetime): Promise<void> {
    cancelReconnect?.();

    if (cursor) {
      await this.track(cursor.close());
    }
  }
  private async track(closing: Promise<void>): Promise<void> {
    this.closings.add(closing);

    try {
      await closing;
    } finally {
      this.closings.delete(closing);
    }
  }
  private isCurrent(lifetime: StreamLifetime, cursor: StreamCursor | null = null): boolean {
    return this.lifetime === lifetime && (cursor === null || lifetime.cursor === cursor);
  }
  private open(lifetime: StreamLifetime): void {
    let cursor: StreamCursor | null = null;

    try {
      const stream = this.ctx.collection.watch(pipeline, { fullDocument: "updateLookup" });

      const onError = (error: Error) => {
        if (!this.isCurrent(lifetime, current)) {
          return;
        }

        this.ctx.emit("changestream:error", { error });

        if (this.isCurrent(lifetime, current)) {
          this.handleError(lifetime, current, error);
        }
      };

      // `watch()` sends nothing yet, so only a token or a change proves that the server answers.
      const onToken = () => {
        if (this.isCurrent(lifetime, current)) {
          lifetime.attempts = 0;
        }
      };

      const onChange = (change: ChangeStreamDocument) => {
        if (this.isCurrent(lifetime, current)) {
          lifetime.attempts = 0;
          this.handleEvent(change);
        }
      };

      const detach = () => {
        stream.removeListener("change", onChange);
        stream.removeListener("resumeTokenChanged", onToken);
      };

      const closeStream = async () => {
        try {
          detach();

          try {
            await stream.close();
          } finally {
            // A closing cursor can still report errors.
            stream.removeListener("error", onError);
          }
        } catch {
          // Nothing can use the cursor any more.
        }
      };

      let closing: Promise<void> | undefined;

      const current: StreamCursor = {
        connected: false,
        close: async () => {
          closing ??= closeStream();
          await closing;
        },
      };

      cursor = current;

      if (!this.isCurrent(lifetime)) {
        void this.track(cursor.close());

        return;
      }

      lifetime.cursor = cursor;

      // The change listener starts the stream, so the error listener comes first.
      for (const attach of [
        () => stream.on("error", onError),
        () => stream.on("resumeTokenChanged", onToken),
        () => stream.on("change", onChange),
      ]) {
        attach();

        if (!this.isCurrent(lifetime, cursor)) {
          // A `newListener` listener closed the cursor before Node.js added this listener.
          detach();

          return;
        }
      }

      cursor.connected = true;
      this.pendingNotifications.setChangeStreamActive(true);

      if (this.isCurrent(lifetime, cursor)) {
        this.ctx.emit("changestream:connected", undefined);
      }
    } catch (error) {
      if (this.isCurrent(lifetime, cursor)) {
        lifetime.cursor = null;
        this.pendingNotifications.setChangeStreamActive(false);
      }

      if (cursor) {
        void this.track(cursor.close());
      }

      const reason = error instanceof Error ? error.message : "Unknown error";
      this.ctx.emit("changestream:fallback", { reason });
    }
  }
  private handleEvent(change: ChangeStreamDocument): void {
    if (!this.ctx.isRunning()) {
      return;
    }

    const { operationType } = change;
    const document = "fullDocument" in change ? change.fullDocument : undefined;
    const status: unknown = document?.["status"];
    const rawName: unknown = document?.["name"];
    const name = isNonEmptyName(rawName) ? rawName : undefined;

    if (
      operationType === "insert" ||
      (operationType === "update" && status === JobStatus.PENDING)
    ) {
      const nextRunAt: unknown = document?.["nextRunAt"];

      if (name !== undefined && nextRunAt instanceof Date) {
        this.pendingNotifications.notifyPendingJob(name, nextRunAt);
      } else {
        this.pendingNotifications.notifyRunnableJob(name);
      }
    } else if (
      operationType === "update" &&
      (status === JobStatus.COMPLETED || status === JobStatus.FAILED)
    ) {
      // A finished job frees a slot, so a waiting job can start.
      this.pendingNotifications.notifyRunnableJob(name);
    }
  }
  private handleError(lifetime: StreamLifetime, cursor: StreamCursor, error: Error): void {
    if (!this.ctx.isRunning()) {
      return;
    }

    lifetime.attempts += 1;
    lifetime.cursor = null;
    this.pendingNotifications.setChangeStreamActive(false);
    void this.track(cursor.close());

    if (!this.isCurrent(lifetime) || !this.ctx.isRunning()) {
      return;
    }

    if (lifetime.attempts > MAX_RECONNECT_ATTEMPTS) {
      this.ctx.emit("changestream:fallback", {
        reason: `Exhausted ${MAX_RECONNECT_ATTEMPTS} reconnection attempts: ${error.message}`,
      });

      return;
    }

    lifetime.cancelReconnect = setTimer(
      this.ctx.clock,
      () => {
        if (this.isCurrent(lifetime) && this.ctx.isRunning()) {
          this.open(lifetime);
        }
      },
      2 ** (lifetime.attempts - 1) * 1000,
    );
  }
}
